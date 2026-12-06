export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'AdminApiError';
  }
}

export async function adminFetch<T>(
  url: string,
  options?: RequestInit
): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && options?.body instanceof FormData;
  const headers = new Headers(options?.headers);
  if (!isFormData && options?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }

  if (!res.ok) {
    const message =
      typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error
        : `فشل الطلب (${res.status})`;
    const code = typeof data.code === 'string' ? data.code : 'REQUEST_FAILED';
    throw new AdminApiError(res.status, code, message);
  }

  return data as T;
}

export async function adminUploadMedia(
  slug: string,
  file: File,
  kind: string
): Promise<{ id: string; url: string; previewUrl?: string }> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('kind', kind);
  const res = await adminFetch<{
    media?: { id: string; url: string; previewUrl?: string };
    id?: string;
    url?: string;
  }>(`/api/t/${encodeURIComponent(slug)}/admin/media`, {
    method: 'POST',
    body: fd,
  });
  const id = res.media?.id ?? res.id;
  const url = res.media?.url ?? res.url ?? (id ? `/api/t/${slug}/media/${id}` : '');
  if (!id) {
    throw new AdminApiError(400, 'UPLOAD_FAILED', 'فشل رفع الصورة');
  }
  return { id, url, previewUrl: res.media?.previewUrl };
}

export function formatBytesAr(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 بايت';
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

export function formatDateAr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-SA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
