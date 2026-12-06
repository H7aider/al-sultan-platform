'use client';

import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import { buildTenantFetchHeaders } from './fingerprint';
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
  onStats?: (stats: CloudRelayStats) => void;
  onError?: (msg: string) => void;
}

/**
 * Host-side LiveKit Cloud SFU Broadcaster.
 *
 * Streams pure, ad-free, watermark-free video (Cinemana, Private ISP VOD, Local Device Movie,
 * or Cropped Browser Tab + Frame-Accurate Burned-In Arabic Subtitles) + crisp stereo audio
 * via LiveKit WebRTC SFU with H.264 simulcast — ultra-low latency (<1s) across ALL countries,
 * ALL ISPs, iPhone Safari, Android Chrome, and Desktop browsers!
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
  private onError?: (msg: string) => void;

  private room: Room | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private sourceVideo: HTMLVideoElement | null = null;
  private displayStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private localGainNode: GainNode | null = null;
  private combinedStream: MediaStream | null = null;

  private drawTimer: number | null = null;
  private statsTimer: number | null = null;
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
    this.onStats = opts.onStats;
    this.onError = opts.onError;
  }

  setCrop(next: NormalizedCropRect) {
    this.crop = next;
  }

  setSubtitlesEnabled(enabled: boolean) {
    this.subtitlesEnabled = enabled;
  }

  setLocalMonitorMuted(muted: boolean) {
    if (this.localGainNode) {
      this.localGainNode.gain.value = muted ? 0 : 1;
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
    this.emitStats();
  }

  async start(localMuted = false): Promise<MediaStream> {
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

    // 2. Mount fresh GPU-active 320x180 hidden decoder video (eliminates black screens!)
    if (this.displayStream) {
      const hiddenVid = mountGpuSafeDecoderVideo({ muted: true });
      hiddenVid.srcObject = this.displayStream;
      await hiddenVid.play().catch(() => {});
      await waitForDecodedVideoFrame(hiddenVid, 4000);
      this.sourceVideo = hiddenVid;
    } else if (this.videoUrl) {
      const hiddenVid = mountGpuSafeDecoderVideo({
        crossOrigin: this.crossOrigin,
        muted: false,
      });
      hiddenVid.src = this.videoUrl;
      await new Promise<void>((resolve) => {
        const done = () => {
          hiddenVid.removeEventListener('loadedmetadata', done);
          hiddenVid.removeEventListener('error', done);
          resolve();
        };
        if (hiddenVid.readyState >= 1) {
          resolve();
          return;
        }
        hiddenVid.addEventListener('loadedmetadata', done);
        hiddenVid.addEventListener('error', done);
        window.setTimeout(done, 4500);
      });
      if (this.startTimeSec > 0.5) {
        try {
          hiddenVid.currentTime = this.startTimeSec;
        } catch {
          // ignore
        }
      }
      await hiddenVid.play().catch(() => {});
      const decodedOk = await waitForDecodedVideoFrame(hiddenVid, 8000);
      if (!decodedOk) {
        hiddenVid.remove();
        throw new Error(
          'تعذر تحميل إطارات الفلم من المصدر — جرّب اختيار جودة أخرى أو استخدام تبويب «التقاط تبويب + قص الفيديو».'
        );
      }
      this.sourceVideo = hiddenVid;
    }

    if (!this.sourceVideo) {
      throw new Error('لا يوجد مصدر فيديو للبث');
    }

    // 3. Offscreen Broadcast Compositor Canvas (pure cropped movie + RTL Arabic subtitles)
    const canvas = document.createElement('canvas');
    canvas.width = preset.width;
    canvas.height = preset.height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('تعذر تهيئة محرك معالجة الفيديو');
    }
    this.canvas = canvas;
    this.ctx = ctx;

    const drawFrame = () => {
      if (this.stopped || !this.ctx || !this.sourceVideo) return;
      const subText =
        this.subtitlesEnabled && this.subtitles.length > 0 && !this.displayStream
          ? findActiveSubtitleText(this.subtitles, this.sourceVideo.currentTime || 0)
          : null;
      drawRelayCanvasFrame(
        this.ctx,
        this.sourceVideo,
        canvas.width,
        canvas.height,
        this.crop,
        subText
      );
    };
    drawFrame();
    this.drawTimer = window.setInterval(drawFrame, 40); // 25 FPS smooth cinema motion

    const canvasStream = canvas.captureStream(25);
    const videoTrack = canvasStream.getVideoTracks()[0];
    if (!videoTrack) {
      throw new Error('تعذر التقاط مسار الفيديو من المحرك');
    }
    if ('contentHint' in videoTrack) {
      try {
        videoTrack.contentHint = 'motion';
      } catch {
        // ignore
      }
    }

    const { audioTracks, audioCtx, localGainNode } = await captureBroadcastAudioTracks({
      sourceVideo: this.sourceVideo,
      displayStream: this.displayStream,
      localMuted,
    });
    this.audioCtx = audioCtx;
    this.localGainNode = localGainNode;

    const previewStream = new MediaStream([videoTrack, ...audioTracks]);
    this.combinedStream = previewStream;

    if (!this.displayStream && this.sourceVideo.paused) {
      await this.sourceVideo.play().catch(() => {});
    }

    // 4. Connect to LiveKit Cloud SFU and publish H.264 simulcast video + crisp audio!
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
    });
    this.room = room;

    room.on(RoomEvent.ParticipantConnected, () => this.emitStats());
    room.on(RoomEvent.ParticipantDisconnected, () => this.emitStats());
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

    await room.localParticipant.publishTrack(videoTrack, {
      name: 'watch-video',
      source: Track.Source.ScreenShare,
      simulcast: true,
      videoCodec: 'h264',
      videoEncoding: {
        maxBitrate: Math.max(900_000, preset.videoBitsPerSecond * 2),
        maxFramerate: 25,
      },
    });

    if (audioTracks.length > 0) {
      await room.localParticipant.publishTrack(audioTracks[0], {
        name: 'watch-audio',
        source: Track.Source.ScreenShareAudio,
        dtx: false,
        red: true,
        audioPreset: {
          maxBitrate: Math.max(96_000, preset.audioBitsPerSecond),
        },
      });
    }

    this.emitStats();
    this.statsTimer = window.setInterval(() => {
      if (!this.stopped) this.emitStats();
    }, 1000);

    return previewStream;
  }

  private emitStats() {
    const state = this.room?.state ?? ConnectionState.Disconnected;
    const connectionLabel =
      state === ConnectionState.Connected
        ? 'متصل • LiveKit SFU'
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

    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.drawTimer !== null) {
      window.clearInterval(this.drawTimer);
      this.drawTimer = null;
    }

    if (this.room) {
      const r = this.room;
      this.room = null;
      void r.disconnect().catch(() => {});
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
