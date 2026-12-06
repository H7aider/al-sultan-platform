'use client';

import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import { buildTenantFetchHeaders } from './fingerprint';
import {
  decodeWatchDataMessage,
  encodeWatchDataMessage,
  LIVEKIT_WATCH_TOPIC,
  parseMemberIdFromLiveKitIdentity,
  type WatchBookmark,
  type WatchCountdownState,
  type WatchDataMessage,
  type WatchIntermissionState,
  type WatchLivePoll,
  type WatchNowNextInfo,
  type WatchPlaybackClock,
  type WatchQueueItem,
  type WatchRemoteControlAction,
  type WatchRemoteRequestEvent,
  type WatchScoreboardState,
  type WatchViewerPresence,
} from './watch-livekit-protocol';
import type { CloudRelayStats, HostBroadcastController } from './watch-relay-host';
import {
  drawRelayCanvasFrame,
  findActiveSubtitleText,
  mountGpuSafeDecoderVideo,
  RELAY_QUALITY_PRESETS,
  waitForDecodedVideoFrame,
  type NormalizedCropRect,
  type RelayQualityKey,
  type SubtitleCue,
} from './watch-relay-utils';

export interface StartLiveKitBroadcastOptions {
  slug: string;
  sessionId: number;
  quality: RelayQualityKey;
  crop?: NormalizedCropRect;
  subtitles?: SubtitleCue[];
  subtitlesEnabled?: boolean;
  videoUrl?: string | null;
  crossOrigin?: 'anonymous' | 'use-credentials' | null;
  startTimeSec?: number;
  revokeObjectUrlOnStop?: boolean;
  displayStream?: MediaStream | null;
  localMuted?: boolean;
  localVolume?: number;
  sessionStartedAtMs?: number;
  initialNowNext?: WatchNowNextInfo;
  onStats?: (stats: CloudRelayStats) => void;
  onClockUpdate?: (clock: WatchPlaybackClock) => void;
  onSubtitleChange?: (text: string | null) => void;
  onPollUpdate?: (poll: WatchLivePoll | null, votes: Record<string, number>) => void;
  onRemoteRequest?: (req: WatchRemoteRequestEvent) => void;
  onRemoteCommandApplied?: (senderNick: string, action: WatchRemoteControlAction) => void;
  onIntermissionChange?: (state: WatchIntermissionState) => void;
  onCountdownChange?: (state: WatchCountdownState) => void;
  onScoreboardChange?: (state: WatchScoreboardState) => void;
  onBookmarksChange?: (items: WatchBookmark[]) => void;
  onNowNextChange?: (info: WatchNowNextInfo) => void;
  onCommentaryStateChange?: (active: boolean, speaking: boolean) => void;
  onViewersChange?: (viewers: WatchViewerPresence[]) => void;
  onViewerJoined?: (nick: string) => void;
  onError?: (msg: string) => void;
}

const LIVEKIT_TARGET_BITRATE: Record<RelayQualityKey, number> = {
  '360p': 750_000,
  '480p': 1_350_000,
  '720p': 2_200_000,
};

function isFullFrameCrop(crop: NormalizedCropRect): boolean {
  return crop.x <= 0.005 && crop.y <= 0.005 && crop.w >= 0.995 && crop.h >= 0.995;
}

/**
 * Host-side Zero-Stutter Direct GPU LiveKit Cloud SFU Broadcaster Pro.
 *
 * Capabilities:
 * - Zero-canvas hardware capture (`video.captureStream()`) at locked native cinema FPS (`simulcast: false`, `maintain-framerate`).
 * - Real-time Web Audio Commentary Mic with smooth automatic movie ducking (`100% -> 26% -> 100%`).
 * - Instant Co-Host Remote Command execution (`< 50ms`) over LiveKit DataChannel.
 * - Full live show state synchronization (RTL Arabic Subtitles, Polls, Intermission Curtain,
 *   Premiere Countdown, Match Scoreboard, Scene Bookmarks, Now & Next Queue, Live Viewers Roster & Join Toasts).
 */
export class LiveKitWatchPublisher implements HostBroadcastController {
  private readonly slug: string;
  private readonly sessionId: number;
  private readonly quality: RelayQualityKey;
  private readonly videoUrl: string | null;
  private readonly crossOrigin: 'anonymous' | 'use-credentials' | null;
  private readonly startTimeSec: number;
  private readonly revokeObjectUrlOnStop: boolean;

  private crop: NormalizedCropRect;
  private subtitles: SubtitleCue[];
  private subtitlesEnabled: boolean;
  private coHostMemberId: number | null = null;

