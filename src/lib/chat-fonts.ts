export interface ChatFontOption {
  id: string;
  labelAr: string;
  cssFamily: string;
  sample: string;
}

export const CHAT_FONT_OPTIONS: readonly ChatFontOption[] = [
  {
    id: 'cairo',
    labelAr: 'القاهرة (Cairo)',
    cssFamily: 'var(--font-cairo), "Cairo", sans-serif',
    sample: 'أهلاً بك في الشات',
  },
  {
    id: 'tajawal',
    labelAr: 'تجوّل (Tajawal)',
    cssFamily: 'var(--font-tajawal), "Tajawal", sans-serif',
    sample: 'أهلاً بك في الشات',
  },
  {
    id: 'readex',
    labelAr: 'ريدكس (Readex Pro)',
    cssFamily: 'var(--font-readex), "Readex Pro", sans-serif',
    sample: 'أهلاً بك في الشات',
  },
  {
    id: 'changa',
    labelAr: 'تشانغا (Changa)',
    cssFamily: 'var(--font-changa), "Changa", sans-serif',
    sample: 'أهلاً بك في الشات',
  },
  {
    id: 'almarai',
    labelAr: 'المراعي (Almarai)',
    cssFamily: 'var(--font-almarai), "Almarai", sans-serif',
    sample: 'أهلاً بك في الشات',
  },
  {
    id: 'amiri',
    labelAr: 'أميري (Amiri نسخ)',
    cssFamily: 'var(--font-amiri), "Amiri", serif',
    sample: 'أهلاً بك في الشات',
  },
  {
    id: 'kufi',
    labelAr: 'كوفي (Noto Kufi)',
    cssFamily: 'var(--font-kufi), "Noto Kufi Arabic", sans-serif',
    sample: 'أهلاً بك في الشات',
  },
] as const;

export const DEFAULT_CHAT_FONT_ID = 'cairo';
export const DEFAULT_CHAT_FONT_SIZE = 14;
export const MIN_CHAT_FONT_SIZE = 11;
export const MAX_CHAT_FONT_SIZE = 22;

const FONT_MAP = new Map<string, ChatFontOption>(
  CHAT_FONT_OPTIONS.map((f) => [f.id, f])
);

export function normalizeChatFontId(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_CHAT_FONT_ID;
  const cleaned = raw.trim().toLowerCase();
  return FONT_MAP.has(cleaned) ? cleaned : DEFAULT_CHAT_FONT_ID;
}

export function normalizeChatFontSize(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_CHAT_FONT_SIZE;
  return Math.max(MIN_CHAT_FONT_SIZE, Math.min(MAX_CHAT_FONT_SIZE, Math.round(n)));
}

export function resolveChatFontCss(fontId: string | null | undefined): string {
  if (!fontId) return FONT_MAP.get(DEFAULT_CHAT_FONT_ID)!.cssFamily;
  return FONT_MAP.get(fontId)?.cssFamily ?? FONT_MAP.get(DEFAULT_CHAT_FONT_ID)!.cssFamily;
}
