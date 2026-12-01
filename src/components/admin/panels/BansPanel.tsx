'use client';

import { useCallback, useEffect, useState } from 'react';
import { Ban, CheckCircle2, Plus } from 'lucide-react';
import { adminFetch, formatDateAr } from '../api-client';
import type { AdminBanItem, AdminMemberItem } from '../types';

export function BansPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [bans, setBans] = useState<AdminBanItem[]>([]);
  const [members, setMembers] = useState<AdminMemberItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'active' | 'history' | 'all'>('active');
  const [loading, setLoading] = useState(true);

  const [targetMemberId, setTargetMemberId] = useState('');
  const [banType, setBanType] = useState<'account' | 'ip' | 'device' | 'combined'>('combined');
  const [durationHours, setDurationHours] = useState('24');
  const [reason, setReason] = useState('مخالفة قوانين الشات');
  const [saving, setSaving] = useState(false);

  const fetchBansData = useCallback(async () => {
    const [bansRes, memRes] = await Promise.all([
      adminFetch<{ bans: AdminBanItem[] }>(`/api/t/${slug}/admin/bans?status=${statusFilter}`),
      adminFetch<{ members: AdminMemberItem[] }>(`/api/t/${slug}/admin/members?limit=200`),
    ]);
    return { bans: bansRes.bans, members: memRes.members };
  }, [slug, statusFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchBansData();
      setBans(res.bans);
      setMembers(res.members);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل سجل الحظر', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchBansData, onNotify]);

  useEffect(() => {
    let active = true;
    fetchBansData()
      .then((res) => {
        if (active) {
          setBans(res.bans);
          setMembers(res.members);
        }
      })
      .catch((err) => {
        if (active) onNotify(err instanceof Error ? err.message : 'تعذر تحميل سجل الحظر', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchBansData, onNotify]);

  const handleCreateBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetMemberId) return;
    setSaving(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/bans`, {
        method: 'POST',
        body: JSON.stringify({
          targetMemberId: Number(targetMemberId),
          banType,
          durationHours: durationHours ? Number(durationHours) : null,
          reason,
        }),
      });
      onNotify('تم تنفيذ الحظر وإلغاء جلسات العضو بنجاح', 'success');
      setTargetMemberId('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تنفيذ الحظر', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUnban = async (ban: AdminBanItem) => {
    try {
      await adminFetch(`/api/t/${slug}/admin/bans/${ban.id}`, { method: 'DELETE' });
      onNotify('تم رفع الحظر بنجاح', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر فك الحظر', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">مركز الحظر والطعون</h2>
          <p className="text-sm text-slate-400">
            حظر الحساب / الـ IP / بصمة الجهاز مع فك الحظر بضغطة واحدة ومراجعة السجل الكامل
          </p>
        </div>
        <div className="flex gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
          {(['active', 'history', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`rounded-lg px-3 py-1.5 font-medium ${
                statusFilter === tab
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              {tab === 'active' ? 'النشط' : tab === 'history' ? 'المرفوع' : 'الكل'}
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleCreateBan}
        className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-5"
      >
        <select
          value={targetMemberId}
          onChange={(e) => setTargetMemberId(e.target.value)}
          required
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        >
          <option value="">اختر عضواً للحظر...</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nickname} (@{m.username})
            </option>
          ))}
        </select>

        <select
          value={banType}
          onChange={(e) => setBanType(e.target.value as typeof banType)}
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        >
          <option value="combined">شامل (حساب + IP + جهاز)</option>
          <option value="account">الحساب فقط</option>
          <option value="ip">عنوان IP</option>
          <option value="device">بصمة الجهاز</option>
        </select>

        <input
          type="number"
          min={1}
          value={durationHours}
          onChange={(e) => setDurationHours(e.target.value)}
          placeholder="المدة بالساعات (فارغ = دائم)"
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        />

        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="سبب الحظر"
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        />

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-500 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          تنفيذ الحظر
        </button>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-start text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/70 text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3">المستهدف</th>
              <th className="px-4 py-3">النوع</th>
              <th className="px-4 py-3">السبب</th>
              <th className="px-4 py-3">الانتهاء</th>
              <th className="px-4 py-3">الحالة</th>
              <th className="px-4 py-3">إجراء</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 text-xs">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  جاري التحميل...
                </td>
              </tr>
            ) : bans.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  لا توجد حالات حظر في هذا التصنيف.
                </td>
              </tr>
            ) : (
              bans.map((b) => (
                <tr key={b.id} className="hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-bold text-white">
                    <div className="flex items-center gap-1.5">
                      <Ban className="h-3.5 w-3.5 text-rose-400" />
                      <span>
                        {b.targetNicknameNormalized ||
                          b.targetUsernameNormalized ||
                          b.banFingerprint ||
                          b.ipPrefix ||
                          `#${b.id}`}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-300">{b.banType}</td>
                  <td className="px-4 py-3 text-slate-300">{b.reason || '—'}</td>
                  <td className="px-4 py-3 text-slate-400">
                    {b.expiresAt ? formatDateAr(b.expiresAt) : 'دائم'}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded px-2 py-0.5 ${
                        b.isActive
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {b.isActive ? 'محظور' : 'مرفوع'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {b.isActive && (
                      <button
                        type="button"
                        onClick={() => void handleUnban(b)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        فك الحظر
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
