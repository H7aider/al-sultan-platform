'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';

/**
 * Zero-Reload Synchronized YouTube Player using YouTube IFrame postMessage API.
 *
 * CRITICAL FIX:
 * Previously, `youtubeSrc` recalculated `start=${estimatePlaybackSec(activeSession)}` on every
 * 1-second `/sync` poll, causing the YouTube iframe to reload every single second!
 * Now:
 * 1. The iframe `src` is locked per `(sessionId, mediaUrl, syncEpoch)` — ZERO reloads during playback!
 * 2. Play / Pause / Seek / Volume / Mute commands are sent cleanly via YouTube `postMessage` API!
 * 3. Viewers start muted (`mute=1&autoplay=1`) so browsers NEVER block playback, with a clear
 *    1-tap unmute pill ("اضغط لتشغيل صوت يوتيوب")!
 */
export function YouTubeSyncPlayer({
  sessionId,
  mediaUrl,
  mediaTitle,
  isHost,
  isPlaying,
  playbackSec,
  playbackUpdatedAt,
  muted,
  volume,
  syncEpoch,
  onUnmuteRequest,
}: {
  sessionId: number;
  mediaUrl: string;
  mediaTitle: string;
  isHost: boolean;
  isPlaying: boolean;
  playbackSec: number;
  playbackUpdatedAt: string;
  muted: boolean;
  volume: number;
  syncEpoch: number;
  onUnmuteRequest?: () => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastSyncMarkerRef = useRef<string>('');
  const [viewerNeedsUnmute, setViewerNeedsUnmute] = useState<boolean>(!isHost);

  const sendYtCommand = (func: string, args: unknown[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({
          event: 'command',
          func,
          args,
        }),
        '*'
      );
    } catch {
      // ignore cross-origin postMessage hiccups
    }
  };

  // Compute initial iframe URL ONCE per session/media/manual-resync (NEVER on 1s /sync ticks!)
  const lockedSrc = useMemo(() => {
    const baseSec = Math.max(0, Math.floor(Number(playbackSec || 0)));
    const sep = mediaUrl.includes('?') ? '&' : '?';
    const initialMute = !isHost || muted ? '1' : '0';
    const originParam =
      typeof window !== 'undefined' && window.location?.origin
        ? `&origin=${encodeURIComponent(window.location.origin)}`
        : '';
    return `${mediaUrl}${sep}enablejsapi=1&autoplay=${isPlaying ? '1' : '0'}&mute=${initialMute}&start=${baseSec}&rel=0&modestbranding=1&playsinline=1${originParam}&v=${syncEpoch}`;
    // Intentionally locked to sessionId + mediaUrl + syncEpoch so iframe NEVER reloads on /sync ticks!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, mediaUrl, syncEpoch]);

  // Apply play/pause/seek updates via YouTube postMessage ONLY when server playback state actually changed!
  useEffect(() => {
    const marker = `${isPlaying ? '1' : '0'}:${playbackSec}:${playbackUpdatedAt}`;
    if (!lastSyncMarkerRef.current) {
      lastSyncMarkerRef.current = marker;
      return;
    }
    if (marker === lastSyncMarkerRef.current) return;
    lastSyncMarkerRef.current = marker;

    const elapsed = isPlaying
      ? Math.max(0, Math.floor((Date.now() - new Date(playbackUpdatedAt).getTime()) / 1000))
      : 0;
    const targetSec = Math.max(0, Math.floor(playbackSec) + elapsed);
    sendYtCommand('seekTo', [targetSec, true]);
    if (isPlaying) {
      sendYtCommand('playVideo');
    } else {
      sendYtCommand('pauseVideo');
    }
  }, [isPlaying, playbackSec, playbackUpdatedAt]);

  // Apply mute & volume changes via YouTube postMessage without ever reloading!
  useEffect(() => {
    if (muted || viewerNeedsUnmute) {
      sendYtCommand('mute');
    } else {
      sendYtCommand('unMute');
      sendYtCommand('setVolume', [Math.round(Math.max(0, Math.min(1, volume)) * 100)]);
    }
  }, [muted, volume, viewerNeedsUnmute]);

  return (
    <div data-testid="youtube-sync-player" className="relative h-full w-full bg-black">
      <iframe
        ref={iframeRef}
        key={`${sessionId}-${mediaUrl}-${syncEpoch}`}
        src={lockedSrc}
        title={mediaTitle}
        className="h-full w-full"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
      />
      {viewerNeedsUnmute && (
        <button
          type="button"
          data-testid="youtube-unmute-btn"
          onClick={() => {
            setViewerNeedsUnmute(false);
            sendYtCommand('unMute');
            sendYtCommand('setVolume', [Math.round(Math.max(0.25, volume) * 100)]);
            sendYtCommand('playVideo');
            onUnmuteRequest?.();
          }}
          className="absolute bottom-14 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-xl animate-bounce"
        >
          <Volume2 className="h-4 w-4" />
          <span>اضغط لتشغيل صوت يوتيوب</span>
        </button>
      )}
    </div>
  );
}
