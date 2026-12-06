'use client';

import { buildTenantFetchHeaders } from './fingerprint';
import {
  captureBroadcastAudioTracks,
  drawRelayCanvasFrame,
  findActiveSubtitleText,
  mountGpuSafeDecoderVideo,
  pickBestRelayMimeType,
  RELAY_QUALITY_PRESETS,
  waitForDecodedVideoFrame,
  type NormalizedCropRect,
  type RelayQualityKey,
  type SubtitleCue,
} from './watch-relay-utils';

export interface CloudRelayStats {
  seqUploaded: number;
  lastChunkKb: number;
  uploading: boolean;
  errorCount: number;
  currentTimeSec: number;
  durationSec: number;
  paused: boolean;
  viewerCount?: number;
  engine?: 'cloud_relay' | 'livekit';
  connectionLabel?: string;
}

export interface HostBroadcastController {
  setCrop(next: NormalizedCropRect): void;
  setSubtitlesEnabled(enabled: boolean): void;
  setLocalMonitorMuted(muted: boolean): void;
  togglePlayPause(): boolean;
  seekBy(deltaSec: number): void;
  stop(): void;
}

export interface StartCloudRelayOptions {
  slug: string;
  sessionId: number;
  quality: RelayQualityKey;
  chunkDurationMs?: number;
  crop?: NormalizedCropRect;
  subtitles?: SubtitleCue[];
  subtitlesEnabled?: boolean;
  videoUrl?: string | null;
  crossOrigin?: 'anonymous' | 'use-credentials' | null;
  startTimeSec?: number;
  revokeObjectUrlOnStop?: boolean;
  sourceVideoEl?: HTMLVideoElement | null;
  displayStream?: MediaStream | null;
  localMuted?: boolean;
  onStats?: (stats: CloudRelayStats) => void;
  onError?: (msg: string) => void;
}

/**
 * Host-side Temporary Cloud Relay Broadcaster (Fallback / Weak-Network Mode).
 * Captures ONLY clean video (cropped or pure Cinemana/MP4/local movie + burned-in Arabic subtitles)
 * and clean audio into standalone 4-second H.264 MP4/WebM chunks uploaded ONCE to Al-Sultan
 * Platform's sliding cloud buffer (/api/t/[slug]/watch-party/chunks).
 */
export class CloudRelayBroadcaster implements HostBroadcastController {
  private readonly slug: string;
  private readonly sessionId: number;
  private readonly quality: RelayQualityKey;
  private readonly chunkDurationMs: number;
  private readonly mimeType: string;
  private readonly videoUrl: string | null;
  private readonly crossOrigin: 'anonymous' | 'use-credentials' | null;
  private readonly startTimeSec: number;
  private readonly revokeObjectUrlOnStop: boolean;

  private crop: NormalizedCropRect;
  private subtitles: SubtitleCue[];
  private subtitlesEnabled: boolean;
  private onStats?: (stats: CloudRelayStats) => void;
  private onError?: (msg: string) => void;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private sourceVideo: HTMLVideoElement | null = null;
  private ownsSourceVideo = false;
  private displayStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private localGainNode: GainNode | null = null;
  private combinedStream: MediaStream | null = null;
  private activeRecorder: MediaRecorder | null = null;

  private drawTimer: number | null = null;
  private cycleTimer: number | null = null;
  private stopped = false;
  private nextSeq = 0;
  private uploadedSeq = -1;
  private lastChunkKb = 0;
  private errorCount = 0;
  private uploading = false;

  constructor(opts: StartCloudRelayOptions) {
    this.slug = opts.slug;
    this.sessionId = opts.sessionId;
    this.quality = opts.quality;
    this.chunkDurationMs = Math.max(2500, Math.min(8000, opts.chunkDurationMs ?? 4000));
    this.mimeType = pickBestRelayMimeType();
    this.videoUrl = opts.videoUrl ?? null;
    this.crossOrigin = opts.crossOrigin ?? null;
    this.startTimeSec = Math.max(0, opts.startTimeSec ?? 0);
    this.revokeObjectUrlOnStop = Boolean(opts.revokeObjectUrlOnStop);
    this.crop = opts.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    this.subtitles = opts.subtitles ?? [];
    this.subtitlesEnabled = opts.subtitlesEnabled ?? true;
    this.onStats = opts.onStats;
    this.onError = opts.onError;
    this.sourceVideo = opts.sourceVideoEl ?? null;
    this.displayStream = opts.displayStream ?? null;
  }

  getMimeType(): string {
    return this.mimeType;
  }

  getPreviewStream(): MediaStream | null {
    return this.combinedStream;
  }

