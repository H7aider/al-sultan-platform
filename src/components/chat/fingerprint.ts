'use client';

const FP_STORAGE_KEY = 'alsultan_fp_v1';

export function getOrCreateDeviceFingerprint(): string {
  if (typeof window === 'undefined') {
    return 'ssr_client';
  }
  try {
    const existing = window.localStorage.getItem(FP_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    const fp = `fp_${randomPart}`.slice(0, 48);
    window.localStorage.setItem(FP_STORAGE_KEY, fp);
    return fp;
  } catch {
    return 'fp_fallback_browser';
  }
}

export function buildTenantFetchHeaders(
  extra?: Record<string, string>
): Record<string, string> {
  return {
    'x-device-fingerprint': getOrCreateDeviceFingerprint(),
    ...(extra ?? {}),
  };
}
