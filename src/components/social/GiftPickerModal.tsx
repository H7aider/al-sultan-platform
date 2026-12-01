'use client';

import React, { useState } from 'react';
import { Gift, Loader2, Sparkles, X } from 'lucide-react';
import { buildTenantFetchHeaders } from '@/components/chat/fingerprint';
import type { ChatMemberDTO, GiftDTO } from '@/components/chat/types';

interface GiftPickerModalProps {
  slug: string;
  target: ChatMemberDTO;
  gifts: GiftDTO[];
  activeRoomId: number | null;
  onClose: () => void;
  onRefreshSync: () => Promise<void> | void;
}

export function GiftPickerModal({
  slug,
  target,
  gifts,
  activeRoomId,
  onClose,
  onRefreshSync,
}: GiftPickerModalProps) {
  const [selectedGiftId, setSelectedGiftId] = useState<number>(gifts[0]?.id ?? 0);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  async function handleSendGift(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedGiftId || sending) return;
    setSending(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/moderation/action`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            action: 'send_gift',
            targetMemberId: target.id,
            giftId: selectedGiftId,
            roomId: target.currentRoomId ?? activeRoomId,
            note: note.trim() || null,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: data.error || 'تعذر إرسال الهدية',
        });
        return;
      }
      setFeedback({ type: 'ok', text: 'تم إرسال الهدية والاحتفال بها في الغرفة!' });
      await onRefreshSync();
      window.setTimeout(() => {
        onClose();
      }, 700);
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        data-testid="gift-picker-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl border border-pink-500/35 bg-slate-900 p-5 text-slate-100 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-pink-500/20 text-pink-300">
              <Gift className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-white truncate">
                إرسال هدية تفاعلية
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                المستلم: <span className="text-pink-300 font-bold">{target.decoratedNick}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSendGift} className="space-y-3">
          {gifts.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-4">
              لا توجد هدايا مفعلة في هذا الشات حالياً.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto">
              {gifts.map((g) => {
                const selected = g.id === selectedGiftId;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGiftId(g.id)}
                    className={`rounded-2xl border p-3 text-center transition space-y-1 ${
                      selected
                        ? 'border-pink-400 bg-pink-500/20 ring-1 ring-pink-400/50'
                        : 'border-white/10 bg-slate-950/75 hover:border-pink-400/40'
                    }`}
                  >
                    {g.mediaId ? (
                      <img
                        src={`/api/t/${slug}/media/${g.mediaId}`}
                        alt={g.name}
                        className="mx-auto h-10 w-10 rounded-xl object-cover"
                      />
                    ) : (
                      <div className="text-2xl">{g.iconEmoji}</div>
                    )}
                    <p className="truncate text-xs font-bold text-white">
                      {g.name}
                    </p>
                    <p className="text-[10px] font-bold text-amber-300">
                      +{g.pointsValue} نقطة • {g.animationStyle}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          <input
            type="text"
            maxLength={255}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="أضف رسالة إهداء لطيفة (اختياري)..."
            className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-pink-400/50 focus:outline-none"
          />

          {feedback && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={!selectedGiftId || sending}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-pink-600 to-amber-600 py-2.5 text-xs font-extrabold text-white shadow transition hover:opacity-90 disabled:opacity-50"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            <span>إرسال الهدية الآن</span>
          </button>
        </form>
      </div>
    </div>
  );
}
