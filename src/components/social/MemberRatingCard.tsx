'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Award, Loader2, Star } from 'lucide-react';
import { buildTenantFetchHeaders } from '@/components/chat/fingerprint';
import type { ChatMemberDTO, SerializableViewer } from '@/components/chat/types';
import type { RatingsSummaryDTO } from './types';

interface MemberRatingCardProps {
  slug: string;
  viewer: SerializableViewer;
  target: ChatMemberDTO;
  primaryColor: string;
  onRefreshSync?: () => Promise<void> | void;
}

export function MemberRatingCard({
  slug,
  viewer,
  target,
  primaryColor,
  onRefreshSync,
}: MemberRatingCardProps) {
  const [summary, setSummary] = useState<RatingsSummaryDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [stars, setStars] = useState<number>(5);
  const [review, setReview] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadRatings = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/ratings?targetMemberId=${target.id}`,
        {
          headers: buildTenantFetchHeaders(),
          cache: 'no-store',
        }
      );
      if (res.ok) {
        const data = (await res.json()) as RatingsSummaryDTO;
        setSummary(data);
        if (data.myRating) {
          setStars(data.myRating.stars);
          setReview(data.myRating.reviewText ?? '');
        } else {
          setStars(5);
          setReview('');
        }
      }
    } finally {
      setLoading(false);
    }
  }, [slug, target.id]);

  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    fetch(
      `/api/t/${encodeURIComponent(slug)}/ratings?targetMemberId=${target.id}`,
      {
        headers: buildTenantFetchHeaders(),
        cache: 'no-store',
        signal: ctrl.signal,
      }
    )
      .then(async (res) => {
        if (!active || !res.ok) return;
        const data = (await res.json()) as RatingsSummaryDTO;
        if (!active) return;
        setSummary(data);
        if (data.myRating) {
          setStars(data.myRating.stars);
          setReview(data.myRating.reviewText ?? '');
        } else {
          setStars(5);
          setReview('');
        }
      })
      .catch(() => {
        // ignore network/abort error so spinner never hangs
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [slug, target.id]);

  const effectiveCount = summary?.count ?? target.ratingCount;
  const effectiveAverage =
    summary !== null
      ? summary.average
      : target.ratingCount > 0
        ? target.ratingSum / target.ratingCount
        : 0;
  const formattedAverage =
    effectiveCount > 0 ? effectiveAverage.toFixed(1) : '0.0';
  const badges = summary?.badges ?? target.badgesJson ?? [];

  const canSubmitRating = !viewer.isGuest && target.id !== viewer.memberId;

  async function handleSaveRating(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmitRating || submitting) return;
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/ratings`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          targetMemberId: target.id,
          stars,
          review: review.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        isUpdate?: boolean;
      };
      if (!res.ok) {
        setStatusMsg({
          type: 'err',
          text: data.error || 'تعذر حفظ التقييم',
        });
        return;
      }
      setStatusMsg({
        type: 'ok',
        text: data.isUpdate ? 'تم تحديث تقييمك بنجاح' : 'تم حفظ تقييمك بنجاح',
      });
      await loadRatings();
      if (onRefreshSync) {
        await onRefreshSync();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      data-testid="member-rating-card"
      className="rounded-2xl border border-amber-500/25 bg-slate-950/75 p-3 space-y-2.5 text-slate-100"
    >
      {/* Summary Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-xs font-extrabold text-amber-300">
            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
            <span>★ {formattedAverage}</span>
          </span>
          <span className="text-[11px] text-slate-400">
            ({effectiveCount} {effectiveCount === 1 ? 'تقييم' : 'تقييمات'})
          </span>
        </div>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
      </div>

      {/* Earned Badges */}
      {badges.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {badges.slice(0, 6).map((badge) => (
            <span
              key={badge}
              className="inline-flex items-center gap-1 rounded-full border border-purple-400/35 bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-200"
            >
              <Award className="h-2.5 w-2.5 text-purple-300" />
              <span>{badge}</span>
            </span>
          ))}
        </div>
      )}

      {/* Rating Form (registered non-self members only) */}
      {canSubmitRating && (
        <form onSubmit={handleSaveRating} className="space-y-2 border-t border-white/10 pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-300">
              {summary?.myRating ? 'تعديل تقييمك:' : 'قيّم هذا العضو:'}
            </span>
            <div className="flex items-center gap-1" role="group" aria-label="اختيار النجوم">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setStars(n)}
                  aria-label={`${n} نجوم`}
                  className="rounded p-0.5 transition hover:scale-110"
                >
                  <Star
                    className={`h-4 w-4 ${
                      n <= stars
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-slate-600'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={2}
            maxLength={255}
            value={review}
            onChange={(e) => setReview(e.target.value)}
            placeholder="اكتب مراجعة قصيرة (اختياري، حتى 255 حرفاً)..."
            className="w-full rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400/60 focus:outline-none"
          />

          {statusMsg && (
            <p
              className={`text-[11px] font-semibold ${
                statusMsg.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {statusMsg.text}
            </p>
          )}

          {/* CRITICAL: Button text MUST be 'حفظ التقييم' (NEVER 'إرسال') */}
          <button
            type="submit"
            disabled={submitting}
            data-testid="rating-submit-btn"
            className="w-full rounded-xl py-1.5 text-xs font-extrabold text-white transition hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: primaryColor || '#d97706' }}
          >
            {submitting ? 'جاري الحفظ...' : 'حفظ التقييم'}
          </button>
        </form>
      )}

      {/* Recent Reviews */}
      {summary && summary.ratings.length > 0 && (
        <div className="space-y-1.5 border-t border-white/10 pt-2">
          <p className="text-[10px] font-bold text-slate-400">أحدث المراجعات</p>
          {summary.ratings.slice(0, 3).map((r) => (
            <div
              key={r.id}
              className="rounded-lg bg-slate-900/80 px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="font-bold truncate"
                  style={{ color: r.raterNickColor }}
                >
                  {r.raterDecoratedNick}
                </span>
                <span className="shrink-0 text-amber-300 font-bold">
                  ★ {r.stars}
                </span>
              </div>
              {r.reviewText && (
                <p className="mt-0.5 break-words text-slate-300">
                  {r.reviewText}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
