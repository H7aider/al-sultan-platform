'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type RemoteTrack,
} from 'livekit-client';
import { Loader2, Mic, RefreshCw, Users, Volume2, Zap } from 'lucide-react';
import { buildTenantFetchHeaders } from './fingerprint';
import {
  buildCssVideoFilter,
  decodeWatchDataMessage,
  encodeWatchDataMessage,
  LIVEKIT_WATCH_TOPIC,
  parseMemberIdFromLiveKitIdentity,
  type WatchBookmark,
  type WatchCountdownState,
  type WatchIntermissionState,
  type WatchLivePoll,
  type WatchNowNextInfo,
  type WatchPlaybackClock,
  type WatchRemoteControlAction,
  type WatchScoreboardState,
  type WatchViewerPresence,
  type WatchVisualFilters,
} from './watch-livekit-protocol';
import type { WatchSessionDTO } from './types';

export interface LiveKitViewerActions {
  voteInPoll: (optionIndex: number) => Promise<void>;
  requestRemote: () => Promise<void>;
  sendRemoteCommand: (action: WatchRemoteControlAction) => Promise<void>;
  toggleCommentaryMic: (enable: boolean) => Promise<boolean>;
  togglePictureInPicture: () => Promise<void>;
  reconnect: () => void;
}

/**
 * Pure Video + Audio LiveKit Cloud SFU Viewer Player Pro.
 *
 * - Receives Host's direct GPU H.264 stream with ZERO occlusion / adaptiveStream stalls.
 * - Personal CSS Visual Filters (brightness, contrast, night/vivid cinema presets).
 * - Smart Mic-vs-Movie Auto-Ducking (`duckedByRoomMic` smoothly scales volume to 35%).
 * - Live DataChannel sync for RTL Arabic subtitles, Live Polls, Intermission Curtain,
 *   Premiere Countdown, Match Scoreboard, Bookmarks, Now & Next Queue, Host Commentary Badge,
 *   Live Viewers Roster, Live Join Toasts, and Full Co-Host Remote Commands!
 */
