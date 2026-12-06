'use client';

import React, { useEffect, useState } from 'react';
import {
  Coffee,
  Crown,
  Gamepad2,
  Lock,
  Play,
  Sparkles,
  Timer,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type {
  WatchCountdownState,
  WatchIntermissionState,
  WatchNowNextInfo,
  WatchScoreboardState,
  WatchViewerPresence,
} from './watch-livekit-protocol';

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function WatchFloatingCommentsOverlay({
  comments,
  hasScoreboard = false,
}: {
  comments: Array<{ id: number; nick: string; color: string; text: string }>;
  hasScoreboard?: boolean;
}) {
  if (comments.length === 0) return null;
  return (
    <div
      data-testid="watch-floating-comments"
      className={`pointer-events-none absolute ${
        hasScoreboard ? 'top-11' : 'top-9'
      } left-2 z-20 flex max-w-[76%] sm:max-w-[68%] flex-col items-start gap-1`}
    >
      {comments.slice(-3).map((c) => (
        <div
          key={c.id}
          className="[&:nth-child(n+3)]:hidden sm:[&:nth-child(n+3)]:block rounded-xl border border-white/10 bg-black/55 px-2.5 py-1 text-[10.5px] sm:text-[11px] leading-snug text-white shadow-md backdrop-blur-md transition-all duration-300"
        >
          <span className="font-extrabold ml-1" style={{ color: c.color }}>
            {c.nick}:
          </span>
          <span className="text-slate-100 break-words">{c.text}</span>
        </div>
      ))}
    </div>
  );
}

export function WatchScoreboardOverlay({
  scoreboard,
}: {
  scoreboard: WatchScoreboardState;
}) {
  if (!scoreboard.active) return null;
  return (
    <div
      data-testid="watch-scoreboard-overlay"
      className="pointer-events-none absolute top-2 left-2 z-20 flex items-center gap-1.5 rounded-xl border border-amber-400/45 bg-slate-950/88 px-2.5 py-1 text-[11px] font-extrabold text-white shadow-xl backdrop-blur-md"
    >
      <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-400" />
      <span className="max-w-[78px] truncate text-sky-200">{scoreboard.homeName}</span>
      <span className="rounded-md bg-amber-500 px-1.5 py-0.5 font-mono text-xs font-black text-slate-950">
        {scoreboard.homeScore} - {scoreboard.awayScore}
      </span>
      <span className="max-w-[78px] truncate text-emerald-200">{scoreboard.awayName}</span>
      {scoreboard.periodLabel && (
        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
          {scoreboard.periodLabel}
        </span>
      )}
    </div>
  );
}

export function WatchNowNextTicker({
  info,
  fallbackSummary,
  hidden = false,
}: {
  info: WatchNowNextInfo;
  fallbackSummary?: string | null;
  hidden?: boolean;
}) {
  const summary = (info.summary || fallbackSummary || '').trim();
  const nextItem = info.queue[0] ?? null;
  if (hidden || (!summary && !nextItem)) return null;

  return (
    <div
      data-testid="watch-now-next-ticker"
      className="pointer-events-none absolute bottom-1 right-2 left-2 z-15 flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-white/10 bg-black/55 px-2 py-0.5 text-[9.5px] sm:text-[10px] text-slate-100 backdrop-blur-sm"
    >
      {summary && (
        <span className="truncate font-semibold">
          <strong className="text-amber-300 ml-1">يعرض الآن:</strong>
          {summary}
        </span>
      )}
      {nextItem && (
        <span className="truncate font-bold text-emerald-200 mr-auto">
          ⏭ التالي: {nextItem.title}
        </span>
      )}
    </div>
  );
}

export function WatchJoinToastOverlay({
  joinToasts,
}: {
  joinToasts: Array<{ id: string; nick: string }>;
}) {
  if (joinToasts.length === 0) return null;
  return (
    <div
      data-testid="watch-join-toasts"
      className="pointer-events-none absolute bottom-10 right-2.5 z-22 flex flex-col items-end gap-1"
    >
      {joinToasts.map((item) => (
        <div
          key={item.id}
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-slate-950/82 px-3 py-1 text-[10px] font-extrabold text-amber-100 shadow-lg backdrop-blur-md"
        >
          <span>🍿</span>
          <span>انضم {item.nick} إلى السهرة الآن</span>
        </div>
      ))}
    </div>
  );
}

export function WatchIntermissionOverlay({
  state,
  canControl,
  onResume,
}: {
  state: WatchIntermissionState;
  canControl: boolean;
  onResume: () => void;
}) {
  const [remainingSec, setRemainingSec] = useState<number>(0);

  useEffect(() => {
    if (!state.active || !state.resumeAtMs) return;
    const update = () => {
      setRemainingSec(Math.max(0, Math.ceil((state.resumeAtMs! - Date.now()) / 1000)));
    };
    const t0 = window.setTimeout(update, 0);
    const interval = window.setInterval(update, 500);
    return () => {
      window.clearTimeout(t0);
      window.clearInterval(interval);
    };
  }, [state.active, state.resumeAtMs]);

  if (!state.active) return null;

  return (
    <div
      data-testid="watch-intermission-overlay"
      className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-slate-950/92 p-4 text-center backdrop-blur-md"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-400/40">
        <Coffee className="h-6 w-6 animate-pulse" />
      </div>
      <div className="space-y-1 max-w-xs">
        <p className="text-sm sm:text-base font-extrabold text-white">
          {state.message || 'استراحة مؤقتة — نعود بعد قليل'}
        </p>
        {state.resumeAtMs && remainingSec > 0 && (
          <p className="font-mono text-lg font-black text-amber-300">
            ⏱️ {formatCountdown(remainingSec)}
          </p>
        )}
      </div>
      {canControl && (
        <button
          type="button"
          data-testid="watch-resume-intermission-btn"
          onClick={onResume}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-lg hover:bg-emerald-400 transition"
        >
          <Play className="h-3.5 w-3.5" />
          <span>استئناف البث الآن</span>
        </button>
      )}
    </div>
  );
}

export function WatchCountdownOverlay({
  state,
  canControl,
  onSkipNow,
}: {
  state: WatchCountdownState;
  canControl: boolean;
  onSkipNow: () => void;
}) {
  const [remainingSec, setRemainingSec] = useState<number>(0);

  useEffect(() => {
    if (!state.active || !state.endsAtMs) return;
    const update = () => {
      setRemainingSec(Math.max(0, Math.ceil((state.endsAtMs - Date.now()) / 1000)));
    };
    const t0 = window.setTimeout(update, 0);
    const interval = window.setInterval(update, 300);
    return () => {
      window.clearTimeout(t0);
      window.clearInterval(interval);
    };
  }, [state.active, state.endsAtMs]);

  if (!state.active) return null;

  return (
    <div
      data-testid="watch-countdown-overlay"
      className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-gradient-to-b from-slate-950/95 via-indigo-950/92 to-slate-950/95 p-4 text-center backdrop-blur-md"
    >
      <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-[11px] font-extrabold text-amber-200">
        <Timer className="h-3.5 w-3.5 animate-spin" />
        <span>عدّاد بدء السهرة التنازلي</span>
      </div>
      <p className="text-xs sm:text-sm font-bold text-slate-200 max-w-xs truncate">
        🎬 {state.title || 'السهرة المباشرة'} — جهّزوا الفشار! 🍿
      </p>
      <div className="font-mono text-4xl sm:text-5xl font-black tracking-wider text-amber-400 drop-shadow-[0_0_20px_rgba(251,191,36,0.5)]">
        {formatCountdown(remainingSec)}
      </div>
      {canControl && (
        <button
          type="button"
          data-testid="watch-skip-countdown-btn"
          onClick={onSkipNow}
          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>ابدأ العرض فوراً</span>
        </button>
      )}
    </div>
  );
}

export function WatchViewersRosterPopover({
  open,
  viewers,
  coHostMemberId,
  onClose,
}: {
  open: boolean;
  viewers: WatchViewerPresence[];
  coHostMemberId: number | null;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div
      data-testid="watch-viewers-roster-popover"
      className="absolute top-10 right-2 z-30 w-56 rounded-2xl border border-amber-400/40 bg-slate-950/95 p-2.5 text-white shadow-2xl backdrop-blur-md space-y-2"
    >
      <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-300">
          <Users className="h-3.5 w-3.5" />
          <span>من يشاهد معنا الآن ({viewers.length})</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="max-h-40 overflow-y-auto space-y-1">
        {viewers.length === 0 ? (
          <p className="text-[11px] text-slate-400 text-center py-2">
            جاري تحديث قائمة المشاهدين...
          </p>
        ) : (
          viewers.map((v) => {
            const isRemote = coHostMemberId !== null && v.memberId === coHostMemberId;
            return (
              <div
                key={v.identity}
                className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2 py-1 text-[11px]"
              >
                <span className="truncate font-bold text-slate-100">{v.nick}</span>
                {v.isHost ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-300">
                    <Crown className="h-2.5 w-2.5" />
                    مضيف
                  </span>
                ) : isRemote ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-indigo-500/25 px-1.5 py-0.5 text-[9px] font-extrabold text-indigo-200">
                    <Gamepad2 className="h-2.5 w-2.5" />
                    الريموت
                  </span>
                ) : (
                  <span className="shrink-0 text-[9px] text-emerald-300 font-bold">
                    ● يشاهد
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function WatchPasswordGate({
  mediaTitle,
  hostNick,
  error,
  busy,
  onSubmitCode,
}: {
  mediaTitle: string;
  hostNick: string;
  error: string | null;
  busy: boolean;
  onSubmitCode: (code: string) => void;
}) {
  const [code, setCode] = useState('');
  return (
    <div
      data-testid="watch-password-gate"
      className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-slate-950/95 p-4 text-center"
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-400/40">
        <Lock className="h-5 w-5" />
      </div>
      <div className="space-y-0.5 max-w-xs">
        <p className="text-xs font-extrabold text-white">سهرة خاصة محمية برمز دخول</p>
        <p className="text-[10px] text-slate-400 truncate">
          «{mediaTitle}» • المضيف: {hostNick}
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) onSubmitCode(code.trim());
        }}
        className="flex w-full max-w-[240px] gap-1.5"
      >
        <input
          type="password"
          data-testid="watch-password-input"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="أدخل رمز السهرة..."
          className="flex-1 min-w-0 rounded-lg border border-white/20 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400"
        />
        <button
          type="submit"
          data-testid="watch-password-submit-btn"
          disabled={busy || !code.trim()}
          className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-45"
        >
          دخول
        </button>
      </form>
      {error && <p className="text-[10px] font-bold text-rose-400">{error}</p>}
    </div>
  );
}
