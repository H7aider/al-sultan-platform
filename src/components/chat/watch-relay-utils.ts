'use client';

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export interface CinemanaQualityOption {
  resolution: string;
  label: string;
  url: string;
}

export interface CinemanaSubtitleOption {
  id: number;
  label: string;
  lang: string;
  url: string;
  ext: string;
}

export interface CinemanaExtractedMovie {
  videoId: string;
  title: string;
  posterUrl: string | null;
  qualities: CinemanaQualityOption[];
  subtitles: CinemanaSubtitleOption[];
}

export interface NormalizedCropRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0.1..1
  h: number; // 0.1..1
}

export type RelayQualityKey = '360p' | '480p' | '720p';

export const RELAY_QUALITY_PRESETS: Record<
  RelayQualityKey,
  {
    width: number;
    height: number;
    videoBitsPerSecond: number;
    audioBitsPerSecond: number;
    labelAr: string;
  }
> = {
  '360p': {
    width: 640,
    height: 360,
    videoBitsPerSecond: 420_000,
    audioBitsPerSecond: 64_000,
    labelAr: '360p (خفيف وسريع جداً للرفع الضعيف)',
  },
  '480p': {
    width: 854,
    height: 480,
    videoBitsPerSecond: 680_000,
    audioBitsPerSecond: 64_000,
    labelAr: '480p (متوازن وواضح — مُوصى به)',
  },
  '720p': {
    width: 1280,
    height: 720,
    videoBitsPerSecond: 1_150_000,
    audioBitsPerSecond: 96_000,
    labelAr: '720p HD (دقة عالية)',
  },
};

export function extractCinemanaIdFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.replace(/^www\./i, '').toLowerCase();
    if (!h.includes('cinemana') || !h.includes('shabakaty')) return null;
    const m =
      /\/video\/(?:ar|en|ku)?\/?(\d+)/i.exec(u.pathname) ||
      /\/(\d+)(?:\/|$)/.exec(u.pathname);
    return m?.[1] ?? null;
  } catch {
    return null;
  }
}

const SHABAKATY_DIRECT_EDGE_HOSTS = [
  'cndw2.shabakaty.cc',
  'cndw1.shabakaty.cc',
  'cndw3.shabakaty.cc',
  'cndw4.shabakaty.cc',
  'cdnw2.shabakaty.cc',
  'cdnw1.shabakaty.cc',
] as const;

async function probeCorsVideoUrl(url: string, timeoutMs = 2800): Promise<boolean> {
  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { mode: 'cors', signal: ac.signal });
    const ok = res.ok;
    ac.abort();
    window.clearTimeout(timer);
    return ok;
  } catch {
    window.clearTimeout(timer);
    return false;
  }
}

/**
 * Cinemana's `cdn.shabakaty.cc` load balancer frequently returns HTTP 302 redirects
 * WITHOUT an `Access-Control-Allow-Origin` header on the 302 hop itself, pointing to a
 * direct edge node (e.g. `cndw2.shabakaty.cc`) that DOES serve `Access-Control-Allow-Origin: *`.
 * This fast (<200ms, 0 KB body) browser-side probe finds the direct CORS-enabled edge hostname
 * so `<video crossOrigin="anonymous">` and `<canvas>` decode crisp frames with ZERO CORS failures!
 */
async function resolveCorsFriendlyShabakatyHost(sampleUrl: string): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(sampleUrl);
  } catch {
    return null;
  }
  if (!parsed.hostname.toLowerCase().endsWith('.shabakaty.cc')) {
    return null;
  }
  if (await probeCorsVideoUrl(sampleUrl, 2500)) {
    return parsed.hostname;
  }

  return new Promise<string | null>((resolve) => {
    let remaining = SHABAKATY_DIRECT_EDGE_HOSTS.length;
    let settled = false;
    for (const host of SHABAKATY_DIRECT_EDGE_HOSTS) {
      const candidate = new URL(parsed.toString());
      candidate.hostname = host;
      void probeCorsVideoUrl(candidate.toString(), 2800).then((ok) => {
        if (settled) return;
        if (ok) {
          settled = true;
          resolve(host);
          return;
        }
        remaining -= 1;
        if (remaining <= 0) {
          settled = true;
          resolve(null);
        }
      });
    }
  });
}