  private onStats?: (stats: CloudRelayStats) => void;
  private onClockUpdate?: (clock: WatchPlaybackClock) => void;
  private onSubtitleChange?: (text: string | null) => void;
  private onPollUpdate?: (poll: WatchLivePoll | null, votes: Record<string, number>) => void;
  private onRemoteRequest?: (req: WatchRemoteRequestEvent) => void;
  private onRemoteCommandApplied?: (senderNick: string, action: WatchRemoteControlAction) => void;
  private onIntermissionChange?: (state: WatchIntermissionState) => void;
  private onCountdownChange?: (state: WatchCountdownState) => void;
  private onScoreboardChange?: (state: WatchScoreboardState) => void;
  private onBookmarksChange?: (items: WatchBookmark[]) => void;
  private onNowNextChange?: (info: WatchNowNextInfo) => void;
  private onCommentaryStateChange?: (active: boolean, speaking: boolean) => void;
  private onViewersChange?: (viewers: WatchViewerPresence[]) => void;
  private onViewerJoined?: (nick: string) => void;
  private onError?: (msg: string) => void;

  private room: Room | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private sourceVideo: HTMLVideoElement | null = null;
  private displayStream: MediaStream | null = null;

  // Web Audio broadcast mixing graph (enables seamless Commentary Mic + Auto-Ducking!)
  private audioCtx: AudioContext | null = null;
  private broadcastDest: MediaStreamAudioDestinationNode | null = null;
  private movieBroadcastGain: GainNode | null = null;
  private localGainNode: GainNode | null = null;
  private commentaryStream: MediaStream | null = null;
  private commentarySourceNode: MediaStreamAudioSourceNode | null = null;
  private commentaryGainNode: GainNode | null = null;
  private commentaryAnalyser: AnalyserNode | null = null;
  private commentaryVadTimer: number | null = null;
  private commentaryActive = false;
  private commentarySpeaking = false;
  private lastCommentaryVoiceAt = 0;

  private localMuted = false;
  private localVolume = 1.0;
  private combinedStream: MediaStream | null = null;
  private publishedVideoTrack: MediaStreamTrack | null = null;

  private rvfcHandle: number | null = null;
  private drawTimer: number | null = null;
  private subTimer: number | null = null;
  private statsTimer: number | null = null;
  private lastSentSubText: string | null = '__INIT__';

  // Live Show States (auto-replayed to late joiners!)
  private activePoll: WatchLivePoll | null = null;
  private pollVotes: Record<string, number> = {};
  private pollExpireTimer: number | null = null;
  private intermissionState: WatchIntermissionState = {
    active: false,
    message: 'استراحة مؤقتة — نعود بعد قليل',
    resumeAtMs: null,
  };
  private countdownState: WatchCountdownState = {
    active: false,
    title: '',
    endsAtMs: 0,
  };
  private countdownTimer: number | null = null;
  private scoreboardState: WatchScoreboardState = {
    active: false,
    homeName: 'الفريق الأول',
    awayName: 'الفريق الثاني',
    homeScore: 0,
    awayScore: 0,
    periodLabel: 'الشوط الأول',
  };
  private bookmarks: WatchBookmark[] = [];
  private nowNextInfo: WatchNowNextInfo;
  private sessionStartedAtMs: number;
  private stopped = false;

  constructor(opts: StartLiveKitBroadcastOptions) {
    this.slug = opts.slug;
    this.sessionId = opts.sessionId;
    this.quality = opts.quality;
    this.videoUrl = opts.videoUrl ?? null;
    this.crossOrigin = opts.crossOrigin ?? null;
    this.startTimeSec = Math.max(0, opts.startTimeSec ?? 0);
    this.revokeObjectUrlOnStop = Boolean(opts.revokeObjectUrlOnStop);
    this.crop = opts.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    this.subtitles = opts.subtitles ?? [];
    this.subtitlesEnabled = opts.subtitlesEnabled ?? true;
    this.displayStream = opts.displayStream ?? null;
    this.localMuted = Boolean(opts.localMuted);
    this.localVolume = Math.max(0, Math.min(1, opts.localVolume ?? 1));
    this.sessionStartedAtMs = opts.sessionStartedAtMs ?? Date.now();
    this.nowNextInfo = opts.initialNowNext ?? { nowTitle: '', summary: '', queue: [] };
    this.onStats = opts.onStats;
    this.onClockUpdate = opts.onClockUpdate;
    this.onSubtitleChange = opts.onSubtitleChange;
    this.onPollUpdate = opts.onPollUpdate;
    this.onRemoteRequest = opts.onRemoteRequest;
    this.onRemoteCommandApplied = opts.onRemoteCommandApplied;
    this.onIntermissionChange = opts.onIntermissionChange;
    this.onCountdownChange = opts.onCountdownChange;
    this.onScoreboardChange = opts.onScoreboardChange;
    this.onBookmarksChange = opts.onBookmarksChange;
    this.onNowNextChange = opts.onNowNextChange;
    this.onCommentaryStateChange = opts.onCommentaryStateChange;
    this.onViewersChange = opts.onViewersChange;
    this.onViewerJoined = opts.onViewerJoined;
    this.onError = opts.onError;
  }

  getDirectVideoElement(): HTMLVideoElement | null {
    return this.displayStream ? null : this.sourceVideo;
  }

  getCurrentTimeSec(): number {
    return this.sourceVideo?.currentTime || 0;
  }

  setCoHostMemberId(memberId: number | null) {
    this.coHostMemberId = memberId;
  }

  setCrop(next: NormalizedCropRect) {
    this.crop = next;
  }

