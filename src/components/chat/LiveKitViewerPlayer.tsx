'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type RemoteTrack,
} from 'livekit-client';
import { Loader2, RefreshCw, Users, Volume2, Zap } from 'lucide-react';
import { buildTenantFetchHeaders } from './fingerprint';
import type { WatchSessionDTO } from './types';

/**
 * Pure Video + Audio LiveKit Cloud SFU Viewer Player.
 *
 * Subscribes ONLY to the Host's published LiveKit tracks (H.264 adaptive simulcast + audio),
 * meaning viewers on ANY ISP or in ANY country receive crisp, ultra-low-latency (<1s)
 * movie playback with ZERO external site requests, ZERO ads, and native iOS/Android/Desktop support!
 */
export function LiveKitViewerPlayer({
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
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const roomRef = useRef<Room | null>(null);
  const attachedVideoTrackRef = useRef<RemoteTrack | null>(null);
  const attachedAudioTrackRef = useRef<RemoteTrack | null>(null);

  const [phase, setPhase] = useState<
    'connecting' | 'waiting_stream' | 'playing' | 'reconnecting' | 'error'
  >('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewerCount, setViewerCount] = useState<number>(1);
  const [autoplayNeedsTap, setAutoplayNeedsTap] = useState(false);
  const [reconnectTick, setReconnectTick] = useState(0);

  // Sync mute toggle cleanly to both video & audio elements
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  const detachTracks = useCallback(() => {
    if (attachedVideoTrackRef.current && videoRef.current) {
      try {
        attachedVideoTrackRef.current.detach(videoRef.current);
      } catch {
        // ignore
      }
      attachedVideoTrackRef.current = null;
    }
    if (attachedAudioTrackRef.current && audioRef.current) {
      try {
        attachedAudioTrackRef.current.detach(audioRef.current);
      } catch {
        // ignore
      }
      attachedAudioTrackRef.current = null;
    }
  }, []);

  const attachRemoteTrack = useCallback(
    (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video) {
        const el = videoRef.current;
        if (!el) return;
        if (attachedVideoTrackRef.current && attachedVideoTrackRef.current !== track) {
          try {
            attachedVideoTrackRef.current.detach(el);
          } catch {
            // ignore
          }
        }
        track.attach(el);
        attachedVideoTrackRef.current = track;
        el.muted = true; // Video track carries visual; dedicated <audio> plays synchronized audio cleanly
        el.play().catch(() => {});
        setPhase('playing');
      } else if (track.kind === Track.Kind.Audio) {
        const el = audioRef.current;
        if (!el) return;
        if (attachedAudioTrackRef.current && attachedAudioTrackRef.current !== track) {
          try {
            attachedAudioTrackRef.current.detach(el);
          } catch {
            // ignore
          }
        }
        track.attach(el);
        attachedAudioTrackRef.current = track;
        el.muted = muted;
        el.volume = 1.0;
        el.play()
          .then(() => {
            setAutoplayNeedsTap(false);
          })
          .catch(() => {
            setAutoplayNeedsTap(true);
          });
      }
    },
    [muted]
  );

  useEffect(() => {
    let alive = true;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
    });
    roomRef.current = room;

    const updateParticipants = () => {
      if (!alive) return;
      setViewerCount(Math.max(1, room.remoteParticipants.size));
    };

    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (!alive) return;
      attachRemoteTrack(track);
    });

    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      if (!alive) return;
      if (track.kind === Track.Kind.Video && videoRef.current) {
        try {
          track.detach(videoRef.current);
        } catch {
          // ignore
        }
        if (attachedVideoTrackRef.current === track) {
          attachedVideoTrackRef.current = null;
          setPhase('waiting_stream');
        }
      } else if (track.kind === Track.Kind.Audio && audioRef.current) {
        try {
          track.detach(audioRef.current);
        } catch {
          // ignore
        }
        if (attachedAudioTrackRef.current === track) {
          attachedAudioTrackRef.current = null;
        }
      }
    });

    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (!alive) return;
      if (!room.canPlaybackAudio) {
        setAutoplayNeedsTap(true);
      }
    });

    room.on(RoomEvent.ParticipantConnected, updateParticipants);
    room.on(RoomEvent.ParticipantDisconnected, updateParticipants);

    room.on(RoomEvent.ConnectionStateChanged, (state) => {
      if (!alive) return;
      if (state === ConnectionState.Reconnecting) {
        setPhase('reconnecting');
      } else if (state === ConnectionState.Connected) {
        setPhase(attachedVideoTrackRef.current ? 'playing' : 'waiting_stream');
      }
    });

    const connect = async () => {
      try {
        const res = await fetch(
          `/api/t/${encodeURIComponent(slug)}/watch-party/livekit-token`,
          {
            method: 'POST',
            headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
            body: JSON.stringify({ sessionId: session.id }),
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          url?: string;
          token?: string;
        };
        if (!alive) return;
        if (!res.ok || !data.url || !data.token) {
          setErrorMsg(data.error || 'تعذر الاتصال بخادم البث المباشر');
          setPhase('error');
          return;
        }

        await room.connect(data.url, data.token);
        if (!alive) {
          await room.disconnect().catch(() => {});
          return;
        }

        updateParticipants();
        let foundVideo = false;
        room.remoteParticipants.forEach((participant) => {
          participant.trackPublications.forEach((pub) => {
            if (pub.isSubscribed && pub.track) {
              if (pub.track.kind === Track.Kind.Video) foundVideo = true;
              attachRemoteTrack(pub.track);
            }
          });
        });
        setPhase(foundVideo ? 'playing' : 'waiting_stream');
        if (!room.canPlaybackAudio) {
          setAutoplayNeedsTap(true);
        }
      } catch (err) {
        if (!alive) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'تعذر الاتصال بغرفة البث المباشر'
        );
        setPhase('error');
      }
    };

    void connect();

    return () => {
      alive = false;
      detachTracks();
      roomRef.current = null;
      void room.disconnect().catch(() => {});
    };
  }, [attachRemoteTrack, detachTracks, reconnectTick, session.id, slug]);

  return (
    <div
      data-testid="livekit-viewer-player"
      className="relative flex h-full w-full items-center justify-center bg-black"
    >
      <video
        ref={videoRef}
        playsInline
        autoPlay
        controls
        muted
        className="h-full w-full object-contain"
      />
      <audio ref={audioRef} autoPlay muted={muted} className="hidden" />

      {/* Live Badge + Viewer Count */}
      {phase === 'playing' && (
        <div className="pointer-events-none absolute top-2 right-2 z-10 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/95 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
            <Zap className="h-2.5 w-2.5 animate-pulse" />
            <span>بث فائق السرعة LiveKit • {session.relayQuality || '480p'}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-0.5 text-[10px] font-bold text-amber-200 shadow">
            <Users className="h-2.5 w-2.5" />
            <span>{viewerCount}</span>
          </span>
        </div>
      )}

      {/* Connecting / Waiting for Host Video Stream */}
      {(phase === 'connecting' || phase === 'waiting_stream' || phase === 'reconnecting') && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950/90 p-5 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
          <div className="space-y-1 max-w-xs">
            <p className="text-xs sm:text-sm font-extrabold text-white">
              {phase === 'connecting'
                ? 'جاري الاتصال ببث LiveKit المباشر...'
                : phase === 'reconnecting'
                  ? 'جاري استعادة الاتصال بالبث...'
                  : 'بانتظار وصول صورة الفلم من المضيف...'}
            </p>
            <p className="text-[11px] text-slate-400">
              بث صافي فائق السرعة (H.264) يعمل بسلاسة على جميع الهواتف والدول.
            </p>
          </div>
        </div>
      )}

      {/* Error Recovery State */}
      {phase === 'error' && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-slate-950/92 p-4 text-center">
          <p className="text-xs font-bold text-rose-300">
            {errorMsg || 'تعذر تشغيل البث المباشر'}
          </p>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setPhase('connecting');
              setReconnectTick((t) => t + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>إعادة الاتصال</span>
          </button>
        </div>
      )}

      {/* 1-Tap Audio Unlock Button when Browser Autoplay Mutes Audio */}
      {phase === 'playing' && autoplayNeedsTap && (
        <button
          type="button"
          data-testid="livekit-unmute-btn"
          onClick={() => {
            const room = roomRef.current;
            if (room) {
              void room.startAudio().catch(() => {});
            }
            const audioEl = audioRef.current;
            if (audioEl) {
              audioEl.muted = false;
              audioEl.volume = 1.0;
              audioEl.play().catch(() => {});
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
    </div>
  );
}
