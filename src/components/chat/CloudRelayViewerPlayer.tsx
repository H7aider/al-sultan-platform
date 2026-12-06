'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Play, Radio, Volume2 } from 'lucide-react';
import { buildTenantFetchHeaders } from './fingerprint';
import type { WatchSessionDTO } from './types';

interface ChunkManifestResponse {
  sessionId: number;
  isActive: boolean;
  isPlaying: boolean;
  relayMimeType: string;
  relayDelaySec: number;
  relayQuality: string;
  relayLatestSeq: number;
  chunks: Array<{
    seq: number;
    durationMs: number;
    sizeBytes: number;
    createdAt: string;
  }>;
}

/**
 * Pure Video+Audio Buffered Cloud Relay Viewer Player.
 * Fetches temporary 4-second binary chunks ONLY from Al-Sultan Platform's server
 * (/api/t/[slug]/watch-party/chunks), so viewers on ANY ISP or in ANY country
 * see ONLY the clean movie stream with zero browser/website chrome!
 */
export function CloudRelayViewerPlayer({
  slug,
  session,
  muted,
  onUnmuteRequest,
}: {
  slug: string;
  session: WatchSessionDTO;
  muted: boolean;
  onUnmuteRequest?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [phase, setPhase] = useState<'buffering' | 'playing' | 'ended' | 'error'>('buffering');
  const [bufferedSec, setBufferedSec] = useState(0);
  const [targetDelaySec, setTargetDelaySec] = useState(
    Math.max(8, Number(session.relayDelaySec ?? 20))
  );
  const [availableCount, setAvailableCount] = useState(0);
  const [forceStartEarly, setForceStartEarly] = useState(false);
  const [autoplayNeedsTap, setAutoplayNeedsTap] = useState(false);
  const [statusDetail, setStatusDetail] = useState('جاري تجهيز السيرفر المؤقت للبث...');

  // Internal streaming refs (never read during render!)
  const mediaSourceRef = useRef<MediaSource | null>(null);
  const mediaSourceUrlRef = useRef<string | null>(null);
  const sourceBufferRef = useRef<SourceBuffer | null>(null);
  const nextSeqRef = useRef<number | null>(null);
  const appendedSeqsRef = useRef<Set<number>>(new Set());
  const fetchingRef = useRef<boolean>(false);
  const mseFailedRef = useRef<boolean>(false);
  const fallbackQueueRef = useRef<Array<{ seq: number; url: string }>>([]);
  const fallbackPlayingRef = useRef<boolean>(false);
  const activeMimeRef = useRef<string>(
    session.relayMimeType || 'video/webm;codecs=vp8,opus'
  );

  // Sync mute state cleanly without touching MSE pipeline
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  const teardownMediaSource = useCallback(() => {
    const ms = mediaSourceRef.current;
    if (ms) {
      try {
        if (ms.readyState === 'open') {
          ms.endOfStream();
        }
      } catch {
        // ignore
      }
      mediaSourceRef.current = null;
    }
    sourceBufferRef.current = null;
    if (mediaSourceUrlRef.current) {
      URL.revokeObjectURL(mediaSourceUrlRef.current);
      mediaSourceUrlRef.current = null;
    }
    for (const item of fallbackQueueRef.current) {
      URL.revokeObjectURL(item.url);
    }
    fallbackQueueRef.current = [];
    fallbackPlayingRef.current = false;
  }, []);

  const tryStartPlayback = useCallback(async () => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = muted;
    try {
      await vid.play();
      setAutoplayNeedsTap(false);
    } catch {
      // Mobile/Desktop autoplay with audio blocked -> start muted cleanly + show 1-tap audio button
      vid.muted = true;
      try {
        await vid.play();
        setAutoplayNeedsTap(true);
      } catch {
        setAutoplayNeedsTap(true);
      }
    }
  }, [muted]);

  const ensureMseReady = useCallback(
    async (mimeType: string): Promise<SourceBuffer | null> => {
      if (mseFailedRef.current) return null;
      if (sourceBufferRef.current && mediaSourceRef.current?.readyState === 'open') {
        return sourceBufferRef.current;
      }
      if (
        typeof window === 'undefined' ||
        typeof MediaSource === 'undefined' ||
        !MediaSource.isTypeSupported(mimeType)
      ) {
        mseFailedRef.current = true;
        return null;
      }
      const vid = videoRef.current;
      if (!vid) return null;

      teardownMediaSource();
      const ms = new MediaSource();
      mediaSourceRef.current = ms;
      const objUrl = URL.createObjectURL(ms);
      mediaSourceUrlRef.current = objUrl;
      vid.src = objUrl;

      return new Promise<SourceBuffer | null>((resolve) => {
        const onOpen = () => {
          ms.removeEventListener('sourceopen', onOpen);
          try {
            const sb = ms.addSourceBuffer(mimeType);
            sb.mode = 'sequence';
            sourceBufferRef.current = sb;
            resolve(sb);
          } catch {
            mseFailedRef.current = true;
            resolve(null);
          }
        };
        ms.addEventListener('sourceopen', onOpen);
      });
    },
    [teardownMediaSource]
  );

  const appendBufferSafe = useCallback(
    async (sb: SourceBuffer, data: ArrayBuffer): Promise<boolean> => {
      const waitIdle = () =>
        new Promise<void>((res) => {
          if (!sb.updating) {
            res();
            return;
          }
          const done = () => {
            sb.removeEventListener('updateend', done);
            res();
          };
          sb.addEventListener('updateend', done);
        });

      await waitIdle();

      // Evict old buffer (> 28s behind current playback) so long movies never hit QuotaExceededError
      const vid = videoRef.current;
      if (vid && sb.buffered.length > 0) {
        const start = sb.buffered.start(0);
        const safeCut = vid.currentTime - 28;
        if (safeCut > start + 8) {
          try {
            sb.remove(start, safeCut);
            await waitIdle();
          } catch {
            // ignore minor remove race
          }
        }
      }

      return new Promise<boolean>((resolve) => {
        const onEnd = () => {
          sb.removeEventListener('updateend', onEnd);
          sb.removeEventListener('error', onErr);
          resolve(true);
        };
        const onErr = () => {
          sb.removeEventListener('updateend', onEnd);
          sb.removeEventListener('error', onErr);
          resolve(false);
        };
        sb.addEventListener('updateend', onEnd);
        sb.addEventListener('error', onErr);
        try {
          sb.appendBuffer(data);
        } catch {
          sb.removeEventListener('updateend', onEnd);
          sb.removeEventListener('error', onErr);
          resolve(false);
        }
      });
    },
    []
  );

  const playNextFallbackSegment = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const next = fallbackQueueRef.current.shift();
    if (!next) {
      fallbackPlayingRef.current = false;
      return;
    }
    fallbackPlayingRef.current = true;
    const prevSrc = vid.dataset.blobUrl;
    vid.src = next.url;
    vid.dataset.blobUrl = next.url;
    if (prevSrc && prevSrc !== next.url) {
      URL.revokeObjectURL(prevSrc);
    }
    void tryStartPlayback();
  }, [tryStartPlayback]);

  // Reset pipeline whenever session ID changes
  useEffect(() => {
    nextSeqRef.current = null;
    appendedSeqsRef.current.clear();
    mseFailedRef.current = false;
    activeMimeRef.current = session.relayMimeType || 'video/webm;codecs=vp8,opus';
    return () => {
      teardownMediaSource();
    };
  }, [session.id, session.relayMimeType, teardownMediaSource]);

  // Main polling & buffered chunk ingestion loop
  useEffect(() => {
    let alive = true;

    const tick = async () => {
      if (!alive || fetchingRef.current) return;
      fetchingRef.current = true;
      try {
        const res = await fetch(
          `/api/t/${encodeURIComponent(slug)}/watch-party/chunks?sessionId=${session.id}`,
          {
            headers: buildTenantFetchHeaders(),
            cache: 'no-store',
          }
        );
        if (!alive) return;
        if (!res.ok) {
          if (res.status === 404) setPhase('ended');
          return;
        }
        const manifest = (await res.json()) as ChunkManifestResponse;
        if (!alive) return;

        if (!manifest.isActive) {
          setPhase('ended');
          return;
        }

        const delaySec = Math.max(8, Number(manifest.relayDelaySec || 20));
        setTargetDelaySec(delaySec);
        activeMimeRef.current = manifest.relayMimeType || activeMimeRef.current;

        const chunks = manifest.chunks ?? [];
        setAvailableCount(chunks.length);
        if (chunks.length === 0) {
          setBufferedSec(0);
          setStatusDetail('بانتظار استلام أول مقاطع الفلم من المضيف...');
          return;
        }

        const totalSec = Math.round(
          chunks.reduce((sum, c) => sum + (c.durationMs || 4000), 0) / 1000
        );
        setBufferedSec(totalSec);

        // Wait until the temporary cloud relay buffer reaches the configured delay (e.g. ~16-20s)
        // before starting playback so viewers worldwide experience ZERO buffering stalls!
        const minChunksToStart = forceStartEarly
          ? 2
          : Math.max(2, Math.min(5, Math.floor(delaySec / 4)));

        if (nextSeqRef.current === null) {
          if (chunks.length < minChunksToStart) {
            setPhase('buffering');
            setStatusDetail(
              `جاري نقل وتجهيز الفلم في السيرفر المؤقت (${Math.min(totalSec, delaySec)} / ${delaySec} ثانية)...`
            );
            return;
          }
          // Start slightly behind the live edge (by `minChunksToStart` chunks = smooth buffer!)
          const startIdx = Math.max(0, chunks.length - minChunksToStart);
          nextSeqRef.current = chunks[startIdx].seq;
        }

        // If our cursor fell behind pruned window, jump smoothly to the safe buffered edge
        const oldestAvailableSeq = chunks[0].seq;
        if (nextSeqRef.current < oldestAvailableSeq) {
          const catchupIdx = Math.max(0, chunks.length - minChunksToStart);
          nextSeqRef.current = chunks[catchupIdx].seq;
        }

        // Fetch up to 3 consecutive chunks per tick to keep buffer full smoothly
        const toFetch = chunks
          .filter(
            (c) =>
              c.seq >= (nextSeqRef.current ?? 0) &&
              !appendedSeqsRef.current.has(c.seq)
          )
          .slice(0, 3);

        for (const item of toFetch) {
          if (!alive) break;
          const segRes = await fetch(
            `/api/t/${encodeURIComponent(slug)}/watch-party/chunks?sessionId=${session.id}&seq=${item.seq}`,
            {
              headers: buildTenantFetchHeaders(),
              cache: 'force-cache',
            }
          );
          if (!segRes.ok) {
            if (segRes.status === 404) {
              // Chunk pruned while we fetched -> skip to next available
              nextSeqRef.current = item.seq + 1;
            }
            break;
          }
          const buf = await segRes.arrayBuffer();
          if (!alive) break;

          const sb = await ensureMseReady(activeMimeRef.current);
          if (sb) {
            const ok = await appendBufferSafe(sb, buf);
            if (!ok) {
              // Recover cleanly by resetting MSE on next tick
              teardownMediaSource();
              break;
            }
            appendedSeqsRef.current.add(item.seq);
            nextSeqRef.current = item.seq + 1;
            setPhase('playing');
            const vid = videoRef.current;
            if (vid && vid.paused && vid.buffered.length > 0) {
              void tryStartPlayback();
            }
          } else {
            // Non-MSE fallback (double-buffered blob playback)
            const blobUrl = URL.createObjectURL(
              new Blob([buf], { type: activeMimeRef.current })
            );
            fallbackQueueRef.current.push({ seq: item.seq, url: blobUrl });
            appendedSeqsRef.current.add(item.seq);
            nextSeqRef.current = item.seq + 1;
            setPhase('playing');
            if (!fallbackPlayingRef.current) {
              playNextFallbackSegment();
            }
          }
        }
      } catch {
        // transient network hiccup — next 2s tick recovers automatically
      } finally {
        fetchingRef.current = false;
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 1800);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [
    appendBufferSafe,
    ensureMseReady,
    forceStartEarly,
    playNextFallbackSegment,
    session.id,
    slug,
    teardownMediaSource,
    tryStartPlayback,
  ]);

  const progressPct = Math.min(
    100,
    Math.round((bufferedSec / Math.max(4, targetDelaySec)) * 100)
  );

  return (
    <div
      data-testid="cloud-relay-viewer-player"
      className="relative flex h-full w-full items-center justify-center bg-black"
    >
      <video
        ref={videoRef}
        playsInline
        controls
        muted={muted}
        onEnded={() => {
          if (mseFailedRef.current) {
            playNextFallbackSegment();
          }
        }}
        className="h-full w-full object-contain"
      />

      {/* Buffering / 20s Temporary Cloud Relay Preparation Overlay */}
      {phase === 'buffering' && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950/90 p-5 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
          <div className="space-y-1 max-w-xs">
            <p className="text-xs sm:text-sm font-extrabold text-white">
              {statusDetail}
            </p>
            <p className="text-[11px] text-slate-400">
              يُبث الفلم عبر السيرفر المؤقت (فيديو + صوت صافي فقط • {session.relayQuality || '480p'}) ليعمل من أي دولة وأي شبكة إنترنت.
            </p>
          </div>
          <div className="w-56 h-2 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-l from-amber-400 to-emerald-400 transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {availableCount >= 2 && !forceStartEarly && (
            <button
              type="button"
              onClick={() => setForceStartEarly(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
            >
              <Play className="h-3.5 w-3.5" />
              <span>تشغيل الآن ({bufferedSec} ثانية جاهزة)</span>
            </button>
          )}
        </div>
      )}

      {/* Live Quality Pill */}
      {phase === 'playing' && (
        <span className="pointer-events-none absolute top-2 right-2 z-10 inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
          <Radio className="h-2.5 w-2.5 animate-pulse" />
          <span>بث سحابي صافي • {session.relayQuality || '480p'}</span>
        </span>
      )}

      {/* 1-Tap Audio Unlock Overlay if browser autoplay muted audio */}
      {phase === 'playing' && autoplayNeedsTap && (
        <button
          type="button"
          onClick={() => {
            const vid = videoRef.current;
            if (vid) {
              vid.muted = false;
              vid.volume = 1.0;
              vid.play().catch(() => {});
            }
            setAutoplayNeedsTap(false);
            onUnmuteRequest?.();
          }}
          className="absolute bottom-14 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-xl animate-bounce"
        >
          <Volume2 className="h-4 w-4" />
          <span>اضغط لتشغيل صوت الفلم</span>
        </button>
      )}

      {phase === 'ended' && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/90 p-4 text-center text-xs font-bold text-slate-300">
          انتهى البث المباشر للفلم.
        </div>
      )}
    </div>
  );
}
