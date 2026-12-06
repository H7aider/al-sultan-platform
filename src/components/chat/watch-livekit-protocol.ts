'use client';

export const LIVEKIT_WATCH_TOPIC = 'alsultan-watch-v1';

export interface WatchLivePoll {
  id: string;
  question: string;
  options: string[];
  createdBy: string;
  expiresAtMs: number;
}

export interface WatchRemoteRequestEvent {
  memberId: number;
  nick: string;
  requestedAtMs: number;
}

export interface WatchIntermissionState {
  active: boolean;
  message: string;
  resumeAtMs: number | null;
}

export interface WatchCountdownState {
  active: boolean;
  title: string;
  endsAtMs: number;
}

export interface WatchScoreboardState {
  active: boolean;
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
  periodLabel: string;
}

export interface WatchBookmark {
  id: string;
  timeSec: number;
  label: string;
  createdBy: string;
}

export interface WatchQueueItem {
  id: string;
  title: string;
  url: string;
  addedBy: string;
}

export interface WatchNowNextInfo {
  nowTitle: string;
  summary: string;
  queue: WatchQueueItem[];
}

export interface WatchViewerPresence {
  identity: string;
  memberId: number | null;
  nick: string;
  isHost: boolean;
}

export interface WatchVisualFilters {
  brightness: number; // 60..150 (100 = default)
  contrast: number; // 80..140 (100 = default)
  preset: 'default' | 'night' | 'vivid';
}

export interface WatchPlaybackClock {
  currentTimeSec: number;
  durationSec: number; // 0 for live tab capture (shows elapsed broadcast time instead)
  startedAtMs: number;
  paused: boolean;
  isSeekable: boolean;
}

export type WatchRemoteControlAction =
  | { cmd: 'toggle_play' }
  | { cmd: 'play' }
  | { cmd: 'pause' }
  | { cmd: 'seek_by'; deltaSec: number }
  | { cmd: 'seek_to'; timeSec: number }
  | { cmd: 'intermission'; state: WatchIntermissionState }
  | { cmd: 'scoreboard'; state: WatchScoreboardState }
  | { cmd: 'add_bookmark'; label: string }
  | { cmd: 'jump_bookmark'; timeSec: number }
  | { cmd: 'launch_poll'; question: string; options: string[] };

export type WatchDataMessage =
  | {
      type: 'sub';
      text: string | null;
      hasSubtitles: boolean;
    }
  | {
      type: 'poll_start';
      poll: WatchLivePoll;
      votes?: Record<string, number>;
    }
  | {
      type: 'poll_vote';
      pollId: string;
      optionIndex: number;
      voterId: string;
      voterNick: string;
    }
  | {
      type: 'poll_close';
      pollId: string;
    }
  | {
      type: 'remote_request';
      memberId: number;
      nick: string;
    }
  | {
      type: 'remote_cmd';
      senderMemberId: number;
      senderNick: string;
      action: WatchRemoteControlAction;
    }
  | {
      type: 'intermission';
      state: WatchIntermissionState;
    }
  | {
      type: 'countdown';
      state: WatchCountdownState;
    }
  | {
      type: 'scoreboard';
      state: WatchScoreboardState;
    }
  | {
      type: 'bookmarks';
      items: WatchBookmark[];
    }
  | {
      type: 'now_next';
      info: WatchNowNextInfo;
    }
  | {
      type: 'commentary_state';
      active: boolean;
      speaking: boolean;
    }
  | {
      type: 'clock';
      clock: WatchPlaybackClock;
    };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeWatchDataMessage(msg: WatchDataMessage): Uint8Array<ArrayBuffer> {
  const bytes = encoder.encode(JSON.stringify(msg));
  const out = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  out.set(bytes);
  return out;
}