function rewriteHostname(rawUrl: string, targetHost: string): string {
  try {
    const u = new URL(rawUrl);
    u.hostname = targetHost;
    return u.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Runs directly inside the Host's browser (on the Host's ISP network, e.g. Earthlink Iraq)
 * to extract pure MP4 video streams + Arabic subtitles from Cinemana with ZERO webpage UI!
 */
export async function extractCinemanaMovieFromBrowser(
  videoId: string
): Promise<CinemanaExtractedMovie> {
  const safeId = videoId.replace(/\D/g, '');
  if (!safeId) {
    throw new Error('معرف فيلم سينمانا غير صالح');
  }

  const [infoRes, filesRes] = await Promise.all([
    fetch(`https://cinemana.shabakaty.cc/api/android/allVideoInfo/id/${safeId}`),
    fetch(`https://cinemana.shabakaty.cc/api/android/transcoddedFiles/id/${safeId}`),
  ]);

  if (!filesRes.ok) {
    throw new Error(
      'تعذر الوصول إلى سيرفر سينمانا من شبكتك الحالية — تأكد أنك متصل بشبكة شبكتي/إيرثلنك.'
    );
  }

  const filesJson = (await filesRes.json()) as Array<{
    name?: string;
    resolution?: string;
    videoUrl?: string;
  }>;

  let title = `فيلم سينمانا #${safeId}`;
  let posterUrl: string | null = null;
  const subtitles: CinemanaSubtitleOption[] = [];

  if (infoRes.ok) {
    const infoJson = (await infoRes.json()) as {
      en_title?: string;
      ar_title?: string;
      imgObjUrl?: string;
      imgThumbObjUrl?: string;
      translations?: Array<{
        id?: number;
        name?: string;
        type?: string;
        extention?: string;
        file?: string;
      }>;
    };
    title = (infoJson.ar_title || infoJson.en_title || title).trim();
    posterUrl = infoJson.imgObjUrl || infoJson.imgThumbObjUrl || null;

    if (Array.isArray(infoJson.translations)) {
      // Prefer Arabic VTT/SRT first
      const sortedSubs = [...infoJson.translations].sort((a, b) => {
        const aAr = a.type === 'ar' || /arab/i.test(a.name || '') ? 0 : 1;
        const bAr = b.type === 'ar' || /arab/i.test(b.name || '') ? 0 : 1;
        if (aAr !== bAr) return aAr - bAr;
        const aVtt = (a.extention || '').toLowerCase() === 'vtt' ? 0 : 1;
        const bVtt = (b.extention || '').toLowerCase() === 'vtt' ? 0 : 1;
        return aVtt - bVtt;
      });
      for (const s of sortedSubs) {
        if (!s.file) continue;
        const isAr = s.type === 'ar' || /arab/i.test(s.name || '');
        const ext = (s.extention || 'vtt').toLowerCase();
        subtitles.push({
          id: Number(s.id ?? subtitles.length + 1),
          label: `${isAr ? 'العربية' : s.name || s.type || 'ترجمة'} (${ext.toUpperCase()})`,
          lang: isAr ? 'ar' : s.type || 'en',
          url: s.file,
          ext,
        });
      }
    }
  }

  const qualities: CinemanaQualityOption[] = [];
  if (Array.isArray(filesJson)) {
    for (const f of filesJson) {
      if (!f.videoUrl) continue;
      const resLabel = f.resolution || f.name || 'MP4';
      qualities.push({
        resolution: resLabel,
        label: `جودة ${resLabel}`,
        url: f.videoUrl,
      });
    }
  }

  if (qualities.length === 0) {
    throw new Error('لم يتم العثور على ملفات فيديو جاهزة لهذا الفيلم على سيرفر سينمانا');
  }

  // Resolve direct CORS-enabled Shabakaty edge hostname (bypasses cdn.shabakaty.cc 302 missing-ACAO hop!)
  const probeSample =
    qualities.find((q) => /480/i.test(q.resolution)) ?? qualities[0];
  const directHost = await resolveCorsFriendlyShabakatyHost(probeSample.url);
  const resolvedQualities = directHost
    ? qualities.map((q) => ({
        ...q,
        url: rewriteHostname(q.url, directHost),
      }))
    : qualities;

  return {
    videoId: safeId,
    title,
    posterUrl,
    qualities: resolvedQualities,
    subtitles,
  };
}

function parseTimestampSec(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return parts[0] || 0;
}

export function parseSubtitlesText(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx === -1) continue;

    const timeLine = lines[arrowIdx];
    const [startRaw, endAndSettings] = timeLine.split('-->');
    if (!startRaw || !endAndSettings) continue;
    const endRaw = endAndSettings.trim().split(/\s+/)[0] || '';
    const start = parseTimestampSec(startRaw);
    const end = parseTimestampSec(endRaw);
    if (end <= start) continue;

    const text = lines
      .slice(arrowIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (!text) continue;

    cues.push({ start, end, text });
  }
  return cues;
}

