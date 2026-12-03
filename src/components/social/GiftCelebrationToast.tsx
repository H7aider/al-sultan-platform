'use client';

import React, { useEffect, useRef } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { ChatMessageDTO } from '@/components/chat/types';

interface GiftCelebrationToastProps {
  message: ChatMessageDTO;
  onDone: () => void;
}

export function GiftCelebrationToast({
  message,
  onDone,
}: GiftCelebrationToastProps) {
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      onDoneRef.current();
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [message.id]);

  return (
    <div
      data-testid="gift-celebration-toast"
      className="pointer-events-none fixed top-16 inset-x-0 z-[55] flex justify-center px-4"
    >
      <div className="pointer-events-auto relative max-w-lg w-full rounded-2xl border border-amber-400/60 bg-gradient-to-l from-pink-950/95 via-slate-900/95 to-amber-950/95 px-4 py-3 text-center shadow-2xl backdrop-blur">
        <button
          type="button"
          onClick={() => onDoneRef.current()}
          aria-label="إغلاق إشعار الهدية"
          className="absolute top-2 left-2 rounded-lg p-1 text-slate-300 hover:bg-white/15 hover:text-white transition"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="flex items-center justify-center gap-2 text-xs font-extrabold text-amber-300">
          <Sparkles className="h-4 w-4 text-pink-400 shrink-0" />
          <span>احتفال هدية جديدة في الغرفة!</span>
          <Sparkles className="h-4 w-4 text-pink-400 shrink-0" />
        </div>
        <p className="mt-1 text-xs font-semibold text-white break-words px-5">
          {message.content}
        </p>
      </div>
    </div>
  );
}
