'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Flame,
  Loader2,
  ShoppingBag,
  Sparkles,
  Star,
} from 'lucide-react';
import { buildTenantFetchHeaders } from '@/components/chat/fingerprint';
import { getNickGradientClass } from '@/lib/name-gradients';
import type { PointsEconomyConfig } from '@/lib/points-economy';
import type {
  MemberPurchaseDTO,
  MemberStreakDTO,
  StoreItemDTO,
} from '@/components/chat/types';

interface RewardsApiPayload {
  points: number;
  streak: MemberStreakDTO;
  economy: PointsEconomyConfig;
  storeItems: StoreItemDTO[];
  activePurchases: MemberPurchaseDTO[];
}

export function RewardsStoreView({
  slug,
  activeRoomId,
  onRefreshSync,
}: {
  slug: string;
  activeRoomId: number | null;
  onRefreshSync: () => Promise<void> | void;
}) {
  const [data, setData] = useState<RewardsApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const fetchRewards = useCallback(async (): Promise<RewardsApiPayload | null> => {
    const res = await fetch(`/api/t/${encodeURIComponent(slug)}/rewards`, {
      headers: buildTenantFetchHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as RewardsApiPayload;
  }, [slug]);

  const loadRewards = useCallback(async () => {
    const json = await fetchRewards();
    if (json) setData(json);
  }, [fetchRewards]);

  useEffect(() => {
    let active = true;
    fetchRewards()
      .then((json) => {
        if (active && json) setData(json);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchRewards]);

  async function runPost(key: string, payload: Record<string, unknown>) {
    if (busyKey) return;
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/rewards`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: json.error || 'تعذر تنفيذ العملية حالياً',
        });
        return;
      }
      if (json.message) {
        setFeedback({ type: 'ok', text: json.message });
      }
      await loadRewards();
      await onRefreshSync();
    } finally {
      setBusyKey(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
        <span>جاري تحميل المتجر وسلسلة الحضور اليومي...</span>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-6 text-center text-xs text-slate-400">
        تعذر تحميل بيانات المتجر والحضور حالياً.
      </div>
    );
  }

  const { points, streak, economy, storeItems, activePurchases } = data;

  return (
    <div className="space-y-4" data-testid="rewards-store-view">
      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold ${
            feedback.type === 'ok'
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-400/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* 1. Daily Streak & Smart Missions */}
      {economy.streakEnabled && (
        <section className="rounded-2xl border border-amber-400/35 bg-gradient-to-l from-amber-500/15 via-slate-900/90 to-rose-500/10 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500 to-rose-600 text-white shadow-lg">
                <Flame className="h-6 w-6" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  سلسلة الحضور اليومي: {streak.currentStreak} يوم 🔥
                </h3>
                <p className="text-[11px] text-amber-200/90">
                  أطول سلسلة لك: {streak.longestStreak} يوم • كل 7 أيام متتالية تمنحك +{economy.streak7BonusPoints} نقطة إضافية!
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={streak.checkedInToday || busyKey !== null}
              onClick={() => void runPost('checkin', { action: 'checkin' })}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold transition ${
                streak.checkedInToday
                  ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-300 cursor-default'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400 shadow-lg'
              }`}
            >
              {streak.checkedInToday ? (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>تم تسجيل حضورك اليوم ✅</span>
                </>
              ) : (
                <>
                  <Flame className="h-4 w-4" />
                  <span>
                    {busyKey === 'checkin'
                      ? 'جاري التسجيل...'
                      : `سجّل حضورك اليوم (+${economy.dailyCheckinPoints} ⭐)`}
                  </span>
                </>
              )}
            </button>
          </div>

          {/* 4 Smart Daily Missions */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {streak.missions.map((m) => {
              const pct = Math.min(100, Math.round((m.progress / Math.max(1, m.target)) * 100));
              const canClaim = m.key !== 'checkin' && m.completed && !m.claimed;
              return (
                <div
                  key={m.key}
                  className="rounded-xl border border-white/10 bg-slate-950/75 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-100">{m.labelAr}</span>
                    <span className="shrink-0 font-extrabold text-amber-300">
                      +{m.rewardPoints} ⭐
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all ${
                        m.claimed ? 'bg-emerald-500' : 'bg-amber-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-400">
                      التقدم: {m.progress} / {m.target}
                    </span>
                    {m.claimed ? (
                      <span className="font-bold text-emerald-400">مكتملة ✅</span>
                    ) : canClaim ? (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runPost(`mission-${m.key}`, {
                            action: 'claim_mission',
                            missionKey: m.key,
                          })
                        }
                        className="rounded-lg bg-amber-500 px-2.5 py-1 text-[10px] font-extrabold text-slate-950 hover:bg-amber-400"
                      >
                        {busyKey === `mission-${m.key}` ? '...' : 'استلام المكافأة'}
                      </button>
                    ) : (
                      <span className="text-slate-500">قيد الإنجاز</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Active Perks Strip */}
      {activePurchases.length > 0 && (
        <section className="rounded-2xl border border-emerald-400/25 bg-emerald-500/10 p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" />
            <span>امتيازاتك المفعّلة حالياً</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {activePurchases.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-slate-950/75 px-2.5 py-1 text-[11px] font-bold text-emerald-200"
              >
                <span>✨ {p.itemNameSnapshot}</span>
                {p.expiresAt && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                    <Clock className="h-2.5 w-2.5" />
                    حتى {new Date(p.expiresAt).toLocaleDateString('ar-SA')}
                  </span>
                )}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* 2. Luxury Points Rewards Store */}
      {economy.storeEnabled ? (
        <section className="rounded-2xl border border-white/10 bg-slate-900/85 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-extrabold text-white">
                متجر المكافآت الفاخر بالنقاط
              </h3>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-xs font-extrabold text-amber-300">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              <span>رصيدك: {points} نقطة</span>
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {storeItems.map((item) => {
              const affordable = points >= item.pricePoints;
              const isBuying = busyKey === `buy-${item.id}`;
              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-slate-950/75 p-3.5 hover:border-amber-400/40 transition"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-2xl">
                      {item.iconEmoji}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="text-xs font-extrabold text-white">{item.nameAr}</h4>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                        {item.descriptionAr}
                      </p>
                      {item.effectType === 'animated_gradient' && (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-slate-900/90 px-2.5 py-1">
                          <span className="text-[10px] text-slate-400">معاينة:</span>
                          <span
                            className={`text-xs font-black ${getNickGradientClass(item.effectValue)}`}
                          >
                            السلطان ✨
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="rounded-lg bg-amber-500/20 px-2 py-0.5 font-extrabold text-amber-300">
                        ⭐ {item.pricePoints} نقطة
                      </span>
                      <span className="text-slate-400">
                        {item.durationHours > 0 ? `${item.durationHours} ساعة` : 'تأثير فوري'}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={!affordable || busyKey !== null}
                      onClick={() =>
                        void runPost(`buy-${item.id}`, {
                          action: 'purchase',
                          itemId: item.id,
                          roomId: activeRoomId,
                        })
                      }
                      className={`rounded-xl px-3 py-1.5 text-[11px] font-extrabold transition ${
                        affordable
                          ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                          : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      {isBuying
                        ? 'جاري التفعيل...'
                        : affordable
                          ? 'شراء وتفعيل'
                          : 'نقاط غير كافية'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-6 text-center text-xs text-slate-400">
          متجر المكافآت متوقف مؤقتاً من قبل الإدارة.
        </div>
      )}
    </div>
  );
}