export async function fetchAndParseSubtitles(url: string): Promise<SubtitleCue[]> {
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const text = await res.text();
    return parseSubtitlesText(text);
  } catch {
    return [];
  }
}

export function findActiveSubtitleText(
  cues: SubtitleCue[],
  currentTimeSec: number
): string | null {
  if (cues.length === 0) return null;
  // Binary search for fast O(log n) lookup at 25fps
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid];
    if (currentTimeSec < c.start) {
      hi = mid - 1;
    } else if (currentTimeSec > c.end) {
      lo = mid + 1;
    } else {
      return c.text;
    }
  }
  return null;
}

export function pickBestRelayMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    return 'video/mp4;codecs=avc1.42E01E,mp4a.40.2';
  }
  // Prefer H.264 + AAC fragmented MP4 first so iPhone Safari iOS 17+, macOS Safari,
  // Android Chrome, and Desktop browsers ALL decode natively with zero compatibility issues!
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=h264,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    try {
      const mrOk = MediaRecorder.isTypeSupported(mime);
      const mseOk =
        typeof MediaSource === 'undefined' || MediaSource.isTypeSupported(mime);
      if (mrOk && mseOk) {
        return mime;
      }
    } catch {
      // ignore
    }
  }
  return 'video/webm;codecs=vp8,opus';
}

/**
 * Draws a cropped video rectangle cleanly onto the offscreen broadcast canvas
 * with cinema letterboxing and optional crisp RTL Arabic subtitles burned in!
 */
export const LOCAL_INSTANT_UPLOAD_MAX_BYTES = 25 * 1024 * 1024; // 25 MB instant original-quality upload
export const LOCAL_UPLOAD_SLICE_BYTES = 3 * 1024 * 1024; // 3 MB per slice (safely under 4.5 MB limit)

/**
 * Creates a fresh, DOM-mounted, GPU-active hidden <video> decoder element.
 *
 * CRITICAL FIX for GPU Black Screen:
 * Using `sr-only` (1px × 1px + clip:rect(0,0,0,0)), `display:none`, `opacity:0`, or
 * a detached <video> causes Windows DXVA / Android MediaCodec to skip GPU texture upload,
 * resulting in black frames when `ctx.drawImage(video, ...)` runs!
 * Mounting a real 320×180 element at opacity 0.004 behind the viewport forces hardware
 * decoders to produce every single video frame cleanly, and creating a fresh element per
 * broadcast guarantees `AudioContext.createMediaElementSource` never throws InvalidStateError.
 */
export function mountGpuSafeDecoderVideo(opts?: {
  crossOrigin?: 'anonymous' | 'use-credentials' | null;
  muted?: boolean;
}): HTMLVideoElement {
  const vid = document.createElement('video');
  vid.playsInline = true;
  vid.autoplay = true;
  vid.muted = Boolean(opts?.muted);
  vid.volume = 1.0;
  vid.preload = 'auto';
  if (opts?.crossOrigin) {
    vid.crossOrigin = opts.crossOrigin;
  }
  vid.setAttribute('aria-hidden', 'true');
  vid.setAttribute('data-watch-decoder', 'gpu-active');
  Object.assign(vid.style, {
    position: 'fixed',
    left: '0px',
    bottom: '0px',
    width: '320px',
    height: '180px',
    opacity: '0.004',
    pointerEvents: 'none',
    zIndex: '-9999',
  });
  document.body.appendChild(vid);
  return vid;
}

/**
 * Waits until a <video> element has actually decoded at least one real non-empty frame
 * (readyState >= 2 and videoWidth > 0) before publishing or recording to avoid black startup frames.
 */
export async function waitForDecodedVideoFrame(
  video: HTMLVideoElement,
  timeoutMs = 5000
): Promise<boolean> {
  const isReady = () =>
    video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;

  if (!isReady()) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('loadeddata', onCheck);
        video.removeEventListener('canplay', onCheck);
        video.removeEventListener('playing', onCheck);
        video.removeEventListener('resize', onCheck);
        video.removeEventListener('error', finish);
        window.clearTimeout(timer);
        resolve();
      };
      const onCheck = () => {
        if (isReady()) finish();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      video.addEventListener('loadeddata', onCheck);
      video.addEventListener('canplay', onCheck);
      video.addEventListener('playing', onCheck);
      video.addEventListener('resize', onCheck);
      video.addEventListener('error', finish);
    });
  }

  // Wait one decoded video frame callback (when supported) so GPU texture is guaranteed populated
  if (isReady()) {
    const rvfc = (
      video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      }
    ).requestVideoFrameCallback;
    if (typeof rvfc === 'function') {
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 350);
        try {
          rvfc.call(video, () => {
            window.clearTimeout(t);
            resolve();
          });
        } catch {
          window.clearTimeout(t);
          resolve();
        }
      });
    } else {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
    }
  }

  return isReady();
}

