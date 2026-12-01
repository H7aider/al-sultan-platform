import { NextResponse } from 'next/server';
import { jsonError } from './http';

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse };

export function validationFail(
  error: string,
  details?: Record<string, string>
): { ok: false; response: NextResponse } {
  return {
    ok: false,
    response: jsonError(400, 'VALIDATION_ERROR', error, details),
  };
}

export async function parseJsonBody(
  req: Request,
  opts?: { allowEmpty?: boolean }
): Promise<ValidationResult<Record<string, unknown>>> {
  const text = await req.text();
  if (!text.trim()) {
    if (opts?.allowEmpty) {
      return { ok: true, data: {} };
    }
    return {
      ok: false,
      response: jsonError(400, 'INVALID_JSON', 'جسم الطلب JSON مطلوب'),
    };
  }

  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        response: jsonError(400, 'INVALID_JSON', 'يجب أن يكون الطلب كائن JSON صالحاً'),
      };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: jsonError(400, 'INVALID_JSON', 'صيغة JSON غير صالحة'),
    };
  }
}

const USERNAME_RE = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const RESERVED_SLUGS = new Set([
  'api',
  'platform',
  'admin',
  'login',
  'register',
  'logout',
  'static',
  'assets',
  '_next',
  'c',
  't',
  'favicon',
  'robots',
  'sitemap',
  'health',
  'status',
]);

export function validateUsername(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return validationFail('اسم المستخدم مطلوب', { username: 'required' });
  }
  const normalized = raw.trim().toLowerCase();
  if (!USERNAME_RE.test(normalized)) {
    return validationFail(
      'اسم المستخدم يجب أن يكون من 3 إلى 32 حرفاً إنجليزياً أو رقماً ويبدأ بحرف أو رقم (يسمح بـ _ . -)',
      { username: 'invalid_format' }
    );
  }
  return { ok: true, data: normalized };
}

export function validateDisplayName(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return validationFail('الاسم الظاهر مطلوب', { displayName: 'required' });
  }
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > 80) {
    return validationFail('الاسم الظاهر يجب أن يكون بين حرفين و 80 حرفاً', {
      displayName: 'length',
    });
  }
  return { ok: true, data: trimmed };
}

export function validateEmail(raw: unknown): ValidationResult<string | null> {
  if (raw === undefined || raw === null) {
    return { ok: true, data: null };
  }
  if (typeof raw !== 'string') {
    return validationFail('صيغة البريد الإلكتروني غير صالحة', { email: 'invalid_type' });
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { ok: true, data: null };
  }
  if (trimmed.length > 191 || !EMAIL_RE.test(trimmed)) {
    return validationFail('يرجى إدخال بريد إلكتروني صحيح', { email: 'invalid_format' });
  }
  return { ok: true, data: trimmed };
}

export function validatePassword(
  raw: unknown,
  opts?: { minLength?: number }
): ValidationResult<string> {
  const minLength = opts?.minLength ?? 8;
  if (typeof raw !== 'string' || raw.length < minLength || raw.length > 128) {
    return validationFail(
      `كلمة المرور يجب أن تكون بين ${minLength} و 128 حرفاً`,
      { password: 'length' }
    );
  }
  return { ok: true, data: raw };
}

export function validateTenantSlug(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return validationFail('معرف رابط الشات (slug) مطلوب', { slug: 'required' });
  }
  const normalized = raw.trim().toLowerCase();
  if (
    !SLUG_RE.test(normalized) ||
    normalized.endsWith('-') ||
    normalized.includes('--')
  ) {
    return validationFail(
      'رابط الشات يجب أن يتكون من أحرف إنجليزية صغيرة وأرقام وشرطة (-) فقط بطول 2 إلى 63 حرفاً',
      { slug: 'invalid_format' }
    );
  }
  if (RESERVED_SLUGS.has(normalized)) {
    return validationFail('هذا الرابط محجوز للنظام، اختر معرفاً آخر', {
      slug: 'reserved',
    });
  }
  return { ok: true, data: normalized };
}

export function validateTenantName(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return validationFail('اسم الشات مطلوب', { name: 'required' });
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 120) {
    return validationFail('اسم الشات يجب أن يكون بين 3 و 120 حرفاً', {
      name: 'length',
    });
  }
  return { ok: true, data: trimmed };
}

export function validateRangeInt(
  raw: unknown,
  field: string,
  labelAr: string,
  min: number,
  max: number,
  defaultValue?: number
): ValidationResult<number> {
  if (raw === undefined || raw === null || raw === '') {
    if (defaultValue !== undefined) {
      return { ok: true, data: defaultValue };
    }
    return validationFail(`${labelAr} مطلوب`, { [field]: 'required' });
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    return validationFail(`${labelAr} يجب أن يكون عدداً صحيحاً بين ${min} و ${max}`, {
      [field]: 'out_of_range',
    });
  }
  return { ok: true, data: num };
}

export function parsePositiveIntId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

export const VALID_PLANS = ['starter', 'royal', 'sultan', 'enterprise'] as const;
export type TenantPlan = (typeof VALID_PLANS)[number];

export function validatePlan(raw: unknown, defaultPlan: TenantPlan = 'royal'): ValidationResult<TenantPlan> {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, data: defaultPlan };
  }
  if (typeof raw !== 'string' || !VALID_PLANS.includes(raw as TenantPlan)) {
    return validationFail('الباقة المختارة غير صالحة', { plan: 'invalid_value' });
  }
  return { ok: true, data: raw as TenantPlan };
}

export const THEME_PRESETS = {
  'royal-dark': {
    labelAr: 'السلطاني الذهبي',
    primaryColor: '#d97706',
    accentColor: '#6366f1',
    bgColor: '#0f172a',
  },
  'rose-banoota': {
    labelAr: 'وردي ليالي',
    primaryColor: '#e11d48',
    accentColor: '#8b5cf6',
    bgColor: '#1e1b2e',
  },
  'emerald-oasis': {
    labelAr: 'الواحة الزمردية',
    primaryColor: '#10b981',
    accentColor: '#06b6d4',
    bgColor: '#06201a',
  },
  'midnight-indigo': {
    labelAr: 'ليل ياقوتي',
    primaryColor: '#38bdf8',
    accentColor: '#818cf8',
    bgColor: '#090d1f',
  },
} as const;

export type ThemePresetKey = keyof typeof THEME_PRESETS;

export function validateThemePreset(
  raw: unknown
): ValidationResult<ThemePresetKey> {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, data: 'royal-dark' };
  }
  if (typeof raw !== 'string' || !(raw in THEME_PRESETS)) {
    return validationFail('ثيم الشات غير صالح', { themePreset: 'invalid_value' });
  }
  return { ok: true, data: raw as ThemePresetKey };
}

export function validateHexColor(
  raw: unknown,
  field: string,
  fallback: string
): ValidationResult<string> {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, data: fallback };
  }
  if (typeof raw !== 'string' || !HEX_COLOR_RE.test(raw.trim())) {
    return validationFail('رمز اللون يجب أن يكون بصيغة Hex مثل #d97706', {
      [field]: 'invalid_hex',
    });
  }
  return { ok: true, data: raw.trim().toLowerCase() };
}
