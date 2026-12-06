'use client';

import React, { useState } from 'react';
import {
  Bookmark,
  Coffee,
  Eye,
  EyeOff,
  ListVideo,
  MessageSquare,
  Moon,
  Palette,
  Play,
  Plus,
  Send,
  Sparkles,
  Sun,
  Timer,
  Trash2,
  Trophy,
  UserPlus,
  X,
} from 'lucide-react';
import type { ChatMemberDTO, ChatMessageDTO } from './types';
import type {
  WatchBookmark,
  WatchIntermissionState,
  WatchNowNextInfo,
  WatchScoreboardState,
  WatchVisualFilters,
} from './watch-livekit-protocol';

function formatShortTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Hybrid Broadcast Quick Comments Panel (read recent comments + send directly + toggle floating bubbles!)
 */
export function WatchQuickCommentsDrawer({
  messages,
  showFloatingBubbles,
  onToggleFloatingBubbles,
  onSendComment,
  onClose,
}: {
  messages: ChatMessageDTO[];
  showFloatingBubbles: boolean;
  onToggleFloatingBubbles: () => void;
  onSendComment: (text: string) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const recentTextMessages = messages
    .filter((m) => m.kind === 'text' && m.content.trim().length > 0)
    .slice(-14);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const txt = draft.trim();
    if (!txt || sending) return;
    setSending(true);
    try {
      await onSendComment(txt);
      setDraft('');
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      data-testid="watch-quick-comments-drawer"
      className="rounded-xl border border-sky-400/35 bg-slate-950/94 p-2.5 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-sky-300">
          <MessageSquare className="h-3.5 w-3.5" />
          <span>تعليقات البث المباشر</span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="watch-toggle-floating-bubbles-btn"
            onClick={onToggleFloatingBubbles}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
              showFloatingBubbles
                ? 'bg-sky-500/25 text-sky-200'
                : 'bg-white/10 text-slate-400'
            }`}
          >
            {showFloatingBubbles ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            <span>{showFloatingBubbles ? 'الطافية مفعّلة' : 'الطافية مخفية'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="max-h-28 overflow-y-auto space-y-1 rounded-lg bg-slate-900/80 p-2 text-[11px]">
        {recentTextMessages.length === 0 ? (
          <p className="text-center text-slate-400 py-2">
            لا توجد تعليقات بعد — اكتب أول تعليق ليظهر فوق البث للجميع!
          </p>
        ) : (
          recentTextMessages.map((m) => (
            <div key={m.id} className="leading-snug">
              <span
                className="font-extrabold ml-1"
                style={{ color: m.senderColorSnapshot || '#fbbf24' }}
              >
                {m.senderNickSnapshot}:
              </span>
              <span className="text-slate-200 break-words">{m.content}</span>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
        <input
          type="text"
          data-testid="watch-quick-comment-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="اكتب تعليقك ليظهر فوق البث والغرفة..."
          className="flex-1 min-w-0 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-sky-400"
        />
        <button
          type="submit"
          data-testid="watch-quick-comment-send-btn"
          disabled={sending || !draft.trim()}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}

/**
 * Personal Visual Cinema Filters (Brightness, Contrast, Night Eye-Care, Vivid Cinema)
 */
export function WatchVisualFiltersPanel({
  filters,
  ghostOpacity,
  onChangeFilters,
  onToggleGhostOpacity,
  onClose,
}: {
  filters: WatchVisualFilters;
  ghostOpacity: boolean;
  onChangeFilters: (next: WatchVisualFilters) => void;
  onToggleGhostOpacity: () => void;
  onClose: () => void;
}) {
  return (
    <div
      data-testid="watch-visual-filters-panel"
      className="rounded-xl border border-purple-400/35 bg-slate-950/94 p-2.5 space-y-2.5"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-purple-300">
          <Palette className="h-3.5 w-3.5" />
          <span>فلاتر الصورة الشخصية والشفافية (لديك فقط)</span>
        </span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          data-testid="watch-filter-default"
          onClick={() => onChangeFilters({ brightness: 100, contrast: 100, preset: 'default' })}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-bold ${
            filters.preset === 'default' && filters.brightness === 100 && filters.contrast === 100
              ? 'bg-purple-500 text-white'
              : 'bg-white/10 text-slate-200 hover:bg-white/20'
          }`}
        >
          <Sun className="h-3 w-3" />
          <span>افتراضي</span>
        </button>
        <button
          type="button"
          data-testid="watch-filter-night"
          onClick={() => onChangeFilters({ brightness: 108, contrast: 96, preset: 'night' })}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-bold ${
            filters.preset === 'night'
              ? 'bg-amber-500 text-slate-950'
              : 'bg-white/10 text-slate-200 hover:bg-white/20'
          }`}
        >
          <Moon className="h-3 w-3" />
          <span>ليلي مريح للعين</span>
        </button>
        <button
          type="button"
          data-testid="watch-filter-vivid"
          onClick={() => onChangeFilters({ brightness: 118, contrast: 112, preset: 'vivid' })}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-bold ${
            filters.preset === 'vivid'
              ? 'bg-emerald-500 text-slate-950'
              : 'bg-white/10 text-slate-200 hover:bg-white/20'
          }`}
        >
          <Sparkles className="h-3 w-3" />
          <span>سينما زاهية (للأفلام المظلمة)</span>
        </button>
        <button
          type="button"
          data-testid="watch-ghost-opacity-btn"
          onClick={onToggleGhostOpacity}
          className={`rounded-lg px-2.5 py-1 text-[10px] font-bold ${
            ghostOpacity
              ? 'bg-sky-500 text-slate-950'
              : 'bg-white/10 text-slate-200 hover:bg-white/20'
          }`}
        >
          {ghostOpacity ? 'شفافية: مفعّلة ✓' : 'شفافية النافذة'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5 text-[10px]">
        <label className="space-y-1">
          <span className="text-slate-300 font-bold">السطوع ({filters.brightness}%)</span>
          <input
            type="range"
            data-testid="watch-brightness-slider"
            min={60}
            max={150}
            value={filters.brightness}
            onChange={(e) =>
              onChangeFilters({ ...filters, brightness: Number(e.target.value) })
            }
            className="w-full accent-purple-400"
          />
        </label>
        <label className="space-y-1">
          <span className="text-slate-300 font-bold">التباين ({filters.contrast}%)</span>
          <input
            type="range"
            min={80}
            max={140}
            value={filters.contrast}
            onChange={(e) =>
              onChangeFilters({ ...filters, contrast: Number(e.target.value) })
            }
            className="w-full accent-purple-400"
          />
        </label>
      </div>
    </div>
  );
}

