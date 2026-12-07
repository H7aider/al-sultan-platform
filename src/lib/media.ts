import crypto from 'node:crypto';
import { normalizeSlug, type TenantScope } from './tenant-dal';

export const MAX_MEDIA_BYTES = 2 * 1024 * 1024; // 2 MiB image hard cap
export const MAX_VIDEO_MEDIA_BYTES = 4 * 1024 * 1024; // 4 MiB short video cap (Vercel safe)

export type AllowedMimeType =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp'
  | 'image/gif'
  | 'video/mp4'
  | 'video/webm';

export type MediaKind =
  | 'avatar'
  | 'cover'
  | 'banner'
  | 'chat'
  | 'wall'
  | 'room'
  | 'logo'
  | 'gift'
  | 'smiley'
  | 'announcement'
  | 'moment';

export class MediaError extends Error {
  constructor(
    public readonly status: 400 | 413 | 415,
    public readonly code:
      | 'EMPTY_FILE'
      | 'FILE_TOO_LARGE'
      | 'UNSUPPORTED_MEDIA_TYPE',
    message: string
  ) {
    super(message);
    this.name = 'MediaError';
  }
}

export function detectImageMimeType(bytes: Uint8Array): AllowedMimeType | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }

  // GIF87a or GIF89a
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  // WEBP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function detectVideoMimeType(bytes: Uint8Array): 'video/mp4' | 'video/webm' | null {
  // MP4 / MOV ISO BMFF: bytes[4..7] === 'ftyp'
  if (
    bytes.byteLength >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return 'video/mp4';
  }
  // WebM / Matroska EBML header: 1A 45 DF A3
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return 'video/webm';
  }
  return null;
}

export function validateMediaUpload(
  input: Buffer | Uint8Array,
  opts?: { allowVideo?: boolean }
): {
  mimeType: AllowedMimeType;
  sizeBytes: number;
  buffer: Buffer;
  mediaCategory: 'image' | 'video';
} {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.byteLength === 0) {
    throw new MediaError(400, 'EMPTY_FILE', 'الملف المرفوع فارغ');
  }
  const imgMime = detectImageMimeType(buffer);
  if (imgMime) {
    if (buffer.byteLength > MAX_MEDIA_BYTES) {
      throw new MediaError(
        413,
        'FILE_TOO_LARGE',
        'حجم الصورة يتجاوز الحد الأقصى المسموح (2 ميغابايت)'
      );
    }
    return {
      mimeType: imgMime,
      sizeBytes: buffer.byteLength,
      buffer,
      mediaCategory: 'image',
    };
  }
  if (opts?.allowVideo) {
    const vidMime = detectVideoMimeType(buffer);
    if (vidMime) {
      if (buffer.byteLength > MAX_VIDEO_MEDIA_BYTES) {
        throw new MediaError(
          413,
          'FILE_TOO_LARGE',
          'حجم الفيديو يتجاوز الحد الأقصى المسموح للحظات (4 ميغابايت)'
        );
      }
      return {
        mimeType: vidMime,
        sizeBytes: buffer.byteLength,
        buffer,
        mediaCategory: 'video',
      };
    }
  }
  throw new MediaError(
    415,
    'UNSUPPORTED_MEDIA_TYPE',
    opts?.allowVideo
      ? 'صيغة الملف غير مدعومة (المسموح: PNG, JPEG, WEBP, GIF أو فيديو MP4 / WebM)'
      : 'صيغة الملف غير مدعومة (المسموح فقط: PNG, JPEG, WEBP, GIF)'
  );
}

export async function uploadTenantMedia(
  scope: TenantScope,
  slug: string,
  params: {
    uploaderMemberId: number | null;
    kind: MediaKind;
    bytes: Buffer | Uint8Array;
  }
): Promise<{
  id: string;
  mimeType: AllowedMimeType;
  sizeBytes: number;
  url: string;
}> {
  const validated = validateMediaUpload(params.bytes);
  const id = crypto.randomUUID();
  const normalizedSlug = normalizeSlug(slug);

  await scope.insertMedia({
    id,
    uploaderMemberId: params.uploaderMemberId,
    kind: params.kind,
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
    data: validated.buffer,
  });

  return {
    id,
    mimeType: validated.mimeType,
    sizeBytes: validated.sizeBytes,
    url: `/api/t/${normalizedSlug}/media/${id}`,
  };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function fetchTenantMedia(scope: TenantScope, mediaId: string) {
  if (!UUID_RE.test(mediaId.trim())) {
    return null;
  }
  return scope.getMediaById(mediaId.trim().toLowerCase());
}

export function buildMediaResponseHeaders(
  mimeType: string,
  sizeBytes: number
): Record<string, string> {
  return {
    'Content-Type': mimeType,
    'Content-Length': String(sizeBytes),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'public, max-age=31536000, immutable',
  };
}
