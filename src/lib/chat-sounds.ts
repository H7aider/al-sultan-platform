'use client';

/**
 * Lightweight synthesized Web Audio notification tones for mentions, private messages,
 * and name gifts — zero external MP3 dependencies, instant, crisp, and user-mutable.
 */

export type ChatSoundKind = 'mention' | 'pm' | 'gift';

let sharedAudioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function playChatNotificationSound(kind: ChatSoundKind): void {
  const ctx = getAudioCtx();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes: Array<{ freq: number; start: number; dur: number; gain: number }> =
      kind === 'mention'
        ? [
            { freq: 660, start: 0, dur: 0.11, gain: 0.08 },
            { freq: 880, start: 0.09, dur: 0.16, gain: 0.09 },
          ]
        : kind === 'pm'
          ? [
              { freq: 523.25, start: 0, dur: 0.09, gain: 0.07 },
              { freq: 783.99, start: 0.08, dur: 0.14, gain: 0.08 },
            ]
          : [
              { freq: 587.33, start: 0, dur: 0.1, gain: 0.08 },
              { freq: 739.99, start: 0.08, dur: 0.1, gain: 0.08 },
              { freq: 1174.66, start: 0.16, dur: 0.22, gain: 0.09 },
            ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // ignore audio unlock restrictions before first interaction
  }
}