  setSubtitlesEnabled(enabled: boolean) {
    this.subtitlesEnabled = enabled;
    this.lastSentSubText = '__FORCE__';
    this.syncSubtitleTick(true);
  }

  setLocalMonitorMuted(muted: boolean) {
    this.localMuted = muted;
    if (this.localGainNode) {
      this.localGainNode.gain.value = this.localMuted ? 0 : this.localVolume;
    }
  }

  setLocalMonitorVolume(volume: number) {
    this.localVolume = Math.max(0, Math.min(1, volume));
    if (this.localGainNode) {
      this.localGainNode.gain.value = this.localMuted ? 0 : this.localVolume;
    }
  }

  togglePlayPause(): boolean {
    const v = this.sourceVideo;
    if (!v || this.displayStream) return false;
    if (v.paused) {
      v.play().catch(() => {});
      this.emitStats();
      this.broadcastClock();
      return true;
    }
    v.pause();
    this.emitStats();
    this.broadcastClock();
    return false;
  }

  setPlaying(shouldPlay: boolean) {
    const v = this.sourceVideo;
    if (!v || this.displayStream) return;
    if (shouldPlay && v.paused) {
      v.play().catch(() => {});
    } else if (!shouldPlay && !v.paused) {
      v.pause();
    }
    this.emitStats();
    this.broadcastClock();
  }

  seekBy(deltaSec: number) {
    const v = this.sourceVideo;
    if (!v || this.displayStream) return;
    const target = Math.max(0, (v.currentTime || 0) + deltaSec);
    this.seekTo(target);
  }

  seekTo(targetSec: number) {
    const v = this.sourceVideo;
    if (!v || this.displayStream) return;
    const clamped = Math.max(0, targetSec);
    if (Number.isFinite(v.duration) && v.duration > 0) {
      v.currentTime = Math.min(Math.max(0, v.duration - 1), clamped);
    } else {
      v.currentTime = clamped;
    }
    this.syncSubtitleTick(true);
    this.emitStats();
    this.broadcastClock();
  }

  // === Host Commentary Mic with Smooth Real-Time Auto-Ducking ===
  async toggleCommentaryMic(enable: boolean): Promise<boolean> {
    if (enable === this.commentaryActive) return this.commentaryActive;

    if (!enable) {
      this.stopCommentaryMic();
      return false;
    }

    if (!this.audioCtx || !this.broadcastDest) {
      throw new Error('محرك الصوت غير جاهز لتفعيل مايك التعليق');
    }

    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume().catch(() => {});
    }

    const micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    const micSource = this.audioCtx.createMediaStreamSource(micStream);
    const micGain = this.audioCtx.createGain();
    micGain.gain.value = 1.25;
    const analyser = this.audioCtx.createAnalyser();
    analyser.fftSize = 512;

    micSource.connect(analyser);
    micSource.connect(micGain);
    micGain.connect(this.broadcastDest);

    this.commentaryStream = micStream;
    this.commentarySourceNode = micSource;
    this.commentaryGainNode = micGain;
    this.commentaryAnalyser = analyser;
    this.commentaryActive = true;
    this.commentarySpeaking = false;
    this.lastCommentaryVoiceAt = 0;

    const dataBuf = new Float32Array(analyser.fftSize);
    this.commentaryVadTimer = window.setInterval(() => {
      if (this.stopped || !this.commentaryAnalyser || !this.audioCtx) return;
      this.commentaryAnalyser.getFloatTimeDomainData(dataBuf);
      let sum = 0;
      for (let i = 0; i < dataBuf.length; i += 1) {
        sum += dataBuf[i] * dataBuf[i];
      }
      const rms = Math.sqrt(sum / dataBuf.length);
      const nowMs = Date.now();
      const t = this.audioCtx.currentTime;

      if (rms > 0.022) {
        this.lastCommentaryVoiceAt = nowMs;
        if (!this.commentarySpeaking) {
          this.commentarySpeaking = true;
          this.movieBroadcastGain?.gain.setTargetAtTime(0.26, t, 0.07);
          this.onCommentaryStateChange?.(true, true);
          void this.sendData({ type: 'commentary_state', active: true, speaking: true });
        }
      } else if (this.commentarySpeaking && nowMs - this.lastCommentaryVoiceAt > 580) {
        this.commentarySpeaking = false;
        this.movieBroadcastGain?.gain.setTargetAtTime(1.0, t, 0.22);
        this.onCommentaryStateChange?.(true, false);
        void this.sendData({ type: 'commentary_state', active: true, speaking: false });
      }
    }, 65);

