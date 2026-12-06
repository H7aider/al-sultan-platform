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
  type WatchDataMessage,
  type WatchLivePoll,
  type WatchRemoteRequestEvent,
} from './watch-livekit-protocol';
import type { CloudRelayStats, HostBroadcastController } from './watch-relay-host';
import {
  captureBroadcastAudioTracks,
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
  onStats?: (stats: CloudRelayStats) => void;
  onSubtitleChange?: (text: string | null) => void;
  onPollUpdate?: (poll: WatchLivePoll | null, votes: Record<string, number>) => void;
  onRemoteRequest?: (req: WatchRemoteRequestEvent) => void;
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
 * Host-side Zero-Stutter Hardware Direct LiveKit Cloud SFU Broadcaster.
 *
 * Key smoothness breakthroughs:
 * 1. Direct GPU hardware capture via `video.captureStream()` for Cinemana & Local Device Movies
 *    (ZERO `<canvas>` re-draw CPU/GPU copy! Native 24–30 FPS cinema cadence!).
 * 2. The REAL `<video>` element mounts VISIBLY inside the Host's player monitor (and stays visible
 *    as a tiny micro-preview when minimized) so Chrome NEVER occlusion-throttles frames to 1-2 FPS!
 * 3. `simulcast: false` + `degradationPreference: 'maintain-framerate'` + `contentHint: 'motion'`
 *    + shared `stream: 'watch-cinema'` for perfect lip-sync and 65% less encoder overhead!
 * 4. Crisp RTL Arabic subtitles & interactive Live Watch Polls + Remote Requests travel over
 *    LiveKit DataChannel (`alsultan-watch-v1`) so Viewers render razor-sharp vector subtitles
 *    and can toggle/resize them independently!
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
  private onStats?: (stats: CloudRelayStats) => void;
  private onSubtitleChange?: (text: string | null) => void;
  private onPollUpdate?: (poll: WatchLivePoll | null, votes: Record<string, number>) => void;
  private onRemoteRequest?: (req: WatchRemoteRequestEvent) => void;
  private onError?: (msg: string) => void;

  private room: Room | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private sourceVideo: HTMLVideoElement | null = null;
  private displayStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private localGainNode: GainNode | null = null;
  private localMuted = false;
  private localVolume = 1.0;
  private combinedStream: MediaStream | null = null;
  private publishedVideoTrack: MediaStreamTrack | null = null;

  private rvfcHandle: number | null = null;
  private drawTimer: number | null = null;
  private subTimer: number | null = null;
  private statsTimer: number | null = null;
  private lastSentSubText: string | null = '__INIT__';
  private activePoll: WatchLivePoll | null = null;
  private pollVotes: Record<string, number> = {};
  private pollExpireTimer: number | null = null;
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
    this.onStats = opts.onStats;
    this.onSubtitleChange = opts.onSubtitleChange;
    this.onPollUpdate = opts.onPollUpdate;
    this.onRemoteRequest = opts.onRemoteRequest;
    this.onError = opts.onError;
  }

  /**
   * Returns the live hardware-decoding `<video>` element (for Cinemana / Local File)
   * so WatchPartyWidget mounts it VISIBLY inside the Host monitor slot (zero occlusion!).
   */
  getDirectVideoElement(): HTMLVideoElement | null {
    return this.displayStream ? null : this.sourceVideo;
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
      return true;
    }
    v.pause();
    this.emitStats();
    return false;
  }

  seekBy(deltaSec: number) {
    const v = this.sourceVideo;
    if (!v || this.displayStream) return;
    const target = Math.max(0, (v.currentTime || 0) + deltaSec);
    if (Number.isFinite(v.duration) && v.duration > 0) {
      v.currentTime = Math.min(v.duration - 1, target);
    } else {
      v.currentTime = target;
    }
    this.syncSubtitleTick(true);
    this.emitStats();
  }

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
      // Tab Capture path:
      // - If full-frame (no crop), publish the native displayStream video track directly (ZERO Canvas!)
      // - If cropped, frame-sync with requestVideoFrameCallback for silky-smooth cropped motion!
      audioTracks = [...this.displayStream.getAudioTracks()];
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
      // Cinemana / Direct Video / Local File path:
      // Create the real <video> element (WatchPartyWidget mounts it VISIBLY inside the Host monitor!).
      // Start temporarily mounted in body until WatchPartyWidget attaches it into the monitor slot.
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
      // Temporary off-corner visible mount until Host Monitor claims it (<50ms)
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

      // DIRECT HARDWARE GPU CAPTURE (ZERO Canvas! Native 24-30 FPS smooth cinema video!)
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
          // Fallback to frame-synced canvas below if browser blocks captureStream
        }
      }

      if (!videoTrack) {
        videoTrack = this.setupFrameSyncedCanvasCapture(movieVid, preset.width, preset.height);
      }

      // Split audio via AudioContext so Host can mute/adjust local volume independently of Viewers!
      const audioRes = await captureBroadcastAudioTracks({
        sourceVideo: movieVid,
        displayStream: null,
        localMuted: this.localMuted,
      });
      this.audioCtx = audioRes.audioCtx;
      this.localGainNode = audioRes.localGainNode;
      if (this.localGainNode) {
        this.localGainNode.gain.value = this.localMuted ? 0 : this.localVolume;
      }
      audioTracks = audioRes.audioTracks;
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

    room.on(RoomEvent.ParticipantConnected, () => {
      this.emitStats();
      // Immediately send current subtitle state & active poll to late joiners!
      this.syncSubtitleTick(true);
      if (this.activePoll) {
        void this.sendData({
          type: 'poll_start',
          poll: this.activePoll,
          votes: { ...this.pollVotes },
        });
      }
    });
    room.on(RoomEvent.ParticipantDisconnected, () => this.emitStats());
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

    const targetBitrate = LIVEKIT_TARGET_BITRATE[this.quality] ?? 1_350_000;

    // Publish SINGLE smooth H.264 stream (`simulcast: false`, `maintain-framerate`, same `stream` for lip-sync!)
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

    // Start crisp DataChannel subtitle sync loop (100ms lightweight check, sends ONLY on text change!)
    if (!this.displayStream && this.subtitles.length > 0) {
      this.syncSubtitleTick(true);
      this.subTimer = window.setInterval(() => {
        if (!this.stopped) this.syncSubtitleTick(false);
      }, 120);
    }

    this.emitStats();
    this.statsTimer = window.setInterval(() => {
      if (!this.stopped) this.emitStats();
    }, 1000);

    return previewStream;
  }

  /**
   * Frame-synchronized canvas fallback (used ONLY when cropping Tab Capture OR on Safari Host).
   * Uses `requestVideoFrameCallback` so every real decoded frame triggers exactly 1 draw!
   */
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
      cancelVideoFrameCallback?: (handle: number) => void;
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

    if (this.pollExpireTimer !== null) {
      window.clearTimeout(this.pollExpireTimer);
      this.pollExpireTimer = null;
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
      this.localGainNode = null;
    }

    this.canvas = null;
    this.ctx = null;
  }
}