/**
 * Live Sports Match Scoreboard Editor (Host & Co-Host)
 */
export function WatchScoreboardEditorPanel({
  scoreboard,
  onUpdate,
  onClose,
}: {
  scoreboard: WatchScoreboardState;
  onUpdate: (next: WatchScoreboardState) => void;
  onClose: () => void;
}) {
  return (
    <div
      data-testid="watch-scoreboard-editor"
      className="rounded-xl border border-amber-400/35 bg-slate-950/94 p-2.5 space-y-2"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-300">
          <Trophy className="h-3.5 w-3.5" />
          <span>شريط نتيجة المباراة المباشر</span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="watch-scoreboard-toggle-live"
            onClick={() => onUpdate({ ...scoreboard, active: !scoreboard.active })}
            className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
              scoreboard.active
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-white/15 text-slate-200'
            }`}
          >
            {scoreboard.active ? 'ظاهر للجميع ✓' : 'إظهار الشريط'}
          </button>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1 rounded-lg bg-slate-900/90 p-2">
          <input
            type="text"
            maxLength={24}
            value={scoreboard.homeName}
            onChange={(e) => onUpdate({ ...scoreboard, homeName: e.target.value })}
            placeholder="الفريق 1"
            className="w-full rounded border border-white/15 bg-slate-950 px-2 py-1 text-[11px] font-bold text-white"
          />
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  ...scoreboard,
                  homeScore: Math.max(0, scoreboard.homeScore - 1),
                })
              }
              className="rounded bg-white/10 px-2 py-0.5 text-xs font-bold hover:bg-white/20"
            >
              -
            </button>
            <span className="font-mono text-sm font-black text-amber-300">
              {scoreboard.homeScore}
            </span>
            <button
              type="button"
              data-testid="watch-score-home-plus"
              onClick={() =>
                onUpdate({
                  ...scoreboard,
                  active: true,
                  homeScore: scoreboard.homeScore + 1,
                })
              }
              className="rounded bg-emerald-500 px-2 py-0.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
            >
              +1
            </button>
          </div>
        </div>

        <div className="space-y-1 rounded-lg bg-slate-900/90 p-2">
          <input
            type="text"
            maxLength={24}
            value={scoreboard.awayName}
            onChange={(e) => onUpdate({ ...scoreboard, awayName: e.target.value })}
            placeholder="الفريق 2"
            className="w-full rounded border border-white/15 bg-slate-950 px-2 py-1 text-[11px] font-bold text-white"
          />
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  ...scoreboard,
                  awayScore: Math.max(0, scoreboard.awayScore - 1),
                })
              }
              className="rounded bg-white/10 px-2 py-0.5 text-xs font-bold hover:bg-white/20"
            >
              -
            </button>
            <span className="font-mono text-sm font-black text-amber-300">
              {scoreboard.awayScore}
            </span>
            <button
              type="button"
              data-testid="watch-score-away-plus"
              onClick={() =>
                onUpdate({
                  ...scoreboard,
                  active: true,
                  awayScore: scoreboard.awayScore + 1,
                })
              }
              className="rounded bg-emerald-500 px-2 py-0.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
            >
              +1
            </button>
          </div>
        </div>
      </div>

      <input
        type="text"
        maxLength={32}
        value={scoreboard.periodLabel}
        onChange={(e) => onUpdate({ ...scoreboard, periodLabel: e.target.value })}
        placeholder="الشوط / الدقيقة (مثلاً: الشوط الأول 42')"
        className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1 text-[11px] text-white outline-none focus:border-amber-400"
      />
    </div>
  );
}

/**
 * Scene & Goal Bookmarks Panel (Save moment & Jump back with 1 click!)
 */
export function WatchBookmarksPanel({
  bookmarks,
  canControl,
  onAddBookmark,
  onJumpBookmark,
  onRemoveBookmark,
  onClose,
}: {
  bookmarks: WatchBookmark[];
  canControl: boolean;
  onAddBookmark: (label: string) => void;
  onJumpBookmark: (timeSec: number) => void;
  onRemoveBookmark?: (id: string) => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState('');
  return (
    <div
      data-testid="watch-bookmarks-panel"
      className="rounded-xl border border-emerald-400/35 bg-slate-950/94 p-2.5 space-y-2"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-emerald-300">
          <Bookmark className="h-3.5 w-3.5" />
          <span>علامات اللحظات والأهداف ({bookmarks.length})</span>
        </span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {canControl && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1">
            {['⚽ هدف عالمي!', '🔥 مشهد أسطوري', '😂 لقطة مضحكة'].map((quick) => (
              <button
                key={quick}
                type="button"
                data-testid="watch-quick-bookmark-btn"
                onClick={() => onAddBookmark(quick)}
                className="rounded-md bg-emerald-500/20 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/35"
              >
                + {quick}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="وصف اللحظة الحالية..."
              className="flex-1 min-w-0 rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-emerald-400"
            />
            <button
              type="button"
              onClick={() => {
                onAddBookmark(label || 'لحظة مميزة');
                setLabel('');
              }}
              className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-extrabold text-slate-950 hover:bg-emerald-400"
            >
              حفظ
            </button>
          </div>
        </div>
      )}

      <div className="max-h-28 overflow-y-auto space-y-1">
        {bookmarks.length === 0 ? (
          <p className="text-[11px] text-slate-400 text-center py-1.5">
            لم يتم حفظ لحظات بعد.
          </p>
        ) : (
          bookmarks.map((bm) => (
            <div
              key={bm.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2 py-1 text-[11px]"
            >
              <button
                type="button"
                disabled={!canControl}
                onClick={() => onJumpBookmark(bm.timeSec)}
                className="flex flex-1 items-center gap-2 text-right hover:text-amber-300 disabled:cursor-default"
              >
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  {formatShortTime(bm.timeSec)}
                </span>
                <span className="truncate font-bold text-slate-100">{bm.label}</span>
              </button>
              {canControl && onRemoveBookmark && (
                <button
                  type="button"
                  onClick={() => onRemoveBookmark(bm.id)}
                  className="text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Up-Next Watch Queue + Now Playing Summary Ticker Panel
 */
export function WatchQueueAndTickerPanel({
  info,
  canControl,
  onSaveSummary,
  onAddQueueItem,
  onRemoveQueueItem,
  onPlayQueueItem,
  onClose,
}: {
  info: WatchNowNextInfo;
  canControl: boolean;
  onSaveSummary: (summary: string) => void;
  onAddQueueItem: (title: string, url: string) => void;
  onRemoveQueueItem: (id: string) => void;
  onPlayQueueItem: (item: { id: string; title: string; url: string }) => void;
  onClose: () => void;
}) {
  const [summaryDraft, setSummaryDraft] = useState(info.summary || '');
  const [nextTitle, setNextTitle] = useState('');
  const [nextUrl, setNextUrl] = useState('');

  return (
    <div
      data-testid="watch-queue-panel"
      className="rounded-xl border border-amber-400/35 bg-slate-950/94 p-2.5 space-y-2.5"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-300">
          <ListVideo className="h-3.5 w-3.5" />
          <span>قائمة الانتظار (التالي) ونبذة العرض للمتأخرين</span>
        </span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {canControl && (
        <div className="flex gap-1.5">
          <input
            type="text"
            maxLength={180}
            data-testid="watch-summary-input"
            value={summaryDraft}
            onChange={(e) => setSummaryDraft(e.target.value)}
            placeholder="نبذة سريعة لمن يدخل منتصف الفلم أو المباراة..."
            className="flex-1 min-w-0 rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-amber-400"
          />
          <button
            type="button"
            data-testid="watch-summary-save-btn"
            onClick={() => onSaveSummary(summaryDraft.trim())}
            className="rounded-lg bg-amber-500 px-2.5 py-1 text-[10px] font-extrabold text-slate-950 hover:bg-amber-400"
          >
            تثبيت
          </button>
        </div>
      )}

      {canControl && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          <input
            type="text"
            data-testid="watch-queue-title-input"
            value={nextTitle}
            onChange={(e) => setNextTitle(e.target.value)}
            placeholder="عنوان الفلم/الحلقة التالية"
            className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-amber-400"
          />
          <div className="flex gap-1">
            <input
              type="url"
              dir="ltr"
              data-testid="watch-queue-url-input"
              value={nextUrl}
              onChange={(e) => setNextUrl(e.target.value)}
              placeholder="رابط يوتيوب أو سينمانا أو MP4..."
              className="flex-1 min-w-0 rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-amber-400"
            />
            <button
              type="button"
              data-testid="watch-queue-add-btn"
              disabled={!nextUrl.trim()}
              onClick={() => {
                onAddQueueItem(nextTitle.trim() || 'العرض التالي', nextUrl.trim());
                setNextTitle('');
                setNextUrl('');
              }}
              className="inline-flex items-center gap-0.5 rounded-lg bg-emerald-500 px-2 py-1 text-[10px] font-extrabold text-slate-950 disabled:opacity-40"
            >
              <Plus className="h-3 w-3" />
              <span>إضافة</span>
            </button>
          </div>
        </div>
      )}

      <div className="max-h-28 overflow-y-auto space-y-1">
        {info.queue.length === 0 ? (
          <p className="text-[11px] text-slate-400 text-center py-1">
            قائمة الانتظار فارغة حالياً.
          </p>
        ) : (
          info.queue.map((item, idx) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2 py-1 text-[11px]"
            >
              <span className="truncate font-bold text-slate-100">
                {idx + 1}. {item.title}
              </span>
              {canControl && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    data-testid={`watch-queue-play-${idx}`}
                    onClick={() => onPlayQueueItem(item)}
                    className="inline-flex items-center gap-0.5 rounded bg-amber-500 px-2 py-0.5 text-[10px] font-extrabold text-slate-950 hover:bg-amber-400"
                  >
                    <Play className="h-2.5 w-2.5" />
                    <span>تشغيل</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveQueueItem(item.id)}
                    className="text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Show Tools Panel (Intermission Curtain + Premiere Countdown)
 */
export function WatchShowToolsPanel({
  intermission,
  canStartCountdown = true,
  onTriggerIntermission,
  onStartCountdown,
  onClose,
}: {
  intermission: WatchIntermissionState;
  canStartCountdown?: boolean;
  onTriggerIntermission: (minutes: number, msg: string) => void;
  onStartCountdown: (seconds: number) => void;
  onClose: () => void;
}) {
  const [msg, setMsg] = useState('☕ استراحة مؤقتة — نعود بعد قليل');

  return (
    <div
      data-testid="watch-show-tools-panel"
      className="rounded-xl border border-indigo-400/35 bg-slate-950/94 p-2.5 space-y-2.5"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-indigo-300">
          <Coffee className="h-3.5 w-3.5" />
          <span>ستارة الاستراحة وعدّاد بدء السهرة</span>
        </span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="space-y-1.5">
        <p className="text-[10px] font-bold text-amber-300">
          ☕ ستارة الاستراحة المؤقتة (تعمل مع كل الأوضاع حتى التقاط التبويب):
        </p>
        <input
          type="text"
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          className="w-full rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-amber-400"
        />
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 5].map((min) => (
            <button
              key={min}
              type="button"
              data-testid={`watch-intermission-${min}m`}
              onClick={() => onTriggerIntermission(min, msg)}
              className="rounded-lg bg-amber-500/20 border border-amber-400/35 px-2.5 py-1 text-[10px] font-extrabold text-amber-200 hover:bg-amber-500/35"
            >
              استراحة {min} د
            </button>
          ))}
          {intermission.active && (
            <button
              type="button"
              onClick={() => onTriggerIntermission(0, '')}
              className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[10px] font-extrabold text-slate-950"
            >
              إنهاء الاستراحة
            </button>
          )}
        </div>
      </div>

      {canStartCountdown && (
        <div className="border-t border-white/10 pt-2 space-y-1.5">
          <p className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-300">
            <Timer className="h-3 w-3" />
            <span>عدّاد بدء السهرة التنازلي (مع إعلان للغرفة):</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {[15, 30, 60].map((sec) => (
              <button
                key={sec}
                type="button"
                data-testid={`watch-countdown-${sec}s`}
                onClick={() => onStartCountdown(sec)}
                className="rounded-lg bg-sky-500/20 border border-sky-400/35 px-2.5 py-1 text-[10px] font-extrabold text-sky-200 hover:bg-sky-500/35"
              >
                عدّاد {sec} ثانية
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 1-Click Friend Invite Panel (Sends PM invite + access code if private!)
 */
export function WatchInviteFriendPanel({
  candidates,
  busy,
  onInvite,
  onClose,
}: {
  candidates: ChatMemberDTO[];
  busy: boolean;
  onInvite: (memberId: number) => void;
  onClose: () => void;
}) {
  return (
    <div
      data-testid="watch-invite-panel"
      className="rounded-xl border border-emerald-400/35 bg-slate-950/94 p-2.5 space-y-2"
    >
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-emerald-300">
          <UserPlus className="h-3.5 w-3.5" />
          <span>دعوة صديق للبث المباشر بضغطة واحدة:</span>
        </span>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {candidates.length === 0 ? (
        <p className="text-[11px] text-slate-400">لا يوجد أعضاء آخرون متصلون حالياً.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
          {candidates.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={busy}
              data-testid={`watch-invite-member-${m.id}`}
              onClick={() => onInvite(m.id)}
              className="rounded-lg bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-1 text-[11px] font-bold text-emerald-100 hover:bg-emerald-500/30"
            >
              📩 {m.decoratedNick || m.nickname}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