    this.onCommentaryStateChange?.(true, false);
    void this.sendData({ type: 'commentary_state', active: true, speaking: false });
    return true;
  }

  private stopCommentaryMic() {
    if (this.commentaryVadTimer !== null) {
      window.clearInterval(this.commentaryVadTimer);
      this.commentaryVadTimer = null;
    }
    try {
      this.commentarySourceNode?.disconnect();
      this.commentaryGainNode?.disconnect();
    } catch {
      // ignore
    }
    this.commentarySourceNode = null;
    this.commentaryGainNode = null;
    this.commentaryAnalyser = null;

    if (this.commentaryStream) {
      for (const t of this.commentaryStream.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      this.commentaryStream = null;
    }

    if (this.audioCtx && this.movieBroadcastGain) {
      try {
        this.movieBroadcastGain.gain.setTargetAtTime(1.0, this.audioCtx.currentTime, 0.12);
      } catch {
        this.movieBroadcastGain.gain.value = 1.0;
      }
    }

    const wasActive = this.commentaryActive;
    this.commentaryActive = false;
    this.commentarySpeaking = false;
    if (wasActive) {
      this.onCommentaryStateChange?.(false, false);
      void this.sendData({ type: 'commentary_state', active: false, speaking: false });
    }
  }

  // === Live Show Controls (Polls, Intermission, Countdown, Scoreboard, Bookmarks, Queue) ===
  async launchQuickPoll(
    question: string,
    options: string[],
    createdBy: string,
    durationMs = 28_000
  ): Promise<void> {
    const now = Date.now();
    await this.launchLivePoll({
      id: `poll-${now}`,
      question,
      options,
      createdBy,
      expiresAtMs: now + durationMs,
    });
  }

  async launchLivePoll(poll: WatchLivePoll): Promise<void> {
    this.activePoll = poll;
    this.pollVotes = {};
    if (this.pollExpireTimer !== null) {
      window.clearTimeout(this.pollExpireTimer);
      this.pollExpireTimer = null;
    }
    const msLeft = Math.max(5000, poll.expiresAtMs - Date.now());
    this.pollExpireTimer = window.setTimeout(() => {
      void this.closeLivePoll();
    }, msLeft);

    this.onPollUpdate?.(this.activePoll, { ...this.pollVotes });
    await this.sendData({ type: 'poll_start', poll, votes: {} });
  }

  async voteInPoll(optionIndex: number, voterId: string, voterNick: string): Promise<void> {
    if (!this.activePoll) return;
    this.pollVotes[voterId] = optionIndex;
    this.onPollUpdate?.(this.activePoll, { ...this.pollVotes });
    await this.sendData({
      type: 'poll_vote',
      pollId: this.activePoll.id,
      optionIndex,
      voterId,
      voterNick,
    });
  }

  async closeLivePoll(): Promise<void> {
    if (!this.activePoll) return;
    const closedId = this.activePoll.id;
    this.activePoll = null;
    this.pollVotes = {};
    if (this.pollExpireTimer !== null) {
      window.clearTimeout(this.pollExpireTimer);
      this.pollExpireTimer = null;
    }
    this.onPollUpdate?.(null, {});
    await this.sendData({ type: 'poll_close', pollId: closedId });
  }

  async setIntermission(state: WatchIntermissionState): Promise<void> {
    this.intermissionState = state;
    if (state.active) {
      this.setPlaying(false);
    } else {
      this.setPlaying(true);
    }
    this.onIntermissionChange?.(state);
    await this.sendData({ type: 'intermission', state });
  }

  async startPremiereCountdown(seconds: number, title: string): Promise<void> {
    const safeSec = Math.max(5, Math.min(300, Math.trunc(seconds)));
    const endsAtMs = Date.now() + safeSec * 1000;
    const state: WatchCountdownState = { active: true, title, endsAtMs };
    this.countdownState = state;
    this.setPlaying(false);
    if (this.countdownTimer !== null) {
      window.clearTimeout(this.countdownTimer);
    }
    this.countdownTimer = window.setTimeout(() => {
      void this.finishPremiereCountdown();
    }, safeSec * 1000);

    this.onCountdownChange?.(state);
    await this.sendData({ type: 'countdown', state });
  }

  async finishPremiereCountdown(): Promise<void> {
    if (this.countdownTimer !== null) {
      window.clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
    const off: WatchCountdownState = { active: false, title: '', endsAtMs: 0 };
    this.countdownState = off;
    this.setPlaying(true);
    this.onCountdownChange?.(off);
    await this.sendData({ type: 'countdown', state: off });
  }

  async setScoreboard(state: WatchScoreboardState): Promise<void> {
    this.scoreboardState = state;
    this.onScoreboardChange?.(state);
    await this.sendData({ type: 'scoreboard', state });
  }

  async addBookmark(label: string, createdBy: string): Promise<void> {
    const sec = Math.max(0, Math.floor(this.getCurrentTimeSec()));
    const item: WatchBookmark = {
      id: `bm-${Date.now()}`,
      timeSec: sec,
      label: label.trim().slice(0, 60) || `لحظة مميزة`,
      createdBy,
    };
    this.bookmarks = [...this.bookmarks, item].slice(-20);
    this.onBookmarksChange?.(this.bookmarks);
    await this.sendData({ type: 'bookmarks', items: this.bookmarks });
  }

  async removeBookmark(id: string): Promise<void> {
    this.bookmarks = this.bookmarks.filter((b) => b.id !== id);
    this.onBookmarksChange?.(this.bookmarks);
    await this.sendData({ type: 'bookmarks', items: this.bookmarks });
  }

  async setNowNext(info: WatchNowNextInfo): Promise<void> {
    this.nowNextInfo = info;
    this.onNowNextChange?.(info);
    await this.sendData({ type: 'now_next', info });
  }

  async addQueueItem(item: WatchQueueItem): Promise<void> {
    const nextInfo: WatchNowNextInfo = {
      ...this.nowNextInfo,
      queue: [...this.nowNextInfo.queue, item].slice(0, 12),
    };
    await this.setNowNext(nextInfo);
  }

  async removeQueueItem(id: string): Promise<void> {
    const nextInfo: WatchNowNextInfo = {
      ...this.nowNextInfo,
      queue: this.nowNextInfo.queue.filter((q) => q.id !== id),
    };
    await this.setNowNext(nextInfo);
  }

  private async sendData(msg: WatchDataMessage) {
    const room = this.room;
    if (!room || room.state !== ConnectionState.Connected) return;
    try {
      await room.localParticipant.publishData(encodeWatchDataMessage(msg), {
        reliable: true,
        topic: LIVEKIT_WATCH_TOPIC,
      });
    } catch {
      // ignore transient publish errors
    }
  }

  private emitViewersRoster() {
    const room = this.room;
    if (!room) return;
    const list: WatchViewerPresence[] = [
      {
        identity: room.localParticipant.identity,
        memberId: parseMemberIdFromLiveKitIdentity(room.localParticipant.identity),
        nick: room.localParticipant.name || 'المضيف',
        isHost: true,
      },
    ];
    room.remoteParticipants.forEach((p) => {
      list.push({
        identity: p.identity,
        memberId: parseMemberIdFromLiveKitIdentity(p.identity),
        nick: p.name || 'مشاهد',
        isHost: false,
      });
    });
    this.onViewersChange?.(list);
  }

  private buildPlaybackClock(): WatchPlaybackClock {
    const hasMovieVideo = Boolean(!this.displayStream && this.sourceVideo);
    const dur =
      hasMovieVideo && Number.isFinite(this.sourceVideo?.duration)
        ? Math.max(0, this.sourceVideo!.duration)
        : 0;
    const elapsedLiveSec = Math.max(0, Math.floor((Date.now() - this.sessionStartedAtMs) / 1000));
    const current = hasMovieVideo
      ? Math.max(0, this.sourceVideo?.currentTime || 0)
      : elapsedLiveSec;
    return {
      currentTimeSec: current,
      durationSec: dur,
      startedAtMs: this.sessionStartedAtMs,
      paused: Boolean(hasMovieVideo && this.sourceVideo?.paused),
      isSeekable: hasMovieVideo && dur > 0,
    };
  }

  private broadcastClock() {
    if (this.stopped) return;
    const clock = this.buildPlaybackClock();
    this.onClockUpdate?.(clock);
    void this.sendData({ type: 'clock', clock });
  }

  private replayActiveShowStatesToJoiners() {
    this.syncSubtitleTick(true);
    this.broadcastClock();
    if (this.activePoll) {
      void this.sendData({
        type: 'poll_start',
        poll: this.activePoll,
        votes: { ...this.pollVotes },
      });
    }
    if (this.intermissionState.active) {
      void this.sendData({ type: 'intermission', state: this.intermissionState });
    }
    if (this.countdownState.active) {
      void this.sendData({ type: 'countdown', state: this.countdownState });
    }
    if (this.scoreboardState.active) {
      void this.sendData({ type: 'scoreboard', state: this.scoreboardState });
    }
    if (this.bookmarks.length > 0) {
      void this.sendData({ type: 'bookmarks', items: this.bookmarks });
    }
    if (this.nowNextInfo.summary || this.nowNextInfo.queue.length > 0) {
      void this.sendData({ type: 'now_next', info: this.nowNextInfo });
    }
    if (this.commentaryActive) {
      void this.sendData({
        type: 'commentary_state',
        active: true,
        speaking: this.commentarySpeaking,
      });
    }
  }

  private handleIncomingRemoteCommand(
    senderMemberId: number,
    senderNick: string,
    action: WatchRemoteControlAction
  ) {
    if (!this.coHostMemberId || senderMemberId !== this.coHostMemberId) return;

    switch (action.cmd) {
      case 'toggle_play':
        this.togglePlayPause();
        break;
      case 'play':
        this.setPlaying(true);
        break;
      case 'pause':
        this.setPlaying(false);
        break;
      case 'seek_by':
        this.seekBy(action.deltaSec);
        break;
      case 'seek_to':
        this.seekTo(action.timeSec);
        break;
      case 'intermission':
        void this.setIntermission(action.state);
        break;
      case 'scoreboard':
        void this.setScoreboard(action.state);
        break;
      case 'add_bookmark':
        void this.addBookmark(action.label, senderNick);
        break;
      case 'jump_bookmark':
        this.seekTo(action.timeSec);
        break;
      case 'launch_poll': {
        const cleanQ = (action.question || '').trim().slice(0, 120);
        const cleanOpts = (action.options || [])
          .map((o) => String(o).trim().slice(0, 48))
          .filter(Boolean)
          .slice(0, 3);
        if (cleanQ && cleanOpts.length >= 2) {
          void this.launchQuickPoll(cleanQ, cleanOpts, senderNick);
        }
        break;
      }
    }
    this.onRemoteCommandApplied?.(senderNick, action);
  }

  private syncSubtitleTick(force = false) {
    if (this.stopped || this.displayStream || !this.sourceVideo) return;
    const hasSubtitles = this.subtitles.length > 0;
    const nextText =
      this.subtitlesEnabled && hasSubtitles
        ? findActiveSubtitleText(this.subtitles, this.sourceVideo.currentTime || 0)
        : null;

    if (!force && nextText === this.lastSentSubText) return;
    this.lastSentSubText = nextText;
    this.onSubtitleChange?.(nextText);
    void this.sendData({
      type: 'sub',
      text: nextText,
      hasSubtitles: hasSubtitles && this.subtitlesEnabled,
    });
  }

  private async setupBroadcastAudioMixer(opts: {
    sourceVideo?: HTMLVideoElement | null;
    displayStream?: MediaStream | null;
  }): Promise<MediaStreamTrack[]> {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;

    if (!AudioCtx) {
      return opts.displayStream ? [...opts.displayStream.getAudioTracks()] : [];
    }

    try {
      const audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const broadcastDest = audioCtx.createMediaStreamDestination();
      const movieBroadcastGain = audioCtx.createGain();
      movieBroadcastGain.gain.value = 1.0;

      if (opts.displayStream) {
        const tabAudioTracks = opts.displayStream.getAudioTracks();
        if (tabAudioTracks.length > 0) {
          const tabAudioStream = new MediaStream(tabAudioTracks);
          const tabSource = audioCtx.createMediaStreamSource(tabAudioStream);
          tabSource.connect(movieBroadcastGain);
          movieBroadcastGain.connect(broadcastDest);
        }
      } else if (opts.sourceVideo) {
        const srcNode = audioCtx.createMediaElementSource(opts.sourceVideo);
        const localGain = audioCtx.createGain();
        localGain.gain.value = this.localMuted ? 0 : this.localVolume;
        srcNode.connect(movieBroadcastGain);
        movieBroadcastGain.connect(broadcastDest);
        srcNode.connect(localGain);
        localGain.connect(audioCtx.destination);
        this.localGainNode = localGain;
      }

      this.audioCtx = audioCtx;
      this.broadcastDest = broadcastDest;
      this.movieBroadcastGain = movieBroadcastGain;
      return [...broadcastDest.stream.getAudioTracks()];
    } catch {
      return opts.displayStream ? [...opts.displayStream.getAudioTracks()] : [];
    }
  }

  async start(localMuted = false): Promise<MediaStream> {
    this.localMuted = localMuted;
    const preset = RELAY_QUALITY_PRESETS[this.quality] ?? RELAY_QUALITY_PRESETS['480p'];

    // 1. Obtain signed LiveKit publisher JWT from our backend
    const tokRes = await fetch(
      `/api/t/${encodeURIComponent(this.slug)}/watch-party/livekit-token`,
      {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ sessionId: this.sessionId }),
      }
    );
    const tokData = (await tokRes.json().catch(() => ({}))) as {
      error?: string;
      url?: string;
      token?: string;
    };
    if (!tokRes.ok || !tokData.url || !tokData.token) {
      throw new Error(tokData.error || 'تعذر الاتصال بسيرفر البث LiveKit');
    }

    // 2. Prepare video track with ZERO-CANVAS DIRECT HARDWARE PATH whenever possible!
    let videoTrack: MediaStreamTrack | null = null;
    let audioTracks: MediaStreamTrack[] = [];

    if (this.displayStream) {
      audioTracks = await this.setupBroadcastAudioMixer({
        displayStream: this.displayStream,
      });
      if (isFullFrameCrop(this.crop)) {
        const directTrack = this.displayStream.getVideoTracks()[0] ?? null;
        if (!directTrack) {
          throw new Error('لم يتم العثور على مسار فيديو في التبويب المختار');
        }
        videoTrack = directTrack;
      } else {
        const hiddenVid = mountGpuSafeDecoderVideo({ muted: true });
        hiddenVid.srcObject = this.displayStream;
        await hiddenVid.play().catch(() => {});
        await waitForDecodedVideoFrame(hiddenVid, 4000);
        this.sourceVideo = hiddenVid;
        videoTrack = this.setupFrameSyncedCanvasCapture(hiddenVid, preset.width, preset.height);
      }
    } else if (this.videoUrl) {
      const movieVid = document.createElement('video');
      movieVid.playsInline = true;
      movieVid.autoplay = true;
      movieVid.muted = false;
      movieVid.volume = 1.0;
      movieVid.preload = 'auto';
      if (this.crossOrigin) {
        movieVid.crossOrigin = this.crossOrigin;
      }
      movieVid.className = 'h-full w-full object-contain bg-black';
      Object.assign(movieVid.style, {
        position: 'fixed',
        left: '0px',
        bottom: '0px',
        width: '320px',
        height: '180px',
        opacity: '0.01',
        pointerEvents: 'none',
        zIndex: '1',
      });
      document.body.appendChild(movieVid);
      movieVid.src = this.videoUrl;

      await new Promise<void>((resolve) => {
        const done = () => {
          movieVid.removeEventListener('loadedmetadata', done);
          movieVid.removeEventListener('error', done);
          resolve();
        };
        if (movieVid.readyState >= 1) {
          resolve();
          return;
        }
        movieVid.addEventListener('loadedmetadata', done);
        movieVid.addEventListener('error', done);
        window.setTimeout(done, 5000);
      });

      if (this.startTimeSec > 0.5) {
        try {
          movieVid.currentTime = this.startTimeSec;
        } catch {
          // ignore
        }
      }
      await movieVid.play().catch(() => {});
      const decodedOk = await waitForDecodedVideoFrame(movieVid, 8000);
      if (!decodedOk) {
        movieVid.remove();
        throw new Error(
          'تعذر تحميل إطارات الفلم من المصدر — جرّب اختيار جودة أخرى أو استخدام تبويب «التقاط تبويب + قص الفيديو».'
        );
      }
      this.sourceVideo = movieVid;

      const capEl = movieVid as HTMLVideoElement & {
        captureStream?: (fps?: number) => MediaStream;
        mozCaptureStream?: (fps?: number) => MediaStream;
      };
      const capFn =
        typeof capEl.captureStream === 'function'
          ? capEl.captureStream
          : typeof capEl.mozCaptureStream === 'function'
            ? capEl.mozCaptureStream
            : null;

      if (capFn) {
        try {
          const captured = capFn.call(movieVid);
          const vTrack = captured.getVideoTracks()[0];
          if (vTrack) {
            videoTrack = vTrack;
          }
        } catch {
          // Fallback to frame-synced canvas
        }
      }

      if (!videoTrack) {
        videoTrack = this.setupFrameSyncedCanvasCapture(movieVid, preset.width, preset.height);
      }

      audioTracks = await this.setupBroadcastAudioMixer({ sourceVideo: movieVid });
    }

    if (!videoTrack) {
      throw new Error('تعذر التقاط مسار الفيديو من المصدر');
    }

    if ('contentHint' in videoTrack) {
      try {
        videoTrack.contentHint = 'motion';
      } catch {
        // ignore
      }
    }
    this.publishedVideoTrack = videoTrack;

    const previewStream = new MediaStream([videoTrack, ...audioTracks]);
    this.combinedStream = previewStream;

    if (!this.displayStream && this.sourceVideo && this.sourceVideo.paused) {
      await this.sourceVideo.play().catch(() => {});
    }

    // 3. Connect to LiveKit Cloud SFU and publish SINGLE ultra-smooth H.264 stream!
    const room = new Room({
      adaptiveStream: false,
      dynacast: false,
    });
    this.room = room;

    room.on(RoomEvent.ParticipantConnected, (participant) => {
      this.emitStats();
      this.emitViewersRoster();
      this.onViewerJoined?.(participant.name || 'عضو');
      this.replayActiveShowStatesToJoiners();
    });
    room.on(RoomEvent.ParticipantDisconnected, () => {
      this.emitStats();
      this.emitViewersRoster();
    });
    room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (topic && topic !== LIVEKIT_WATCH_TOPIC) return;
      const msg = decodeWatchDataMessage(payload);
      if (!msg) return;
      if (msg.type === 'poll_vote' && this.activePoll && msg.pollId === this.activePoll.id) {
        this.pollVotes[msg.voterId] = msg.optionIndex;
        this.onPollUpdate?.(this.activePoll, { ...this.pollVotes });
      } else if (msg.type === 'remote_request') {
        this.onRemoteRequest?.({
          memberId: msg.memberId,
          nick: msg.nick,
          requestedAtMs: Date.now(),
        });
      } else if (msg.type === 'remote_cmd') {
        this.handleIncomingRemoteCommand(msg.senderMemberId, msg.senderNick, msg.action);
      }
    });
    room.on(RoomEvent.ConnectionStateChanged, (state) => {
      this.emitStats();
      if (state === ConnectionState.Reconnecting) {
        this.onError?.('تذبذب مؤقت في اتصال البث — جاري إعادة الاتصال التلقائي...');
      }
    });

    await room.connect(tokData.url, tokData.token);

    if (this.stopped) {
      await room.disconnect().catch(() => {});
      return previewStream;
    }

    this.emitViewersRoster();

    const targetBitrate = LIVEKIT_TARGET_BITRATE[this.quality] ?? 1_350_000;

    await room.localParticipant.publishTrack(videoTrack, {
      name: 'watch-video',
      source: Track.Source.Camera,
      stream: 'watch-cinema',
      simulcast: false,
      videoCodec: 'h264',
      degradationPreference: 'maintain-framerate',
      videoEncoding: {
        maxBitrate: targetBitrate,
        maxFramerate: 30,
      },
    });

    if (audioTracks.length > 0) {
      await room.localParticipant.publishTrack(audioTracks[0], {
        name: 'watch-audio',
        source: Track.Source.Microphone,
        stream: 'watch-cinema',
        dtx: false,
        red: true,
        forceStereo: true,
        audioPreset: {
          maxBitrate: Math.max(96_000, preset.audioBitsPerSecond),
        },
      });
    }

    if (!this.displayStream && this.subtitles.length > 0) {
      this.syncSubtitleTick(true);
      this.subTimer = window.setInterval(() => {
        if (!this.stopped) this.syncSubtitleTick(false);
      }, 120);
    }

    this.emitStats();
    this.broadcastClock();
    this.statsTimer = window.setInterval(() => {
      if (!this.stopped) {
        this.emitStats();
        this.broadcastClock();
      }
    }, 1000);

    return previewStream;
  }

  private setupFrameSyncedCanvasCapture(
    video: HTMLVideoElement,
    width: number,
    height: number
  ): MediaStreamTrack {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('تعذر تهيئة محرك معالجة الفيديو');
    }
    this.canvas = canvas;
    this.ctx = ctx;

    const drawOnce = () => {
      if (this.stopped || !this.ctx || !this.sourceVideo) return;
      drawRelayCanvasFrame(this.ctx, this.sourceVideo, canvas.width, canvas.height, this.crop, null);
    };
    drawOnce();

    const rvfcVideo = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };

    if (typeof rvfcVideo.requestVideoFrameCallback === 'function') {
      const pump = () => {
        if (this.stopped) return;
        drawOnce();
        this.rvfcHandle = rvfcVideo.requestVideoFrameCallback!(pump);
      };
      this.rvfcHandle = rvfcVideo.requestVideoFrameCallback(pump);
    } else {
      this.drawTimer = window.setInterval(drawOnce, 33);
    }

    const canvasStream = canvas.captureStream(30);
    const vTrack = canvasStream.getVideoTracks()[0];
    if (!vTrack) {
      throw new Error('تعذر التقاط مسار الفيديو من المحرك');
    }
    return vTrack;
  }

  private emitStats() {
    const state = this.room?.state ?? ConnectionState.Disconnected;
    const connectionLabel =
      state === ConnectionState.Connected
        ? 'بث مباشر GPU • LiveKit'
        : state === ConnectionState.Reconnecting
          ? 'إعادة اتصال...'
          : 'جاري الاتصال...';

    this.onStats?.({
      seqUploaded: state === ConnectionState.Connected ? 1 : 0,
      lastChunkKb: 0,
      uploading: state === ConnectionState.Connecting,
      errorCount: 0,
      currentTimeSec: this.sourceVideo?.currentTime || 0,
      durationSec: Number.isFinite(this.sourceVideo?.duration)
        ? this.sourceVideo!.duration
        : 0,
      paused: Boolean(this.sourceVideo?.paused),
      viewerCount: this.room ? this.room.remoteParticipants.size : 0,
      engine: 'livekit',
      connectionLabel,
    });
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.stopCommentaryMic();

    if (this.pollExpireTimer !== null) {
      window.clearTimeout(this.pollExpireTimer);
      this.pollExpireTimer = null;
    }
    if (this.countdownTimer !== null) {
      window.clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.subTimer !== null) {
      window.clearInterval(this.subTimer);
      this.subTimer = null;
    }
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.drawTimer !== null) {
      window.clearInterval(this.drawTimer);
      this.drawTimer = null;
    }
    if (this.rvfcHandle !== null && this.sourceVideo) {
      const cancelFn = (
        this.sourceVideo as HTMLVideoElement & {
          cancelVideoFrameCallback?: (h: number) => void;
        }
      ).cancelVideoFrameCallback;
      if (typeof cancelFn === 'function') {
        try {
          cancelFn.call(this.sourceVideo, this.rvfcHandle);
        } catch {
          // ignore
        }
      }
      this.rvfcHandle = null;
    }

    if (this.room) {
      const r = this.room;
      this.room = null;
      void r.disconnect().catch(() => {});
    }

    if (this.publishedVideoTrack) {
      try {
        this.publishedVideoTrack.stop();
      } catch {
        // ignore
      }
      this.publishedVideoTrack = null;
    }

    if (this.combinedStream) {
      for (const t of this.combinedStream.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      this.combinedStream = null;
    }

    if (this.displayStream) {
      for (const t of this.displayStream.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      this.displayStream = null;
    }

    if (this.sourceVideo) {
      try {
        this.sourceVideo.pause();
        this.sourceVideo.srcObject = null;
        this.sourceVideo.removeAttribute('src');
        this.sourceVideo.load();
        this.sourceVideo.remove();
      } catch {
        // ignore
      }
      this.sourceVideo = null;
    }

    if (this.revokeObjectUrlOnStop && this.videoUrl) {
      try {
        URL.revokeObjectURL(this.videoUrl);
      } catch {
        // ignore
      }
    }

    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.broadcastDest = null;
      this.movieBroadcastGain = null;
      this.localGainNode = null;
    }

    this.canvas = null;
    this.ctx = null;
  }
}