export function LiveKitViewerPlayer({
  slug,
  session,
  muted,
  volume,
  duckedByRoomMic,
  visualFilters,
  isMiniStrip,
  isFullscreen,
  hudVisible = true,
  viewerMemberId,
  viewerNick,
  subtitleEnabled,
  subtitleSize,
  onUnmuteRequest,
  onToggleViewersRoster,
  onSubtitlesAvailableChange,
  onPollUpdate,
  onIntermissionChange,
  onCountdownChange,
  onScoreboardChange,
  onBookmarksChange,
  onNowNextChange,
  onCommentaryStateChange,
  onClockUpdate,
  onViewersChange,
  onViewerJoined,
  onRegisterActions,
}: {
  slug: string;
  session: WatchSessionDTO;
  muted: boolean;
  volume: number;
  duckedByRoomMic: boolean;
  visualFilters: WatchVisualFilters;
  isMiniStrip?: boolean;
  isFullscreen?: boolean;
  hudVisible?: boolean;
  viewerMemberId: number;
  viewerNick: string;
  subtitleEnabled: boolean;
  subtitleSize: 'sm' | 'md' | 'lg';
  onUnmuteRequest?: () => void;
  onToggleViewersRoster?: () => void;
  onSubtitlesAvailableChange?: (available: boolean) => void;
  onPollUpdate?: (poll: WatchLivePoll | null, votes: Record<string, number>) => void;
  onIntermissionChange?: (state: WatchIntermissionState) => void;
  onCountdownChange?: (state: WatchCountdownState) => void;
  onScoreboardChange?: (state: WatchScoreboardState) => void;
  onBookmarksChange?: (items: WatchBookmark[]) => void;
  onNowNextChange?: (info: WatchNowNextInfo) => void;
  onCommentaryStateChange?: (active: boolean, speaking: boolean) => void;
  onClockUpdate?: (clock: WatchPlaybackClock) => void;
  onViewersChange?: (viewers: WatchViewerPresence[]) => void;
  onViewerJoined?: (nick: string) => void;
  onRegisterActions?: (actions: LiveKitViewerActions | null) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const roomRef = useRef<Room | null>(null);
  const nativeSubTrackRef = useRef<TextTrack | null>(null);
  const attachedVideoTrackRef = useRef<RemoteTrack | null>(null);
  const attachedAudioTrackRef = useRef<RemoteTrack | null>(null);
  const extraAudioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const localMicActiveRef = useRef<boolean>(false);
  const canPublishRef = useRef<boolean>(false);
  const activePollRef = useRef<WatchLivePoll | null>(null);
  const pollVotesRef = useRef<Record<string, number>>({});
  const pollExpireTimerRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<
    'connecting' | 'waiting_stream' | 'playing' | 'reconnecting' | 'error'
  >('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewerCount, setViewerCount] = useState<number>(1);
  const [autoplayNeedsTap, setAutoplayNeedsTap] = useState(false);
  const [subtitleText, setSubtitleText] = useState<string | null>(null);
  const [hostCommentarySpeaking, setHostCommentarySpeaking] = useState(false);
  const [reconnectTick, setReconnectTick] = useState(0);

  const effectiveVolume = Math.max(
    0,
    Math.min(1, volume * (duckedByRoomMic ? 0.35 : 1.0))
  );

  // CRITICAL BUGFIX: Store mutable audio settings & callbacks in refs so toggling room mics,
  // auto-ducking, volume slider, or mute NEVER disconnects or restarts the LiveKit room!
  const mutedRef = useRef(muted);
  const effectiveVolumeRef = useRef(effectiveVolume);
  const viewerNickRef = useRef(viewerNick);
  const subtitleEnabledRef = useRef(subtitleEnabled);
  const callbacksRef = useRef({
    onSubtitlesAvailableChange,
    onPollUpdate,
    onIntermissionChange,
    onCountdownChange,
    onScoreboardChange,
    onBookmarksChange,
    onNowNextChange,
    onCommentaryStateChange,
    onClockUpdate,
    onViewersChange,
    onViewerJoined,
  });

  useEffect(() => {
    mutedRef.current = muted;
    effectiveVolumeRef.current = effectiveVolume;
    viewerNickRef.current = viewerNick;
    subtitleEnabledRef.current = subtitleEnabled;
    callbacksRef.current = {
      onSubtitlesAvailableChange,
      onPollUpdate,
      onIntermissionChange,
      onCountdownChange,
      onScoreboardChange,
      onBookmarksChange,
      onNowNextChange,
      onCommentaryStateChange,
      onClockUpdate,
      onViewersChange,
      onViewerJoined,
    };
  });

  // Sync mute, personal volume slider, AND Smart Mic-vs-Movie Auto-Ducking smoothly WITHOUT reconnecting!
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
      audioRef.current.volume = effectiveVolume;
    }
  }, [muted, effectiveVolume]);

  // Mirror Arabic subtitles onto a native TextTrack (VTTCue) ONLY shown if iOS enters native video fullscreen/PiP
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || typeof window === 'undefined') return;
    const onNativeEnter = () => {
      if (nativeSubTrackRef.current) {
        nativeSubTrackRef.current.mode = subtitleEnabledRef.current ? 'showing' : 'hidden';
      }
    };
    const onNativeExit = () => {
      if (nativeSubTrackRef.current) {
        nativeSubTrackRef.current.mode = 'hidden';
      }
    };
    vid.addEventListener('webkitbeginfullscreen', onNativeEnter);
    vid.addEventListener('webkitendfullscreen', onNativeExit);
    vid.addEventListener('enterpictureinpicture', onNativeEnter);
    vid.addEventListener('leavepictureinpicture', onNativeExit);
    return () => {
      vid.removeEventListener('webkitbeginfullscreen', onNativeEnter);
      vid.removeEventListener('webkitendfullscreen', onNativeExit);
      vid.removeEventListener('enterpictureinpicture', onNativeEnter);
      vid.removeEventListener('leavepictureinpicture', onNativeExit);
    };
  }, []);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || typeof window === 'undefined') return;
    const VTTCueCtor = (window as unknown as { VTTCue?: typeof VTTCue }).VTTCue;
    if (!VTTCueCtor || typeof vid.addTextTrack !== 'function') return;

    let track = nativeSubTrackRef.current;
    if (!track) {
      try {
        track = vid.addTextTrack('subtitles', 'العربية', 'ar');
        track.mode = 'hidden';
        nativeSubTrackRef.current = track;
      } catch {
        return;
      }
    }

    try {
      if (track.cues) {
        while (track.cues.length > 0) {
          track.removeCue(track.cues[0]);
        }
      }
      if (subtitleEnabled && subtitleText) {
        const nowT = Math.max(0, vid.currentTime || 0);
        const cue = new VTTCueCtor(Math.max(0, nowT - 0.2), nowT + 15, subtitleText);
        track.addCue(cue);
      }
    } catch {
      // ignore VTTCue quirk
    }
  }, [subtitleEnabled, subtitleText]);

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
    extraAudioElementsRef.current.forEach((el) => {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        // ignore
      }
    });
    extraAudioElementsRef.current.clear();
  }, []);

  const attachRemoteTrack = useCallback((track: RemoteTrack) => {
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
      el.muted = true;
      el.play().catch(() => {});
      setPhase('playing');
    } else if (track.kind === Track.Kind.Audio) {
      const el = audioRef.current;
      if (!el) return;
      if (!attachedAudioTrackRef.current || attachedAudioTrackRef.current === track) {
        track.attach(el);
        attachedAudioTrackRef.current = track;
        el.muted = mutedRef.current;
        el.volume = effectiveVolumeRef.current;
        el.play()
          .then(() => {
            setAutoplayNeedsTap(false);
          })
          .catch(() => {
            setAutoplayNeedsTap(true);
          });
      } else {
        // Secondary audio track (e.g. Co-Host Commentary Mic alongside main movie audio!)
        const tid = track.sid || `${Date.now()}-${Math.random()}`;
        const prev = extraAudioElementsRef.current.get(tid);
        if (prev) {
          try {
            track.detach(prev);
            prev.remove();
          } catch {
            // ignore
          }
        }
        const extraEl = track.attach() as HTMLAudioElement;
        extraEl.autoplay = true;
        extraEl.muted = mutedRef.current;
        extraEl.volume = 1.0;
        extraEl.style.display = 'none';
        document.body.appendChild(extraEl);
        extraEl.play().catch(() => {});
        extraAudioElementsRef.current.set(tid, extraEl);
      }
    }
  }, []);

  // Auto-upgrade viewer LiveKit connection when handed the Co-Host Remote so Commentary Mic works on 1st click!
  useEffect(() => {
    if (session.coHostMemberId === viewerMemberId && !canPublishRef.current) {
      setReconnectTick((t) => t + 1);
    }
  }, [session.coHostMemberId, viewerMemberId]);

  // Register interactive Viewer & Co-Host actions for parent controls
  useEffect(() => {
    if (!onRegisterActions) return;
    const voterId = `m-${viewerMemberId}`;
    onRegisterActions({
      voteInPoll: async (optionIndex: number) => {
        const poll = activePollRef.current;
        const room = roomRef.current;
        if (!poll || !room || room.state !== ConnectionState.Connected) return;
        pollVotesRef.current = { ...pollVotesRef.current, [voterId]: optionIndex };
        onPollUpdate?.(poll, { ...pollVotesRef.current });
        try {
          await room.localParticipant.publishData(
            encodeWatchDataMessage({
              type: 'poll_vote',
              pollId: poll.id,
              optionIndex,
              voterId,
              voterNick: viewerNick,
            }),
            { reliable: true, topic: LIVEKIT_WATCH_TOPIC }
          );
        } catch {
          // ignore
        }
      },
      requestRemote: async () => {
        const room = roomRef.current;
        if (!room || room.state !== ConnectionState.Connected) return;
        try {
          await room.localParticipant.publishData(
            encodeWatchDataMessage({
              type: 'remote_request',
              memberId: viewerMemberId,
              nick: viewerNick,
            }),
            { reliable: true, topic: LIVEKIT_WATCH_TOPIC }
          );
        } catch {
          // ignore
        }
      },
      sendRemoteCommand: async (action: WatchRemoteControlAction) => {
        const room = roomRef.current;
        if (!room || room.state !== ConnectionState.Connected) return;
        try {
          await room.localParticipant.publishData(
            encodeWatchDataMessage({
              type: 'remote_cmd',
              senderMemberId: viewerMemberId,
              senderNick: viewerNick,
              action,
            }),
            { reliable: true, topic: LIVEKIT_WATCH_TOPIC }
          );
        } catch {
          // ignore
        }
      },
      toggleCommentaryMic: async (enable: boolean) => {
        const room = roomRef.current;
        if (!room || room.state !== ConnectionState.Connected) {
          throw new Error('البث غير متصل حالياً');
        }
        if (enable && !canPublishRef.current) {
          // Reconnect seamlessly with upgraded Co-Host publish token first!
          setReconnectTick((t) => t + 1);
          throw new Error('جاري تفعيل صلاحية المذيع لصاحب الريموت — اضغط زر «مذيع» مرة أخرى بعد ثانية');
        }
        await room.localParticipant.setMicrophoneEnabled(enable, {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        });
        localMicActiveRef.current = enable;
        callbacksRef.current.onCommentaryStateChange?.(enable, enable);
        try {
          await room.localParticipant.publishData(
            encodeWatchDataMessage({
              type: 'commentary_state',
              active: enable,
              speaking: enable,
            }),
            { reliable: true, topic: LIVEKIT_WATCH_TOPIC }
          );
        } catch {
          // ignore
        }
        return enable;
      },
      togglePictureInPicture: async () => {
        const el = videoRef.current;
        if (!el || typeof document === 'undefined') return;
        try {
          if (document.pictureInPictureElement) {
            await document.exitPictureInPicture();
          } else if (typeof el.requestPictureInPicture === 'function') {
            await el.requestPictureInPicture();
          }
        } catch {
          // ignore unsupported PiP
        }
      },
      reconnect: () => {
        setErrorMsg(null);
        setPhase('connecting');
        setReconnectTick((t) => t + 1);
      },
    });
    return () => {
      onRegisterActions(null);
    };
  }, [onPollUpdate, onRegisterActions, viewerMemberId, viewerNick]);

  useEffect(() => {
    let alive = true;
    const room = new Room({
      adaptiveStream: false,
      dynacast: false,
    });
    roomRef.current = room;

    const emitRoster = () => {
      if (!alive) return;
      const list: WatchViewerPresence[] = [
        {
          identity: room.localParticipant.identity,
          memberId: parseMemberIdFromLiveKitIdentity(room.localParticipant.identity),
          nick: room.localParticipant.name || viewerNickRef.current,
          isHost: false,
        },
      ];
      room.remoteParticipants.forEach((p) => {
        list.push({
          identity: p.identity,
          memberId: parseMemberIdFromLiveKitIdentity(p.identity),
          nick: p.name || 'عضو',
          isHost: p.identity.endsWith('-host'),
        });
      });
      setViewerCount(list.length);
      callbacksRef.current.onViewersChange?.(list);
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

    room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (!alive) return;
      if (topic && topic !== LIVEKIT_WATCH_TOPIC) return;
      const msg = decodeWatchDataMessage(payload);
      if (!msg) return;

      if (msg.type === 'sub') {
        callbacksRef.current.onSubtitlesAvailableChange?.(msg.hasSubtitles);
        setSubtitleText(msg.text);
      } else if (msg.type === 'clock') {
        callbacksRef.current.onClockUpdate?.(msg.clock);
      } else if (msg.type === 'poll_start') {
        activePollRef.current = msg.poll;
        pollVotesRef.current = msg.votes ? { ...msg.votes } : {};
        if (pollExpireTimerRef.current !== null) {
          window.clearTimeout(pollExpireTimerRef.current);
        }
        const msLeft = Math.max(4000, msg.poll.expiresAtMs - Date.now());
        pollExpireTimerRef.current = window.setTimeout(() => {
          activePollRef.current = null;
          pollVotesRef.current = {};
          callbacksRef.current.onPollUpdate?.(null, {});
        }, msLeft);
        callbacksRef.current.onPollUpdate?.(msg.poll, { ...pollVotesRef.current });
      } else if (
        msg.type === 'poll_vote' &&
        activePollRef.current &&
        msg.pollId === activePollRef.current.id
      ) {
        pollVotesRef.current = {
          ...pollVotesRef.current,
          [msg.voterId]: msg.optionIndex,
        };
        callbacksRef.current.onPollUpdate?.(activePollRef.current, { ...pollVotesRef.current });
      } else if (
        msg.type === 'poll_close' &&
        activePollRef.current &&
        msg.pollId === activePollRef.current.id
      ) {
        activePollRef.current = null;
        pollVotesRef.current = {};
        if (pollExpireTimerRef.current !== null) {
          window.clearTimeout(pollExpireTimerRef.current);
          pollExpireTimerRef.current = null;
        }
        callbacksRef.current.onPollUpdate?.(null, {});
      } else if (msg.type === 'intermission') {
        callbacksRef.current.onIntermissionChange?.(msg.state);
      } else if (msg.type === 'countdown') {
        callbacksRef.current.onCountdownChange?.(msg.state);
      } else if (msg.type === 'scoreboard') {
        callbacksRef.current.onScoreboardChange?.(msg.state);
      } else if (msg.type === 'bookmarks') {
        callbacksRef.current.onBookmarksChange?.(msg.items);
      } else if (msg.type === 'now_next') {
        callbacksRef.current.onNowNextChange?.(msg.info);
      } else if (msg.type === 'commentary_state') {
        setHostCommentarySpeaking(msg.active && msg.speaking);
        callbacksRef.current.onCommentaryStateChange?.(msg.active, msg.speaking);
      }
    });

    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (!alive) return;
      if (!room.canPlaybackAudio) {
        setAutoplayNeedsTap(true);
      }
    });

    room.on(RoomEvent.ParticipantConnected, (participant) => {
      if (!alive) return;
      emitRoster();
      callbacksRef.current.onViewerJoined?.(participant.name || 'عضو');
    });
    room.on(RoomEvent.ParticipantDisconnected, emitRoster);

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
          isPublisher?: boolean;
          isCoHost?: boolean;
        };
        if (!alive) return;
        if (!res.ok || !data.url || !data.token) {
          setErrorMsg(data.error || 'تعذر الاتصال بخادم البث المباشر');
          setPhase('error');
          return;
        }
        canPublishRef.current = Boolean(data.isPublisher || data.isCoHost);

        await room.connect(data.url, data.token);
        if (!alive) {
          await room.disconnect().catch(() => {});
          return;
        }

        emitRoster();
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
      if (pollExpireTimerRef.current !== null) {
        window.clearTimeout(pollExpireTimerRef.current);
        pollExpireTimerRef.current = null;
      }
      activePollRef.current = null;
      pollVotesRef.current = {};
      callbacksRef.current.onSubtitlesAvailableChange?.(false);
      callbacksRef.current.onPollUpdate?.(null, {});
      detachTracks();
      roomRef.current = null;
      void room.disconnect().catch(() => {});
    };
  }, [attachRemoteTrack, detachTracks, reconnectTick, session.id, slug]);

  // Eye-friendly responsive cinema subtitles (compact in portrait mobile, spacious in landscape/fullscreen!)
  const subtitleFontClass = isFullscreen
    ? subtitleSize === 'lg'
      ? 'text-lg sm:text-2xl px-4 py-1.5 leading-snug'
      : subtitleSize === 'sm'
        ? 'text-xs sm:text-sm px-3 py-1 leading-snug'
        : 'text-sm sm:text-lg px-3.5 py-1 leading-snug'
    : subtitleSize === 'lg'
      ? 'text-[13px] sm:text-base px-3 py-1 leading-tight'
      : subtitleSize === 'sm'
        ? 'text-[10px] sm:text-xs px-2 py-0.5 leading-tight'
        : 'text-[11px] sm:text-sm px-2.5 py-0.5 leading-tight';

  const subtitleBottomClass = isFullscreen
    ? hudVisible
      ? 'bottom-20 sm:bottom-24'
      : 'bottom-6 sm:bottom-8'
    : hudVisible
      ? 'bottom-12 sm:bottom-14'
      : 'bottom-6 sm:bottom-7';

  const cssFilter = buildCssVideoFilter(visualFilters);

  return (
    <div
      data-testid="livekit-viewer-player"
      className="relative flex h-full w-full items-center justify-center bg-black"
    >
      <video
        ref={videoRef}
        playsInline
        autoPlay
        muted
        style={{ filter: cssFilter === 'none' ? undefined : cssFilter }}
        className="h-full w-full object-contain transition-[filter] duration-200"
      />
      <audio ref={audioRef} autoPlay muted={muted} className="hidden" />

      {/* Live Badge + Clickable Viewers Roster Pill + Commentary Speaking Indicator */}
      {!isMiniStrip && phase === 'playing' && (!isFullscreen || hudVisible) && (
        <div className="absolute top-2 right-2 z-15 flex flex-wrap items-center gap-1.5 transition-opacity duration-200">
          <span className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-extrabold text-white shadow backdrop-blur-sm">
            <Zap className="h-2.5 w-2.5 animate-pulse" />
            <span>Live • {session.relayQuality || '480p'}</span>
          </span>
          <button
            type="button"
            data-testid="watch-viewers-roster-btn"
            onClick={(e) => {
              e.stopPropagation();
              onToggleViewersRoster?.();
            }}
            className="inline-flex items-center gap-1 rounded-md bg-black/70 border border-white/15 px-2 py-0.5 text-[10px] font-bold text-amber-200 shadow hover:bg-black/90 transition"
            title="اضغط لعرض من يشاهد معنا الآن"
          >
            <Users className="h-2.5 w-2.5" />
            <span>{viewerCount}</span>
          </button>
          {hostCommentarySpeaking && (
            <span
              data-testid="watch-commentary-live-pill"
              className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-rose-600/95 px-2 py-0.5 text-[10px] font-extrabold text-white shadow animate-pulse"
            >
              <Mic className="h-2.5 w-2.5" />
              <span>تعليق المضيف</span>
            </span>
          )}
          {duckedByRoomMic && (
            <span className="pointer-events-none rounded-md bg-sky-600/85 px-1.5 py-0.5 text-[9px] font-bold text-white shadow">
              ⚖️ خفض للمايك
            </span>
          )}
        </div>
      )}

      {/* Razor-sharp Responsive Eye-Friendly RTL Arabic Cinema Subtitles */}
      {!isMiniStrip && phase === 'playing' && subtitleEnabled && subtitleText && (
        <div
          dir="rtl"
          data-testid="livekit-viewer-subtitle"
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-15 max-w-[92%] whitespace-pre-line rounded-xl bg-black/58 text-center font-extrabold leading-snug text-white shadow-lg backdrop-blur-[2px] transition-[bottom] duration-200 ${subtitleBottomClass} ${subtitleFontClass}`}
          style={{
            textShadow:
              '0 1px 3px rgba(0,0,0,0.98), 0 2px 10px rgba(0,0,0,0.92)',
          }}
        >
          {subtitleText}
        </div>
      )}

      {/* Connecting / Waiting for Host Video Stream */}
      {!isMiniStrip &&
        (phase === 'connecting' || phase === 'waiting_stream' || phase === 'reconnecting') && (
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
                بث مباشر من كرت الشاشة بدون تقطيع (H.264) لجميع الهواتف والدول.
              </p>
            </div>
          </div>
        )}

      {/* Error Recovery State */}
      {!isMiniStrip && phase === 'error' && (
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
      {!isMiniStrip && phase === 'playing' && autoplayNeedsTap && (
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
              audioEl.volume = Math.max(0.2, effectiveVolume);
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
