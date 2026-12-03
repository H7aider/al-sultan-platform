export interface BoundedDurationOptions {
  min: number;
  max: number;
  allowNull?: boolean;
  allowZero?: boolean;
  defaultValue?: number | null;
  labelAr?: string;
}

export type BoundedDurationResult =
  | { ok: true; value: number | null }
  | { ok: false; code: 'INVALID_DURATION'; error: string };

export function parseBoundedDuration(
  raw: unknown,
  opts: BoundedDurationOptions
): BoundedDurationResult {
  const label = opts.labelAr ?? 'المدة';

  if (raw === undefined) {
    return {
      ok: true,
      value: opts.defaultValue !== undefined ? opts.defaultValue : null,
    };
  }

  if (raw === null || raw === '') {
    if (opts.allowNull) {
      return { ok: true, value: null };
    }
    return {
      ok: false,
      code: 'INVALID_DURATION',
      error: `${label} يجب أن تكون رقماً صالحاً بين ${opts.min} و ${opts.max}`,
    };
  }

  if (typeof raw === 'boolean' || typeof raw === 'object') {
    return {
      ok: false,
      code: 'INVALID_DURATION',
      error: `${label} يجب أن تكون رقماً صالحاً بين ${opts.min} و ${opts.max}`,
    };
  }

  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());

  if (num === 0 && opts.allowZero) {
    return { ok: true, value: 0 };
  }

  if (!Number.isFinite(num) || num < opts.min || num > opts.max) {
    return {
      ok: false,
      code: 'INVALID_DURATION',
      error: `${label} يجب أن تكون بين ${opts.min} و ${opts.max}`,
    };
  }

  return { ok: true, value: Math.trunc(num) };
}

export function buildFutureDateFromDuration(
  amount: number | null,
  unitMs: number
): Date | null {
  if (amount === null || amount <= 0) return null;
  const ts = Date.now() + amount * unitMs;
  if (!Number.isFinite(ts)) return null;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}