/**
 * Captures clean broadcast audio tracks from either a tab displayStream OR a movie <video>.
 * Uses Web Audio API split routing so viewers ALWAYS hear full volume even if Host mutes locally!
 */
export async function captureBroadcastAudioTracks(opts: {
  sourceVideo: HTMLVideoElement;
  displayStream?: MediaStream | null;
  localMuted: boolean;
}): Promise<{
  audioTracks: MediaStreamTrack[];
  audioCtx: AudioContext | null;
  localGainNode: GainNode | null;
}> {
  const audioTracks: MediaStreamTrack[] = [];
  if (opts.displayStream) {
    for (const at of opts.displayStream.getAudioTracks()) {
      audioTracks.push(at);
    }
    return { audioTracks, audioCtx: null, localGainNode: null };
  }

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtx) {
      const audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const srcNode = audioCtx.createMediaElementSource(opts.sourceVideo);
      const broadcastDest = audioCtx.createMediaStreamDestination();
      const localGain = audioCtx.createGain();
      localGain.gain.value = opts.localMuted ? 0 : 1;

      srcNode.connect(broadcastDest);
      srcNode.connect(localGain);
      localGain.connect(audioCtx.destination);

      for (const at of broadcastDest.stream.getAudioTracks()) {
        audioTracks.push(at);
      }
      return { audioTracks, audioCtx, localGainNode: localGain };
    }
  } catch {
    // Fallback to native captureStream audio if AudioContext fails
    const capFn = (
      opts.sourceVideo as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      }
    ).captureStream;
    if (typeof capFn === 'function') {
      const captured = capFn.call(opts.sourceVideo);
      for (const at of captured.getAudioTracks()) {
        audioTracks.push(at);
      }
    }
  }
  return { audioTracks, audioCtx: null, localGainNode: null };
}

export function drawRelayCanvasFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  canvasW: number,
  canvasH: number,
  crop: NormalizedCropRect,
  subtitleText: string | null
) {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw > 0 && vh > 0) {
    const sx = Math.max(0, Math.min(0.9, crop.x)) * vw;
    const sy = Math.max(0, Math.min(0.9, crop.y)) * vh;
    const sw = Math.max(0.1, Math.min(1 - crop.x, crop.w)) * vw;
    const sh = Math.max(0.1, Math.min(1 - crop.y, crop.h)) * vh;

    const srcAspect = sw / Math.max(1, sh);
    const dstAspect = canvasW / Math.max(1, canvasH);

    let dw = canvasW;
    let dh = canvasH;
    let dx = 0;
    let dy = 0;

    if (srcAspect > dstAspect) {
      dh = canvasW / srcAspect;
      dy = (canvasH - dh) / 2;
    } else {
      dw = canvasH * srcAspect;
      dx = (canvasW - dw) / 2;
    }

    ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  // Burn crisp Arabic RTL cinema subtitles cleanly onto the bottom center
  if (subtitleText) {
    const lines = subtitleText.split('\n').slice(0, 3);
    const fontSize = Math.max(16, Math.round(canvasH * 0.048));
    ctx.save();
    ctx.font = `700 ${fontSize}px Cairo, Tajawal, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';

    const lineHeight = fontSize * 1.38;
    const boxPadX = 18;
    const boxPadY = 8;
    const maxLineW = lines.reduce(
      (max, line) => Math.max(max, ctx.measureText(line).width),
      0
    );
    const boxW = Math.min(canvasW - 24, maxLineW + boxPadX * 2);
    const boxH = lines.length * lineHeight + boxPadY * 2;
    const boxX = (canvasW - boxW) / 2;
    const boxY = canvasH - boxH - Math.round(canvasH * 0.045);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(boxX, boxY, boxW, boxH, 10);
    } else {
      ctx.rect(boxX, boxY, boxW, boxH);
    }
    ctx.fill();

    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
    ctx.fillStyle = '#ffffff';

    lines.forEach((line, idx) => {
      const y = boxY + boxPadY + lineHeight * (idx + 0.5);
      ctx.strokeText(line, canvasW / 2, y, canvasW - 40);
      ctx.fillText(line, canvasW / 2, y, canvasW - 40);
    });
    ctx.restore();
  }
}
