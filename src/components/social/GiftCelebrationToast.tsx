'use client';

import React, { useEffect } from 'react';
import { Sparkles } from 'lucide-react';
import type { ChatMessageDTO } from '@/components/chat/types';

interface GiftCelebrationToastProps {
  message: ChatMessageDTO;
  onDone: () => void;
}

export function GiftCelebrationToast({
  message,
  onDone,
}: GiftCelebrationToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      onDone();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [message.id, onDone]);

  return (
    <div
      data-testid="gift-celebration-toast"
      className="pointer-events-none fixed top-16 inset-x-0 z-[55] flex justify-center px-4"
    >
      <div className="max-w-lg w-full rounded-2xl border border-amber-400/60 bg-gradient-to-l from-pink-950/95 via-slate-900/95 to-amber-950/95 px-4 py-3 text-center shadow-2xl backdrop-blur animate-bounce">
        <div className="flex items-center justify-center gap-2 text-xs font-extrabold text-amber-300">
          <Sparkles className="h-4 w-4 text-pink-400 shrink-0" />
          <span>احتفال هدية جديدة في الغرفة!</span>
          <Sparkles className="h-4 w-4 text-pink-400 shrink-0" />
        </div>
        <p className="mt-1 text-xs font-semibold text-white break-words">
          {message.content}
        </p>
      </div>
    </div>
  );
}
