export type NickGradientKey =
  | 'gold_royal'
  | 'violet_aurora'
  | 'emerald_sky'
  | 'ruby_fire'
  | 'ocean_pearl'
  | 'sunset_crown';

export interface NickGradientPreset {
  key: NickGradientKey;
  labelAr: string;
  descriptionAr: string;
  className: string;
  previewGradient: string;
  emoji: string;
}

export const NICK_GRADIENT_PRESETS: readonly NickGradientPreset[] = [
  {
    key: 'gold_royal',
    labelAr: 'الذهبي السلطاني',
    descriptionAr: 'تدرّج ذهبي ملكي لامع ومتحرك بفخامة',
    className: 'alsultan-nick-grad alsultan-nick-grad-gold',
    previewGradient: 'linear-gradient(90deg, #f59e0b, #fde047, #d97706, #fef08a, #f59e0b)',
    emoji: '👑',
  },
  {
    key: 'violet_aurora',
    labelAr: 'الشفق البنفسجي',
    descriptionAr: 'تدرّج أرجواني ووردي فاخر بحركة ناعمة',
    className: 'alsultan-nick-grad alsultan-nick-grad-violet',
    previewGradient: 'linear-gradient(90deg, #a855f7, #ec4899, #6366f1, #f472b6, #a855f7)',
    emoji: '🔮',
  },
  {
    key: 'emerald_sky',
    labelAr: 'الزمرد السماوي',
    descriptionAr: 'بريق زمردي وسماوي هادئ ومميز',
    className: 'alsultan-nick-grad alsultan-nick-grad-emerald',
    previewGradient: 'linear-gradient(90deg, #10b981, #06b6d4, #38bdf8, #34d399, #10b981)',
    emoji: '💎',
  },
  {
    key: 'ruby_fire',
    labelAr: 'الياقوت المشتعل',
    descriptionAr: 'توهج أحمر ياقوتي وبرتقالي فخم',
    className: 'alsultan-nick-grad alsultan-nick-grad-ruby',
    previewGradient: 'linear-gradient(90deg, #e11d48, #f97316, #fb7185, #facc15, #e11d48)',
    emoji: '🔥',
  },
  {
    key: 'ocean_pearl',
    labelAr: 'لؤلؤ المحيط',
    descriptionAr: 'موجة زرقاء سماوية وفضية أنيقة',
    className: 'alsultan-nick-grad alsultan-nick-grad-ocean',
    previewGradient: 'linear-gradient(90deg, #2563eb, #38bdf8, #a5f3fc, #6366f1, #2563eb)',
    emoji: '🌊',
  },
  {
    key: 'sunset_crown',
    labelAr: 'تاج الغروب',
    descriptionAr: 'مزيج وردي وذهبي وأرجواني دافئ',
    className: 'alsultan-nick-grad alsultan-nick-grad-sunset',
    previewGradient: 'linear-gradient(90deg, #ec4899, #f59e0b, #a855f7, #fb7185, #ec4899)',
    emoji: '✨',
  },
] as const;

const GRADIENT_MAP = new Map<string, NickGradientPreset>(
  NICK_GRADIENT_PRESETS.map((p) => [p.key, p])
);

export function normalizeNickGradient(raw: unknown): NickGradientKey | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return GRADIENT_MAP.has(trimmed) ? (trimmed as NickGradientKey) : null;
}

export function getNickGradientPreset(raw: string | null | undefined): NickGradientPreset | null {
  if (!raw) return null;
  return GRADIENT_MAP.get(raw.trim().toLowerCase()) ?? null;
}

export function getNickGradientClass(raw: string | null | undefined): string {
  return getNickGradientPreset(raw)?.className ?? '';
}
