'use client';

import React, { useMemo, useState } from 'react';
import type { SmileyDTO } from './types';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WORD_CHAR_RE = /[\u0600-\u06FFa-zA-Z0-9_]/;

/**
 * Safely renders text with interactive animated/custom smiley shortcuts
 * (e.g. `ف1`, `ف24`, `:rose:`) replaced inline with animated <img> elements.
 * Matches longest codes first so `ف10` never collides with `ف1`.
 */
export function SmileyText({
  text,
  smileys = [],
  sizeClass = 'h-7 w-7',
}: {
  text: string;
  smileys?: SmileyDTO[];
  sizeClass?: string;
}) {
  const { pattern, map } = useMemo(() => {
    const active = smileys.filter((s) => s.isActive && s.code && s.src);
    if (active.length === 0) {
      return { pattern: null as string | null, map: new Map<string, SmileyDTO>() };
    }
    const sorted = [...active].sort((a, b) => b.code.length - a.code.length);
    const m = new Map<string, SmileyDTO>();
    const parts: string[] = [];
    for (const s of sorted) {
      if (!m.has(s.code)) {
        m.set(s.code, s);
        parts.push(escapeRegex(s.code));
      }
    }
    return {
      pattern: parts.length > 0 ? parts.join('|') : null,
      map: m,
    };
  }, [smileys]);

  if (!text || !pattern) {
    return <>{text}</>;
  }

  const matcher = new RegExp(pattern, 'g');
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = matcher.exec(text)) !== null) {
    const code = match[0];
    const start = match.index;
    const end = start + code.length;
    const prevChar = start > 0 ? text[start - 1] : '';
    const nextChar = end < text.length ? text[end] : '';

    // Avoid matching inside the middle of an unrelated word if code starts/ends with letter/digit
    const startsWithWord = WORD_CHAR_RE.test(code[0] ?? '');
    const endsWithDigit = /[0-9]/.test(code[code.length - 1] ?? '');
    const endsWithWord = WORD_CHAR_RE.test(code[code.length - 1] ?? '');

    const blockedBefore = startsWithWord && prevChar !== '' && WORD_CHAR_RE.test(prevChar);
    const blockedAfter =
      (endsWithDigit && nextChar !== '' && /[0-9]/.test(nextChar)) ||
      (endsWithWord && !endsWithDigit && nextChar !== '' && WORD_CHAR_RE.test(nextChar));

    if (blockedBefore || blockedAfter) {
      continue;
    }

    const smiley = map.get(code);
    if (!smiley) continue;

    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }
    nodes.push(
      // eslint-disable-next-line @next/next/no-img-element
      <img
        key={`sm-${keyIdx++}-${start}`}
        src={smiley.src}
        alt={smiley.label || smiley.code}
        title={`${smiley.label} (${smiley.code})`}
        loading="lazy"
        className={`inline-block ${sizeClass} align-middle mx-0.5 object-contain select-none`}
      />
    );
    lastIndex = end;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return <>{nodes}</>;
}

const CLASSIC_EMOJIS = [
  '😀', '😂', '😍', '🥰', '😎', '🤩', '🔥', '❤️',
  '🌹', '👑', '✨', '👏', '🎉', '☕', '🤲', '💯',
];

/**
 * Unified interactive Smiley & Emoji Picker Popover used in Public Chat,
 * Private Messages, and Wall composers right next to the message input.
 */
export function SmileyPickerPanel({
  smileys = [],
  isClassic = false,
  onInsert,
}: {
  smileys?: SmileyDTO[];
  isClassic?: boolean;
  onInsert: (token: string) => void;
}) {
  const [tab, setTab] = useState<'animated' | 'emoji'>(
    smileys.length > 0 ? 'animated' : 'emoji'
  );
  const [brokenIds, setBrokenIds] = useState<number[]>([]);
  const activeSmileys = useMemo(
    () =>
      smileys.filter(
        (s) => s.isActive && Boolean(s.src) && !brokenIds.includes(s.id)
      ),
    [brokenIds, smileys]
  );

  return (
    <div
      data-testid="smiley-picker-panel"
      className={`mb-2 rounded-2xl border p-2 shadow-lg ${
        isClassic
          ? 'border-slate-300 bg-white text-slate-900'
          : 'border-white/15 bg-slate-950 text-white'
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2 border-b pb-1.5 border-white/10">
        <div className="flex items-center gap-1 text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setTab('animated')}
            className={`rounded-lg px-2.5 py-1 transition ${
              tab === 'animated'
                ? isClassic
                  ? 'bg-[#111318] text-white'
                  : 'bg-amber-500 text-slate-950'
                : isClassic
                  ? 'text-slate-600 hover:bg-slate-100'
                  : 'text-slate-400 hover:bg-white/10'
            }`}
          >
            سمايلات متحركة ({activeSmileys.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('emoji')}
            className={`rounded-lg px-2.5 py-1 transition ${
              tab === 'emoji'
                ? isClassic
                  ? 'bg-[#111318] text-white'
                  : 'bg-amber-500 text-slate-950'
                : isClassic
                  ? 'text-slate-600 hover:bg-slate-100'
                  : 'text-slate-400 hover:bg-white/10'
            }`}
          >
            إيموجي سريعة
          </button>
        </div>
        <span className="text-[10px] text-slate-400">
          اضغط أو اكتب الاختصار مثل ف1
        </span>
      </div>

      {tab === 'animated' && activeSmileys.length > 0 ? (
        <div className="grid max-h-44 grid-cols-6 gap-1.5 overflow-y-auto p-0.5 sm:grid-cols-8">
          {activeSmileys.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onInsert(` ${s.code} `)}
              title={`${s.label} — اكتب ${s.code}`}
              className={`group flex flex-col items-center justify-center gap-0.5 rounded-xl border p-1.5 transition hover:scale-105 ${
                isClassic
                  ? 'border-slate-200 bg-slate-50 hover:border-slate-400'
                  : 'border-white/5 bg-slate-900 hover:border-amber-400/50 hover:bg-slate-800'
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={s.src}
                alt={s.label}
                decoding="async"
                onError={() =>
                  setBrokenIds((prev) => (prev.includes(s.id) ? prev : [...prev, s.id]))
                }
                className="h-8 w-8 object-contain"
              />
              <span
                className={`text-[9px] font-bold leading-none ${
                  isClassic ? 'text-slate-600' : 'text-amber-300/90'
                }`}
              >
                {s.code}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1">
          {CLASSIC_EMOJIS.map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => onInsert(em)}
              className={`rounded-lg px-2 py-1 text-lg transition ${
                isClassic ? 'hover:bg-slate-100' : 'hover:bg-white/10'
              }`}
            >
              {em}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
