'use client';

/**
 * Background Audio & Lock-Screen Persistence Helper:
 * 1. Registers Media Session API metadata (`navigator.mediaSession`) so Android Chrome
 *    and iOS Safari recognize the chat as an active audio/radio session and keep audio
 *    and network alive even when the phone screen locks or the user switches apps.
 * 2. Maintains a subtle inaudible looping Web Audio / silent WAV keep-alive track while
 *    listening to active mics/broadcasts so iOS/Android doesn't suspend the audio pipeline.
 * 3. Manages optional Screen Wake Lock (`navigator.wakeLock`) to prevent screen sleep.
 */

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
}

let silentAudioEl: HTMLAudioElement | null = null;
let wakeLockSentinel: WakeLockSentinelLike | null = null;

// Tiny 0.5-second valid silent PCM WAV (base64) for mobile lock-screen audio session keep-alive
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export function activateBackgroundAudioSession(meta: {
  title: string;
  roomName: string;
  artworkUrl?: string | null;
}): void {
  if (typeof window === 'undefined') return;

  try {
    if ('mediaSession' in navigator && navigator.mediaSession) {
      const artwork: MediaImage[] = meta.artworkUrl
        ? [{ src: meta.artworkUrl, sizes: '192x192', type: 'image/png' }]
        : [];
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: meta.roomName || 'البث الصوتي المباشر',
          artist: meta.title || 'منصة السلطان',
          album: 'دردشة صوتية حية',
          artwork,
        });
      }
      navigator.mediaSession.playbackState = 'playing';
      try {
        navigator.mediaSession.setActionHandler('play', () => {
          void silentAudioEl?.play().catch(() => {});
          if (navigator.mediaSession) navigator.mediaSession.playbackState = 'playing';
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          // Keep session resumable from lock screen
          if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused';
        });
      } catch {
        // Some browsers restrict specific action handlers
      }
    }
  } catch {
    // ignore mediaSession errors
  }

  try {
    if (!silentAudioEl) {
      silentAudioEl = new Audio(SILENT_WAV_DATA_URI);
      silentAudioEl.loop = true;
      silentAudioEl.volume = 0.001;
      silentAudioEl.setAttribute('playsinline', 'true');
    }
    if (silentAudioEl.paused) {
      void silentAudioEl.play().catch(() => {});
    }
  } catch {
    // autoplay may require a user gesture; will succeed automatically after first tap
  }
}

export function deactivateBackgroundAudioSession(): void {
  if (typeof window === 'undefined') return;
  try {
    if (silentAudioEl) {
      silentAudioEl.pause();
    }
    if ('mediaSession' in navigator && navigator.mediaSession) {
      navigator.mediaSession.playbackState = 'none';
    }
  } catch {
    // ignore
  }
}

export async function requestScreenWakeLock(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  try {
    const wl = (navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    }).wakeLock;
    if (!wl) return false;
    if (wakeLockSentinel && !wakeLockSentinel.released) return true;
    wakeLockSentinel = await wl.request('screen');
    return true;
  } catch {
    return false;
  }
}

export async function releaseScreenWakeLock(): Promise<void> {
  try {
    if (wakeLockSentinel && !wakeLockSentinel.released) {
      await wakeLockSentinel.release();
    }
  } catch {
    // ignore
  } finally {
    wakeLockSentinel = null;
  }
}
