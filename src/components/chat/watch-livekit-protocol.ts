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
    if (parsed.type === 'sub') {
      return {
        type: 'sub',
        text: typeof parsed.text === 'string' ? parsed.text : null,
        hasSubtitles: Boolean(parsed.hasSubtitles),
      };
    }
    if (parsed.type === 'poll_start' && parsed.poll && typeof parsed.poll.id === 'string') {
      return {
        type: 'poll_start',
        poll: parsed.poll,
        votes: parsed.votes && typeof parsed.votes === 'object' ? parsed.votes : undefined,
      };
    }
    if (
      parsed.type === 'poll_vote' &&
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
    if (parsed.type === 'poll_close' && typeof parsed.pollId === 'string') {
      return {
        type: 'poll_close',
        pollId: parsed.pollId,
      };
    }
    if (
      parsed.type === 'remote_request' &&
      typeof parsed.memberId === 'number' &&
      typeof parsed.nick === 'string'
    ) {
      return {
        type: 'remote_request',
        memberId: parsed.memberId,
        nick: parsed.nick,
      };
    }
    return null;
  } catch {
    return null;
  }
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
