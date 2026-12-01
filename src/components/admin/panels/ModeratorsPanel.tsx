'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, RefreshCw, ShieldCheck, UserMinus, UserPlus } from 'lucide-react';
import { adminFetch, formatDateAr } from '../api-client';
import type { AdminMemberItem, AdminModeratorItem, AdminRankItem } from '../types';

export function ModeratorsPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [moderators, setModerators] = useState<AdminModeratorItem[]>([]);
  const [staffRanks, setStaffRanks] = useState<AdminRankItem[]>([]);
  const [allMembers, setAllMembers] = useState<AdminMemberItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [promoteMemberId, setPromoteMemberId] = useState('');
  const [promoteRankId, setPromoteRankId] = useState('');
  const [promoteDays, setPromoteDays] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fetchModerators = useCallback(async () => {
    const [modRes, memRes] = await Promise.all([
      adminFetch<{ moderators: AdminModeratorItem[]; staffRanks: AdminRankItem[] }>(
        `/api/t/${slug}/admin/moderators`
      ),
      adminFetch<{ members: AdminMemberItem[] }>(
        `/api/t/${slug}/admin/members?type=registered&limit=200`
      ),
    ]);
    return { modRes, memRes };
  }, [slug]);

  const applyModeratorData = useCallback(
    (
      modRes: { moderators: AdminModeratorItem[]; staffRanks: AdminRankItem[] },
      memRes: { members: AdminMemberItem[] }
    ) => {
      setModerators(modRes.moderators);
      setStaffRanks(modRes.staffRanks);
      setAllMembers(memRes.members);
      if (modRes.staffRanks.length > 0) {
        const defaultMod =
          modRes.staffRanks.find((r) => r.keyName === 'moderator') ?? modRes.staffRanks[0];
        setPromoteRankId((prev) => prev || String(defaultMod.id));
      }
    },
    []
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { modRes, memRes } = await fetchModerators();
      applyModeratorData(modRes, memRes);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل سجل المراقبين', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchModerators, applyModeratorData, onNotify]);

  useEffect(() => {
    let active = true;
    fetchModerators()
      .then(({ modRes, memRes }) => {
        if (active) applyModeratorData(modRes, memRes);
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل سجل المراقبين', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchModerators, applyModeratorData, onNotify]);

  const handlePromote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteMemberId || !promoteRankId) return;
    setSubmitting(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/moderators`, {
        method: 'POST',
        body: JSON.stringify({
          memberId: Number(promoteMemberId),
          rankId: Number(promoteRankId),
          durationDays: promoteDays ? Number(promoteDays) : null,
        }),
      });
      onNotify('تمت ترقية العضو إلى الطاقم الإشرافي بنجاح', 'success');
      setPromoteMemberId('');
      setPromoteDays('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر ترقية العضو', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateRank = async (mod: AdminModeratorItem, rankId: number, durationDays?: number | null) => {
    try {
      await adminFetch(`/api/t/${slug}/admin/moderators/${mod.memberId}`, {
        method: 'PATCH',
        body: JSON.stringify({ rankId, durationDays }),
      });
      onNotify(`تم تحديث درجة ${mod.nickname}`, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث المراقب', 'error');
    }
  };

  const handleDemote = async (mod: AdminModeratorItem) => {
    if (!window.confirm(`هل تريد سحب الصلاحيات الإشرافية من "${mod.nickname}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/moderators/${mod.memberId}`, {
        method: 'PATCH',
        body: JSON.stringify({ demote: true }),
      });
      onNotify(`تم تنزيل رتبة ${mod.nickname} إلى عضو مسجل`, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر سحب الصلاحية', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">سجل المراقبين والإدارة ({moderators.length})</h2>
          <p className="text-sm text-slate-400">
            متابعة أداء المراقبين، عدد الإجراءات، تاريخ الترقية، والأيام المتبقية لصلاحياتهم
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
        >
          <RefreshCw className="h-4 w-4" />
          تحديث
        </button>
      </div>

      <form
        onSubmit={handlePromote}
        className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-4"
      >
        <select
          value={promoteMemberId}
          onChange={(e) => setPromoteMemberId(e.target.value)}
          required
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        >
          <option value="">اختر عضواً للترقية...</option>
          {allMembers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nickname} (@{m.username})
            </option>
          ))}
        </select>

        <select
          value={promoteRankId}
          onChange={(e) => setPromoteRankId(e.target.value)}
          required
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        >
          {staffRanks
            .filter((r) => r.keyName !== 'owner')
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.nameAr} (وزن {r.weight})
              </option>
            ))}
        </select>

        <input
          type="number"
          min={1}
          max={3650}
          value={promoteDays}
          onChange={(e) => setPromoteDays(e.target.value)}
          placeholder="المدة بالأيام (فارغ = دائم)"
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        />

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
        >
          <UserPlus className="h-4 w-4" />
          ترقية / تعيين مراقب
        </button>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-start text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/70 text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3 font-semibold">المراقب</th>
              <th className="px-4 py-3 font-semibold">الدرجة الحالية</th>
              <th className="px-4 py-3 font-semibold">تاريخ الترقية / الصلاحية</th>
              <th className="px-4 py-3 font-semibold">إجراءات الرقابة</th>
              <th className="px-4 py-3 font-semibold">تحكم</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                  جاري تحميل سجل المراقبين...
                </td>
              </tr>
            ) : moderators.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                  لا يوجد مراقبون حالياً.
                </td>
              </tr>
            ) : (
              moderators.map((mod) => (
                <tr key={mod.memberId} className="hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      <div>
                        <div className="font-bold text-white">
                          {mod.decoratedNick || mod.nickname}
                        </div>
                        <div className="text-xs text-slate-400">@{mod.username}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {mod.rank?.keyName === 'owner' ? (
                      <span className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-xs font-bold text-amber-300">
                        {mod.rank.nameAr}
                      </span>
                    ) : (
                      <select
                        value={mod.rankId ?? ''}
                        onChange={(e) =>
                          void handleUpdateRank(mod, Number(e.target.value))
                        }
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
                      >
                        {staffRanks
                          .filter((r) => r.keyName !== 'owner')
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.nameAr} (وزن {r.weight})
                            </option>
                          ))}
                      </select>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    <div>الترقية: {formatDateAr(mod.promotedAt)}</div>
                    <div className="mt-1 flex items-center gap-1 text-slate-400">
                      <CalendarClock className="h-3.5 w-3.5 text-amber-400" />
                      {mod.remainingDays === null ? (
                        <span className="text-emerald-300">صلاحية دائمة</span>
                      ) : mod.remainingDays <= 0 ? (
                        <span className="text-rose-400">منتهية</span>
                      ) : (
                        <span className="text-amber-300">متبقي {mod.remainingDays} يوم</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <div className="flex flex-wrap gap-1.5">
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-white">
                        الكل: {mod.actionCounts.totalActions}
                      </span>
                      <span className="rounded bg-amber-500/10 px-2 py-0.5 text-amber-300">
                        طرد: {mod.actionCounts.kicksCount}
                      </span>
                      <span className="rounded bg-rose-500/10 px-2 py-0.5 text-rose-300">
                        باند: {mod.actionCounts.bansCount}
                      </span>
                      <span className="rounded bg-sky-500/10 px-2 py-0.5 text-sky-300">
                        كتم: {mod.actionCounts.mutesCount}
                      </span>
                      <span className="rounded bg-indigo-500/10 px-2 py-0.5 text-indigo-300">
                        حذف: {mod.actionCounts.deletesCount}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {mod.rank?.keyName !== 'owner' && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const days = window.prompt('تحديد مدة الصلاحية بالأيام (أو 0 للدائم):', '30');
                            if (days === null || !mod.rankId) return;
                            const num = Number(days);
                            void handleUpdateRank(mod, mod.rankId, num <= 0 ? null : num);
                          }}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                        >
                          المدة
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDemote(mod)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                          سحب
                        </button>
                      </div>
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
