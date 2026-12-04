'use client';

import React from 'react';
import { Sparkles, X } from 'lucide-react';

interface RoomEffectsOverlayProps {
  ambianceEffect?: string | null;
  spotlightText?: string | null;
  canClearSpotlight?: boolean;
  onClearSpotlight?: () => void;
}

const EFFECT_PARTICLES: Record<string, string[]> = {
  snow: ['❄️', '❅', '❆', '❄️', '❅', '❄️', '❆', '❄️', '❅', '❄️'],
  roses: ['🌹', '🌸', '🌺', '🌹', '🌷', '🌸', '🌹', '🌺', '🌹', '🌸'],
  stars: ['✨', '⭐', '🌟', '✨', '💫', '⭐', '✨', '🌟', '✨', '⭐'],
  confetti: ['🎉', '🎊', '✨', '👑', '🎈', '🎉', '🎊', '✨', '👑', '🎉'],
  night: ['🌙', '✨', '⭐', '🌙', '💫', '✨', '⭐', '🌙', '✨', '⭐'],
};

export function RoomEffectsOverlay({
  ambianceEffect,
  spotlightText,
  canClearSpotlight = false,
  onClearSpotlight,
}: RoomEffectsOverlayProps) {
  const particles = ambianceEffect ? EFFECT_PARTICLES[ambianceEffect] ?? null : null;

  return (
    <>
      {spotlightText && (
        <div
          data-testid="room-spotlight-banner"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-amber-400/50 bg-gradient-to-l from-amber-500/25 via-yellow-500/20 to-amber-500/25 px-3 py-1.5 text-xs font-extrabold text-amber-950 dark:text-amber-200"
          style={{
            background: 'linear-gradient(90deg, #111318 0%, #451a03 50%, #111318 100%)',
            color: '#fde68a',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400 animate-pulse" />
            <span className="truncate">{spotlightText}</span>
          </div>
          {canClearSpotlight && onClearSpotlight && (
            <button
              type="button"
              onClick={onClearSpotlight}
              className="shrink-0 rounded p-0.5 text-amber-300 hover:bg-white/10"
              title="إزالة رسالة الأضواء"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {particles && (
        <div
          aria-hidden="true"
          data-testid="room-ambiance-particles"
          className="pointer-events-none fixed inset-0 z-[35] overflow-hidden"
        >
          <style>{`
            @keyframes alsultanFall {
              0% { transform: translateY(-10vh) rotate(0deg); opacity: 0; }
              15% { opacity: 0.85; }
              85% { opacity: 0.75; }
              100% { transform: translateY(105vh) rotate(360deg); opacity: 0; }
            }
          `}</style>
          {particles.map((glyph, idx) => (
            <span
              key={idx}
              className="absolute select-none text-base sm:text-lg"
              style={{
                left: `${(idx * 10 + 4) % 96}%`,
                top: '-8vh',
                animation: `alsultanFall ${6 + (idx % 5) * 1.4}s linear ${(idx % 4) * 1.2}s infinite`,
              }}
            >
              {glyph}
            </span>
          ))}
        </div>
      )}
    </>
  );
}
