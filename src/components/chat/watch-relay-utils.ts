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

  return {
    videoId: safeId,
    title,
    posterUrl,
    qualities,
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
    return 'video/webm;codecs=vp8,opus';
  }
  const candidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=h264,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // ignore
    }
  }
  return 'video/webm';
}

/**
 * Draws a cropped video rectangle cleanly onto the offscreen broadcast canvas
 * with cinema letterboxing and optional crisp RTL Arabic subtitles burned in!
 */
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
