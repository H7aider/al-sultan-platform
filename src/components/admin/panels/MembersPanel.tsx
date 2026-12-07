'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Eye,
  KeyRound,
  Search,
  Sparkles,
  Trash2,
  UserCog,
  VolumeX,
} from 'lucide-react';
import { adminFetch, formatDateAr } from '../api-client';
import type { AdminMemberItem, AdminRankItem } from '../types';

interface MemberDetailData {
  member: AdminMemberItem;
  aliases: string[];
  watchLogs: Array<{ id: number; eventType: string; summary: string; createdAt: string }>;
}

export function MembersPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [members, setMembers] = useState<AdminMemberItem[]>([]);
  const [ranks, setRanks] = useState<AdminRankItem[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [rankFilter, setRankFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const [selected, setSelected] = useState<AdminMemberItem | null>(null);
  const [detail, setDetail] = useState<MemberDetailData | null>(null);
  const [editNick, setEditNick] = useState('');
  const [editDecorated, setEditDecorated] = useState('');
  const [editRankId, setEditRankId] = useState<string>('');
  const [editDurationDays, setEditDurationDays] = useState<string>('');
  const [editLikes, setEditLikes] = useState<number>(0);
  const [editPoints, setEditPoints] = useState<number>(0);
  const [editMemberNumber, setEditMemberNumber] = useState<string>('');
  const [editFeaturedVip, setEditFeaturedVip] = useState(false);
  const [editWatched, setEditWatched] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  // Bulk selection & toolbar state
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkRankId, setBulkRankId] = useState<string>('');
  const [bulkPointsDelta, setBulkPointsDelta] = useState<number>(50);

  const toggleRowSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const allVisibleSelected =
    members.length > 0 && members.every((m) => selectedIds.includes(m.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(members.map((m) => m.id));
    }
  };

  const runBulkAction = async (
    action: 'mute' | 'ban' | 'kick_guests' | 'grant_points' | 'assign_rank'
  ) => {
    if (selectedIds.length === 0 || bulkBusy) return;
    if (
      action === 'ban' &&
      !window.confirm(`هل أنت متأكد من حظر ${selectedIds.length} عضو لمدة 24 ساعة؟`)
    ) {
      return;
    }
    if (
      action === 'kick_guests' &&
      !window.confirm(`هل تريد طرد الزوار المحددين من الشات فوراً؟`)
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      const res = await adminFetch<{ affected: number; skipped: number }>(
        `/api/t/${slug}/admin/members/bulk`,
        {
          method: 'POST',
          body: JSON.stringify({
            action,
            memberIds: selectedIds,
            minutes: action === 'ban' ? 1440 : 30,
            pointsDelta: action === 'grant_points' ? bulkPointsDelta : undefined,
            rankId: action === 'assign_rank' ? (bulkRankId ? Number(bulkRankId) : null) : undefined,
          }),
        }
      );
      onNotify(
        `تم تنفيذ الإجراء الجماعي بنجاح على ${res.affected} عضو${res.skipped > 0 ? ` (تجاوز ${res.skipped})` : ''}`,
        'success'
      );
      setSelectedIds([]);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء الجماعي', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const fetchMembers = useCallback(async () => {
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (typeFilter !== 'all') qs.set('type', typeFilter);
    if (rankFilter) qs.set('rankId', rankFilter);
    return adminFetch<{
      members: AdminMemberItem[];
      ranks: AdminRankItem[];
      total: number;
    }>(`/api/t/${slug}/admin/members?${qs.toString()}`);
  }, [slug, search, typeFilter, rankFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchMembers();
      setMembers(res.members);
      setRanks(res.ranks);
      setTotal(res.total);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل سجل الأعضاء', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchMembers, onNotify]);

  useEffect(() => {
    let active = true;
    fetchMembers()
      .then((res) => {
        if (active) {
          setMembers(res.members);
          setRanks(res.ranks);
          setTotal(res.total);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل سجل الأعضاء', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchMembers, onNotify]);

  const openInspect = async (m: AdminMemberItem) => {
    setSelected(m);
    setEditNick(m.nickname);
    setEditDecorated(m.decoratedNick ?? m.nickname);
    setEditRankId(m.rankId ? String(m.rankId) : '');
    setEditDurationDays('');
    setEditLikes(m.likesCount);
    setEditPoints(m.points);
    setEditMemberNumber(m.memberNumber ? String(m.memberNumber) : '');
    setEditFeaturedVip(m.isFeaturedVip);
    setEditWatched(m.isWatched);
    setNewPassword('');
    setDetail(null);
    try {
      const res = await adminFetch<MemberDetailData>(
        `/api/t/${slug}/admin/members/${m.id}`
      );
      setDetail(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر جلب تفاصيل العضو', 'error');
    }
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        nickname: editNick,
        decoratedNick: editDecorated,
        likesCount: Number(editLikes),
        points: Number(editPoints),
        isFeaturedVip: editFeaturedVip,
        isWatched: editWatched,
      };
      if (editRankId !== (selected.rankId ? String(selected.rankId) : '') || editDurationDays) {
        payload.rankId = editRankId ? Number(editRankId) : null;
        payload.durationDays = editDurationDays ? Number(editDurationDays) : null;
      }
      if (newPassword.trim()) {
        payload.newPassword = newPassword.trim();
      }
      const trimmedNum = editMemberNumber.trim();
      const origNum = selected.memberNumber ? String(selected.memberNumber) : '';
      if (trimmedNum !== origNum && trimmedNum !== '') {
        payload.memberNumber = Number(trimmedNum);
      }
      await adminFetch(`/api/t/${slug}/admin/members/${selected.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onNotify('تم حفظ تعديلات العضو بنجاح', 'success');
      setSelected(null);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ التعديلات', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickAction = async (
    m: AdminMemberItem,
    action: 'mute' | 'unmute' | 'ban' | 'toggle_active' | 'delete'
  ) => {
    try {
      if (action === 'delete') {
        if (!window.confirm(`هل أنت متأكد من حذف العضو "${m.nickname}" نهائياً؟`)) return;
        await adminFetch(`/api/t/${slug}/admin/members/${m.id}`, { method: 'DELETE' });
        onNotify('تم حذف العضو من الشات', 'success');
      } else if (action === 'mute') {
        await adminFetch(`/api/t/${slug}/admin/members/${m.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ muteMinutes: 30 }),
        });
        onNotify(`تم كتم ${m.nickname} لمدة 30 دقيقة`, 'success');
      } else if (action === 'unmute') {
        await adminFetch(`/api/t/${slug}/admin/members/${m.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ muteMinutes: null }),
        });
        onNotify(`تم فك الكتم عن ${m.nickname}`, 'success');
      } else if (action === 'toggle_active') {
        await adminFetch(`/api/t/${slug}/admin/members/${m.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: !m.isActive }),
        });
        onNotify(m.isActive ? 'تم تعطيل العضوية' : 'تم تفعيل العضوية', 'success');
      } else if (action === 'ban') {
        const reason = window.prompt('سبب الحظر:', 'مخالفة قوانين الشات');
        if (reason === null) return;
        await adminFetch(`/api/t/${slug}/admin/members/${m.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ban: { banType: 'combined', reason, durationHours: 24 },
          }),
        });
        onNotify(`تم حظر ${m.nickname} لمدة 24 ساعة`, 'success');
      }
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">سجل الأعضاء ({total})</h2>
          <p className="text-sm text-slate-400">
            البحث، فحص الأجهزة والأسماء المستعارة، تعديل الرتب والنقاط، وإعادة تعيين كلمات المرور
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم المستعار أو اسم المستخدم أو #الرقم..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 ps-10 pe-3 text-sm text-white placeholder:text-slate-500"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        >
          <option value="all">جميع الحسابات</option>
          <option value="registered">الأعضاء المسجلون</option>
          <option value="guests">الزوار</option>
          <option value="vip">الأسماء المميزة VIP</option>
          <option value="muted">المكتومون حالياً</option>
          <option value="watched">تحت المراقبة</option>
        </select>
        <select
          value={rankFilter}
          onChange={(e) => setRankFilter(e.target.value)}
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        >
          <option value="">كل الرتب</option>
          {ranks.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nameAr} (وزن {r.weight})
            </option>
          ))}
        </select>
      </div>

      {/* Sticky Bulk Selection Toolbar */}
      {selectedIds.length > 0 && (
        <div
          data-testid="members-bulk-toolbar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-xs shadow-lg"
        >
          <div className="flex items-center gap-2 font-extrabold text-amber-200">
            <span>تم تحديد {selectedIds.length} عضو</span>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-lg border border-white/15 px-2 py-0.5 text-[11px] font-bold text-slate-300 hover:bg-white/10"
            >
              إلغاء التحديد
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={bulkBusy}
              data-testid="bulk-action-mute"
              onClick={() => void runBulkAction('mute')}
              className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1.5 font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
            >
              كتم جماعي (30د)
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              data-testid="bulk-action-ban"
              onClick={() => void runBulkAction('ban')}
              className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2.5 py-1.5 font-bold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
            >
              حظر جماعي (24س)
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              data-testid="bulk-action-kick-guests"
              onClick={() => void runBulkAction('kick_guests')}
              className="rounded-lg border border-orange-400/40 bg-orange-500/20 px-2.5 py-1.5 font-bold text-orange-200 hover:bg-orange-500/30 disabled:opacity-50"
            >
              طرد الزوار
            </button>
            <div className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-slate-950/60 px-2 py-1">
              <input
                type="number"
                value={bulkPointsDelta}
                onChange={(e) => setBulkPointsDelta(Number(e.target.value || 0))}
                className="w-14 bg-transparent text-center font-bold text-emerald-300 focus:outline-none"
              />
              <button
                type="button"
                disabled={bulkBusy}
                data-testid="bulk-action-points"
                onClick={() => void runBulkAction('grant_points')}
                className="rounded bg-emerald-500 px-2 py-0.5 font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                منح نقاط
              </button>
            </div>
            <div className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-slate-950/60 px-2 py-1">
              <select
                value={bulkRankId}
                onChange={(e) => setBulkRankId(e.target.value)}
                className="bg-slate-950 text-xs text-slate-200 focus:outline-none"
              >
                <option value="">بدون رتبة</option>
                {ranks.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nameAr}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={bulkBusy}
                data-testid="bulk-action-rank"
                onClick={() => void runBulkAction('assign_rank')}
                className="rounded bg-indigo-500 px-2 py-0.5 font-extrabold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                تعيين رتبة
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-start text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/70 text-xs text-slate-400">
            <tr>
              <th className="w-10 px-3 py-3 text-center">
                <input
                  type="checkbox"
                  aria-label="تحديد جميع الأعضاء الظاهرين"
                  data-testid="members-select-all-checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 rounded accent-amber-500 cursor-pointer"
                />
              </th>
              <th className="px-4 py-3 font-semibold">العضو</th>
              <th className="px-4 py-3 font-semibold">الرتبة</th>
              <th className="px-4 py-3 font-semibold">الإحصائيات</th>
              <th className="px-4 py-3 font-semibold">البصمة / IP</th>
              <th className="px-4 py-3 font-semibold">الحالة</th>
              <th className="px-4 py-3 font-semibold">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                  جاري تحميل قائمة الأعضاء...
                </td>
              </tr>
            ) : members.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                  لا توجد نتائج مطابقة للبحث.
                </td>
              </tr>
            ) : (
              members.map((m) => {
                const isMuted = Boolean(m.isMutedUntil && new Date(m.isMutedUntil) > new Date());
                const isChecked = selectedIds.includes(m.id);
                return (
                  <tr
                    key={m.id}
                    className={isChecked ? 'bg-amber-500/10' : 'hover:bg-slate-800/40'}
                  >
                    <td className="px-3 py-3 text-center">
                      <input
                        type="checkbox"
                        aria-label={`تحديد ${m.nickname}`}
                        data-testid={`member-select-${m.id}`}
                        checked={isChecked}
                        onChange={() => toggleRowSelect(m.id)}
                        className="h-4 w-4 rounded accent-amber-500 cursor-pointer"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {m.isFeaturedVip && (
                          <Sparkles className="h-4 w-4 text-amber-400" />
                        )}
                        <div>
                          <div className="flex items-center gap-1.5 font-bold text-white">
                            <span>{m.decoratedNick || m.nickname}</span>
                            {m.memberNumber && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-amber-300 border border-amber-500/30">
                                #{m.memberNumber}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400">
                            @{m.username} {m.isGuest ? '• زائر' : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {m.rank ? (
                        <span
                          className="inline-flex items-center rounded-lg border px-2.5 py-0.5 text-xs font-semibold"
                          style={{
                            borderColor: `${m.rank.color}60`,
                            backgroundColor: `${m.rank.color}1a`,
                            color: m.rank.color,
                          }}
                        >
                          {m.rank.nameAr}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">افتراضية</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-300">
                      <div>❤️ {m.likesCount} • ⭐ {m.points}</div>
                      <div className="text-slate-500">
                        تقييم: {m.ratingCount > 0 ? (m.ratingSum / m.ratingCount).toFixed(1) : '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-400">
                      <div>IP: {m.ipPrefix || '—'}</div>
                      <div className="truncate max-w-[140px]">FP: {m.deviceFingerprint || '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="flex flex-wrap gap-1">
                        <span
                          className={`rounded-md px-2 py-0.5 ${
                            m.isActive
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {m.isActive ? 'نشط' : 'معطل'}
                        </span>
                        {isMuted && (
                          <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-300">
                            مكتوم
                          </span>
                        )}
                        {m.isWatched && (
                          <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 text-indigo-300">
                            مراقَب
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openInspect(m)}
                          title="إدارة وفحص العضو"
                          aria-label={`تعديل وفحص ${m.nickname}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-bold text-slate-200 hover:bg-slate-700"
                        >
                          <UserCog className="h-3.5 w-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleQuickAction(m, isMuted ? 'unmute' : 'mute')
                          }
                          title={isMuted ? 'فك الكتم' : 'كتم 30 دقيقة'}
                          aria-label={isMuted ? `فك الكتم عن ${m.nickname}` : `كتم ${m.nickname}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20"
                        >
                          <VolumeX className="h-3.5 w-3.5" />
                          <span>{isMuted ? 'فك كتم' : 'كتم'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQuickAction(m, 'ban')}
                          title="حظر العضو"
                          aria-label={`حظر ${m.nickname}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-bold text-rose-300 hover:bg-rose-500/20"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          <span>حظر</span>
                        </button>
                        <span className="mx-1 h-4 w-px bg-slate-700/80" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => void handleQuickAction(m, 'delete')}
                          title="حذف العضو نهائياً"
                          aria-label={`حذف ${m.nickname}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-900/60 bg-slate-950 px-2 py-1 text-[11px] font-bold text-rose-400 hover:bg-rose-950"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>حذف</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-lg font-bold text-white">
                  ملف العضو: {selected.nickname}
                </h3>
                <p className="text-xs text-slate-400">
                  @{selected.username} • تاريخ التسجيل: {formatDateAr(selected.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800"
              >
                إغلاق
              </button>
            </div>

            {detail && (
              <div className="mb-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs sm:grid-cols-2">
                <div>
                  <span className="font-semibold text-amber-300">النكات المستعارة السابقة:</span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {detail.aliases.length === 0 ? (
                      <span className="text-slate-500">لا يوجد</span>
                    ) : (
                      detail.aliases.map((a) => (
                        <span
                          key={a}
                          className="rounded bg-slate-800 px-2 py-0.5 text-slate-200"
                        >
                          {a}
                        </span>
                      ))
                    )}
                  </div>
                </div>
                <div>
                  <span className="font-semibold text-indigo-300">سجل المراقبة ({detail.watchLogs.length}):</span>
                  <div className="mt-1 max-h-20 overflow-y-auto space-y-1 text-slate-300">
                    {detail.watchLogs.length === 0 ? (
                      <span className="text-slate-500">لا توجد سجلات مراقبة</span>
                    ) : (
                      detail.watchLogs.slice(0, 4).map((w) => (
                        <div key={w.id}>• {w.summary}</div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleSaveMember} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    الاسم المستعار (Nick)
                  </label>
                  <input
                    value={editNick}
                    onChange={(e) => setEditNick(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    الاسم المزخرف
                  </label>
                  <input
                    value={editDecorated}
                    onChange={(e) => setEditDecorated(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    الرتبة
                  </label>
                  <select
                    value={editRankId}
                    onChange={(e) => setEditRankId(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="">بدون رتبة مخصصة</option>
                    {ranks.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nameAr} (وزن {r.weight})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    مدة الرتبة بالأيام (اتركه فارغاً للدائم)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={editDurationDays}
                    onChange={(e) => setEditDurationDays(e.target.value)}
                    placeholder="دائم"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    اللايكات
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editLikes}
                    onChange={(e) => setEditLikes(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    النقاط
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editPoints}
                    onChange={(e) => setEditPoints(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-amber-300">
                    رقم العضوية المميز (VIP Number مثل #1 أو #7 أو #77)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={999999}
                    value={editMemberNumber}
                    onChange={(e) => setEditMemberNumber(e.target.value)}
                    placeholder="مثال: 77"
                    className="w-full rounded-xl border border-amber-500/30 bg-slate-950 px-3 py-2 font-mono text-sm text-amber-200"
                  />
                </div>
              </div>

              {!selected.isGuest && (
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                    <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                    تعيين كلمة مرور جديدة (اختياري — يُخرج العضو من جلساته الحالية)
                  </label>
                  <input
                    type="password"
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="اتركه فارغاً للإبقاء على كلمة المرور الحالية"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-4 pt-1 text-sm text-slate-200">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editFeaturedVip}
                    onChange={(e) => setEditFeaturedVip(e.target.checked)}
                    className="rounded border-slate-600"
                  />
                  <span>عضو مميز VIP (تثبيت بأعلى القائمة)</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editWatched}
                    onChange={(e) => setEditWatched(e.target.checked)}
                    className="rounded border-slate-600"
                  />
                  <Eye className="h-4 w-4 text-indigo-400" />
                  <span>تفعيل المراقبة على العضو</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