export function decodeWatchDataMessage(payload: Uint8Array): WatchDataMessage | null {
  try {
    const raw = decoder.decode(payload);
    const parsed = JSON.parse(raw) as Partial<WatchDataMessage>;
    if (!parsed || typeof parsed.type !== 'string') return null;

    switch (parsed.type) {
      case 'sub':
        return {
          type: 'sub',
          text: typeof parsed.text === 'string' ? parsed.text : null,
          hasSubtitles: Boolean(parsed.hasSubtitles),
        };
      case 'poll_start':
        if (parsed.poll && typeof parsed.poll.id === 'string') {
          return {
            type: 'poll_start',
            poll: parsed.poll,
            votes: parsed.votes && typeof parsed.votes === 'object' ? parsed.votes : undefined,
          };
        }
        return null;
      case 'poll_vote':
        if (
          typeof parsed.pollId === 'string' &&
          typeof parsed.optionIndex === 'number' &&
          typeof parsed.voterId === 'string'
        ) {
          return {
            type: 'poll_vote',
            pollId: parsed.pollId,
            optionIndex: parsed.optionIndex,
            voterId: parsed.voterId,
            voterNick: typeof parsed.voterNick === 'string' ? parsed.voterNick : 'عضو',
          };
        }
        return null;
      case 'poll_close':
        return typeof parsed.pollId === 'string'
          ? { type: 'poll_close', pollId: parsed.pollId }
          : null;
      case 'remote_request':
        return typeof parsed.memberId === 'number' && typeof parsed.nick === 'string'
          ? { type: 'remote_request', memberId: parsed.memberId, nick: parsed.nick }
          : null;
      case 'remote_cmd':
        if (
          typeof parsed.senderMemberId === 'number' &&
          parsed.action &&
          typeof parsed.action.cmd === 'string'
        ) {
          return {
            type: 'remote_cmd',
            senderMemberId: parsed.senderMemberId,
            senderNick: typeof parsed.senderNick === 'string' ? parsed.senderNick : 'شريك',
            action: parsed.action,
          };
        }
        return null;
      case 'intermission':
        return parsed.state && typeof parsed.state.active === 'boolean'
          ? { type: 'intermission', state: parsed.state }
          : null;
      case 'countdown':
        return parsed.state && typeof parsed.state.active === 'boolean'
          ? { type: 'countdown', state: parsed.state }
          : null;
      case 'scoreboard':
        return parsed.state && typeof parsed.state.active === 'boolean'
          ? { type: 'scoreboard', state: parsed.state }
          : null;
      case 'bookmarks':
        return Array.isArray(parsed.items)
          ? { type: 'bookmarks', items: parsed.items }
          : null;
      case 'now_next':
        return parsed.info && typeof parsed.info.nowTitle === 'string'
          ? { type: 'now_next', info: parsed.info }
          : null;
      case 'commentary_state':
        return {
          type: 'commentary_state',
          active: Boolean(parsed.active),
          speaking: Boolean(parsed.speaking),
        };
      case 'clock':
        if (parsed.clock && typeof parsed.clock.currentTimeSec === 'number') {
          return {
            type: 'clock',
            clock: {
              currentTimeSec: Math.max(0, parsed.clock.currentTimeSec),
              durationSec: Math.max(0, Number(parsed.clock.durationSec || 0)),
              startedAtMs: Number(parsed.clock.startedAtMs || 0),
              paused: Boolean(parsed.clock.paused),
              isSeekable: Boolean(parsed.clock.isSeekable),
            },
          };
        }
        return null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function parseMemberIdFromLiveKitIdentity(identity: string): number | null {
  const m = /^m-(\d+)-/.exec(identity);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function buildCssVideoFilter(filters: WatchVisualFilters): string {
  const b = Math.max(60, Math.min(150, filters.brightness)) / 100;
  const c = Math.max(80, Math.min(140, filters.contrast)) / 100;
  if (filters.preset === 'night') {
    return `brightness(${(b * 0.94).toFixed(2)}) contrast(${c.toFixed(2)}) sepia(0.18) saturate(0.92)`;
  }
  if (filters.preset === 'vivid') {
    return `brightness(${(b * 1.05).toFixed(2)}) contrast(${(c * 1.08).toFixed(2)}) saturate(1.24)`;
  }
  if (filters.brightness === 100 && filters.contrast === 100) return 'none';
  return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)})`;
}

export const QUICK_WATCH_POLL_PRESETS: Array<{
  label: string;
  question: string;
  options: string[];
}> = [
  {
    label: 'نكمل أم نغير؟',
    question: '🎬 ما رأيكم — نكمل الفلم أم نغيّره؟',
    options: ['نكمل الفلم 🔥', 'نغيّر الفلم 🔄'],
  },
  {
    label: 'تقييم المشاهدة',
    question: '⭐ كيف تقيّمون البث والمحتوى حتى الآن؟',
    options: ['أسطوري 🔥', 'جميل 👍', 'نريد حماس أكثر ⚡'],
  },
  {
    label: 'مباراة / توقع',
    question: '⚽ من تتوقعون يفوز؟',
    options: ['الفريق الأول 🏆', 'تعادل 🤝', 'الفريق الثاني ⚽'],
  },
];