  getSourceVideo(): HTMLVideoElement | null {
    return this.sourceVideo;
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
      return true;
    }
    v.pause();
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
  }

  async start(localMuted = false): Promise<MediaStream> {
    const preset = RELAY_QUALITY_PRESETS[this.quality] ?? RELAY_QUALITY_PRESETS['480p'];

    // Mount a fresh, GPU-active 320x180 hidden decoder video so hardware GPUs NEVER paint black!
    if (this.displayStream && !this.sourceVideo) {
      const hiddenVid = mountGpuSafeDecoderVideo({ muted: true });
      hiddenVid.srcObject = this.displayStream;
      await hiddenVid.play().catch(() => {});
      await waitForDecodedVideoFrame(hiddenVid, 4000);
      this.sourceVideo = hiddenVid;
      this.ownsSourceVideo = true;
    } else if (this.videoUrl && !this.sourceVideo) {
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
      this.ownsSourceVideo = true;
    }

    if (!this.sourceVideo) {
      throw new Error('لا يوجد مصدر فيديو للبث');
    }

    // Create offscreen broadcast canvas at target resolution (360p / 480p / 720p)
    const canvas = document.createElement('canvas');
    canvas.width = preset.width;
    canvas.height = preset.height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('تعذر تهيئة محرك معالجة الفيديو');
    }
    this.canvas = canvas;
    this.ctx = ctx;

    // Start 24 FPS frame loop (draws cropped video + frame-accurate Arabic subtitles!)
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
    this.drawTimer = window.setInterval(drawFrame, 42);

    const canvasStream = canvas.captureStream(24);
    const outTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    const { audioTracks, audioCtx, localGainNode } = await captureBroadcastAudioTracks({
      sourceVideo: this.sourceVideo,
      displayStream: this.displayStream,
      localMuted,
    });
    this.audioCtx = audioCtx;
    this.localGainNode = localGainNode;
    for (const at of audioTracks) {
      outTracks.push(at);
    }

    const combined = new MediaStream(outTracks);
    this.combinedStream = combined;

    // Ensure source movie is playing
    if (!this.displayStream && this.sourceVideo.paused) {
      await this.sourceVideo.play().catch(() => {});
    }

    // Launch seamless standalone-chunk recording cycle
    this.startNextSegment();
    this.cycleTimer = window.setInterval(() => {
      if (this.stopped) return;
      this.rotateSegment();
    }, this.chunkDurationMs);

    return combined;
  }

  private createRecorder(): MediaRecorder {
    const preset = RELAY_QUALITY_PRESETS[this.quality] ?? RELAY_QUALITY_PRESETS['480p'];
    const opts: MediaRecorderOptions = {
      videoBitsPerSecond: preset.videoBitsPerSecond,
      audioBitsPerSecond: preset.audioBitsPerSecond,
    };
    if (this.mimeType && MediaRecorder.isTypeSupported(this.mimeType)) {
      opts.mimeType = this.mimeType;
    }
    return new MediaRecorder(this.combinedStream!, opts);
  }

  private startNextSegment() {
    if (this.stopped || !this.combinedStream) return;
    const seq = this.nextSeq;
    this.nextSeq += 1;

    const recorder = this.createRecorder();
    const parts: Blob[] = [];
    const startedAt = Date.now();

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        parts.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const elapsedMs = Math.max(1000, Date.now() - startedAt);
      const blob = new Blob(parts, { type: recorder.mimeType || this.mimeType });
      if (blob.size > 128 && !this.stopped) {
        void this.uploadChunk(seq, blob, elapsedMs, recorder.mimeType || this.mimeType);
      }
    };

    this.activeRecorder = recorder;
    try {
      recorder.start();
    } catch {
      this.errorCount += 1;
      this.emitStats();
    }
  }

  private rotateSegment() {
    const prev = this.activeRecorder;
    // Start the NEXT recorder immediately before stopping previous to prevent gaps!
    this.startNextSegment();
    if (prev && prev.state !== 'inactive') {
      try {
        prev.stop();
      } catch {
        // ignore
      }
    }
  }

  private async uploadChunk(
    seq: number,
    blob: Blob,
    durationMs: number,
    mimeType: string
  ) {
    this.uploading = true;
    this.emitStats();
    try {
      const qs = new URLSearchParams({
        sessionId: String(this.sessionId),
        seq: String(seq),
        durationMs: String(Math.round(durationMs)),
        mimeType,
      });
      const res = await fetch(
        `/api/t/${encodeURIComponent(this.slug)}/watch-party/chunks?${qs.toString()}`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({
            'content-type': 'application/octet-stream',
            'x-chunk-mime': mimeType,
          }),
          body: blob,
        }
      );
      if (!res.ok) {
        this.errorCount += 1;
        if (res.status === 404) {
          this.stop();
          return;
        }
      } else {
        this.uploadedSeq = Math.max(this.uploadedSeq, seq);
        this.lastChunkKb = Math.round(blob.size / 1024);
      }
    } catch {
      this.errorCount += 1;
      this.onError?.('تذبذب مؤقت في رفع مقطع البث — جاري المحاولة تلقائياً...');
    } finally {
      this.uploading = false;
      this.emitStats();
    }
  }

  private emitStats() {
    this.onStats?.({
      seqUploaded: this.uploadedSeq,
      lastChunkKb: this.lastChunkKb,
      uploading: this.uploading,
      errorCount: this.errorCount,
      currentTimeSec: this.sourceVideo?.currentTime || 0,
      durationSec: Number.isFinite(this.sourceVideo?.duration)
        ? this.sourceVideo!.duration
        : 0,
      paused: Boolean(this.sourceVideo?.paused),
      engine: 'cloud_relay',
    });
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.cycleTimer !== null) {
      window.clearInterval(this.cycleTimer);
      this.cycleTimer = null;
    }
    if (this.drawTimer !== null) {
      window.clearInterval(this.drawTimer);
      this.drawTimer = null;
    }
    if (this.activeRecorder && this.activeRecorder.state !== 'inactive') {
      try {
        this.activeRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.activeRecorder = null;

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
        if (this.ownsSourceVideo) {
          this.sourceVideo.srcObject = null;
          this.sourceVideo.removeAttribute('src');
          this.sourceVideo.load();
          this.sourceVideo.remove();
        }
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
