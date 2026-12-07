'use client';

import type { MediaKind } from '@/lib/media';
import { buildTenantFetchHeaders } from './fingerprint';

const MAX_CLIENT_BYTES = 1_800_000;
const MAX_DIMENSION = 1280;

export async function prepareImageForUpload(file: File): Promise<Blob> {
  if (!file || file.size === 0) {
    throw new Error('الملف المحدد فارغ');
  }

  // Keep animated GIFs intact (do not strip frames through canvas)
  if (file.type === 'image/gif') {
    if (file.size > 2 * 1024 * 1024) {
      throw new Error('حجم صورة GIF يتجاوز الحد الأقصى (2 ميغابايت)');
    }
    return file;
  }

  // If already small enough and valid raster image, send directly
  if (
    file.size <= MAX_CLIENT_BYTES &&
    (file.type === 'image/png' ||
      file.type === 'image/jpeg' ||
      file.type === 'image/webp')
  ) {
    return file;
  }

  // Compress/resize via HTMLCanvasElement
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('الصورة غير صالحة أو تالفة'));
    el.src = dataUrl;
  });

  const scale = Math.min(
    1,
    MAX_DIMENSION / Math.max(img.width || 1, img.height || 1)
  );
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return file;
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const outputMime =
    file.type === 'image/png' && file.size < 900_000 ? 'image/png' : 'image/jpeg';

  for (const quality of [0.85, 0.72, 0.58]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputMime, quality)
    );
    if (blob && blob.size <= MAX_CLIENT_BYTES) {
      return blob;
    }
  }

  const fallbackBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.5)
  );
  if (!fallbackBlob) {
    throw new Error('تعذر ضغط الصورة');
  }
  return fallbackBlob;
}

export async function uploadTenantMediaClient(
  slug: string,
  kind: MediaKind,
  file: File
): Promise<{
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
}> {
  let fileToSend: File;
  if (kind === 'moment' && file.type.startsWith('video/')) {
    if (file.size === 0) {
      throw new Error('ملف الفيديو المحدد فارغ');
    }
    if (file.size > 4 * 1024 * 1024) {
      throw new Error('حجم الفيديو يتجاوز الحد الأقصى للحظات (4 ميغابايت)');
    }
    fileToSend = file;
  } else {
    const prepared = await prepareImageForUpload(file);
    fileToSend =
      prepared instanceof File
        ? prepared
        : new File([prepared], file.name || 'image.jpg', {
            type: prepared.type || 'image/jpeg',
          });
  }
  const formData = new FormData();
  formData.append('file', fileToSend);
  formData.append('kind', kind);

  const res = await fetch(`/api/t/${encodeURIComponent(slug)}/media`, {
    method: 'POST',
    headers: buildTenantFetchHeaders(),
    body: formData,
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    id?: string;
    url?: string;
    mimeType?: string;
    sizeBytes?: number;
  };

  if (!res.ok || !data.id || !data.url) {
    throw new Error(data.error || 'فشل رفع الصورة');
  }

  return {
    id: data.id,
    url: data.url,
    mimeType: data.mimeType ?? 'image/jpeg',
    sizeBytes: data.sizeBytes ?? fileToSend.size,
  };
}
