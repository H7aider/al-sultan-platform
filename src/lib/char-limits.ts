export interface CharLimitTier {
  minLikes: number;
  publicChat: number;
  privateChat: number;
  wallPost: number;
  moment: number;
  comment: number;
  bio: number;
}

export interface CharLimitsConfig {
  enabled: boolean;
  staffUnlimited: boolean;
  tiers: CharLimitTier[];
}

export type CharLimitChannel =
  | 'publicChat'
  | 'privateChat'
  | 'wallPost'
  | 'moment'
  | 'comment'
  | 'bio';

export const CHAR_LIMIT_CHANNELS_META: ReadonlyArray<{
  key: CharLimitChannel;
  labelAr: string;
  shortAr: string;
  minAllowed: number;
  maxAllowed: number;
}> = [
  { key: 'publicChat', labelAr: 'الشات العام (الغرف)', shortAr: 'العام', minAllowed: 30, maxAllowed: 2000 },
  { key: 'privateChat', labelAr: 'الرسائل الخاصة', shortAr: 'الخاص', minAllowed: 30, maxAllowed: 3000 },
  { key: 'wallPost', labelAr: 'منشورات الحائط', shortAr: 'الحائط', minAllowed: 40, maxAllowed: 3000 },
  { key: 'moment', labelAr: 'لحظات البروفايل', shortAr: 'اللحظات', minAllowed: 30, maxAllowed: 1500 },
  { key: 'comment', labelAr: 'تعليقات الحائط واللحظات', shortAr: 'التعليقات', minAllowed: 20, maxAllowed: 800 },
  { key: 'bio', labelAr: 'الحالة الشخصية (البايو)', shortAr: 'الحالة', minAllowed: 20, maxAllowed: 255 },
] as const;

export const DEFAULT_CHAR_LIMIT_TIERS: readonly CharLimitTier[] = [
  {
    minLikes: 0,
    publicChat: 180,
    privateChat: 250,
    wallPost: 300,
    moment: 200,
    comment: 160,
    bio: 90,
  },
  {
    minLikes: 100,
    publicChat: 250,
    privateChat: 350,
    wallPost: 450,
    moment: 320,
    comment: 240,
    bio: 130,
  },
  {
    minLikes: 500,
    publicChat: 280,
    privateChat: 380,
    wallPost: 600,
    moment: 420,
    comment: 300,
    bio: 180,
  },
  {
    minLikes: 1000,
    publicChat: 320,
    privateChat: 450,
    wallPost: 900,
    moment: 600,
    comment: 400,
    bio: 250,
  },
];

export const DEFAULT_CHAR_LIMITS_CONFIG: CharLimitsConfig = {
  enabled: true,
  staffUnlimited: true,
  tiers: DEFAULT_CHAR_LIMIT_TIERS.map((t) => ({ ...t })),
};

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function normalizeCharLimitsConfig(raw: unknown): CharLimitsConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      enabled: DEFAULT_CHAR_LIMITS_CONFIG.enabled,
      staffUnlimited: DEFAULT_CHAR_LIMITS_CONFIG.staffUnlimited,
      tiers: DEFAULT_CHAR_LIMIT_TIERS.map((t) => ({ ...t })),
    };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = obj.enabled !== undefined ? Boolean(obj.enabled) : true;
  const staffUnlimited = obj.staffUnlimited !== undefined ? Boolean(obj.staffUnlimited) : true;

  const rawTiers = Array.isArray(obj.tiers) ? obj.tiers : [];
  const parsed: CharLimitTier[] = [];
  const seenLikes = new Set<number>();

  for (const item of rawTiers) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const t = item as Record<string, unknown>;
    const minLikes = clampInt(t.minLikes, 0, 0, 10_000_000);
    if (seenLikes.has(minLikes)) continue;
    seenLikes.add(minLikes);
    parsed.push({
      minLikes,
      publicChat: clampInt(t.publicChat, 180, 30, 2000),
      privateChat: clampInt(t.privateChat, 250, 30, 3000),
      wallPost: clampInt(t.wallPost, 300, 40, 3000),
      moment: clampInt(t.moment, 200, 30, 1500),
      comment: clampInt(t.comment, 160, 20, 800),
      bio: clampInt(t.bio, 90, 20, 255),
    });
  }

  if (parsed.length === 0) {
    return {
      enabled,
      staffUnlimited,
      tiers: DEFAULT_CHAR_LIMIT_TIERS.map((t) => ({ ...t })),
    };
  }

  parsed.sort((a, b) => a.minLikes - b.minLikes);
  if (parsed[0].minLikes > 0) {
    parsed.unshift({ ...DEFAULT_CHAR_LIMIT_TIERS[0] });
  }
  return {
    enabled,
    staffUnlimited,
    tiers: parsed.slice(0, 12),
  };
}

export interface ResolvedCharLimits {
  tierMinLikes: number;
  limits: Record<CharLimitChannel, number>;
  bonusChars: number;
  isUnlimited: boolean;
  nextTier: CharLimitTier | null;
}

const UNLIMITED_CHANNEL_CAPS: Record<CharLimitChannel, number> = {
  publicChat: 2000,
  privateChat: 3000,
  wallPost: 3000,
  moment: 1500,
  comment: 800,
  bio: 255,
};

export function resolveMemberCharLimits(params: {
  likesCount: number;
  isExempt: boolean;
  rawConfig: unknown;
  bonusChars?: number;
}): ResolvedCharLimits {
  const cfg = normalizeCharLimitsConfig(params.rawConfig);
  const bonus = Math.max(0, Math.min(1000, Math.trunc(params.bonusChars ?? 0)));

  if (!cfg.enabled || (params.isExempt && cfg.staffUnlimited)) {
    return {
      tierMinLikes: 0,
      limits: { ...UNLIMITED_CHANNEL_CAPS },
      bonusChars: bonus,
      isUnlimited: true,
      nextTier: null,
    };
  }

  const likes = Math.max(0, Math.trunc(params.likesCount));
  let active = cfg.tiers[0];
  let nextTier: CharLimitTier | null = null;

  for (let i = 0; i < cfg.tiers.length; i++) {
    const tier = cfg.tiers[i];
    if (likes >= tier.minLikes) {
      active = tier;
      nextTier = cfg.tiers[i + 1] ?? null;
    } else {
      if (!nextTier) nextTier = tier;
      break;
    }
  }

  return {
    tierMinLikes: active.minLikes,
    limits: {
      publicChat: Math.min(2000, active.publicChat + bonus),
      privateChat: Math.min(3000, active.privateChat + bonus),
      wallPost: Math.min(3000, active.wallPost + bonus),
      moment: Math.min(1500, active.moment + bonus),
      comment: Math.min(800, active.comment + bonus),
      bio: Math.min(255, active.bio + Math.trunc(bonus / 2)),
    },
    bonusChars: bonus,
    isUnlimited: false,
    nextTier,
  };
}

export function checkCharLimit(params: {
  text: string;
  channel: CharLimitChannel;
  likesCount: number;
  isExempt: boolean;
  rawConfig: unknown;
  bonusChars?: number;
}): { ok: true; maxChars: number } | { ok: false; maxChars: number; currentLen: number; error: string } {
  const resolved = resolveMemberCharLimits({
    likesCount: params.likesCount,
    isExempt: params.isExempt,
    rawConfig: params.rawConfig,
    bonusChars: params.bonusChars,
  });
  const maxChars = resolved.limits[params.channel];
  const currentLen = Array.from(params.text).length;
  if (currentLen <= maxChars) {
    return { ok: true, maxChars };
  }
  const chMeta = CHAR_LIMIT_CHANNELS_META.find((c) => c.key === params.channel);
  const chLabel = chMeta?.shortAr ?? 'هذا القسم';
  const nextHint = resolved.nextTier
    ? ` — اجمع ${resolved.nextTier.minLikes} لايك لرفعه إلى ${resolved.nextTier[params.channel]} حرف، أو اشترِ باقة الحروف من المتجر!`
    : '';
  return {
    ok: false,
    maxChars,
    currentLen,
    error: `تجاوزت الحد الأقصى للحروف في ${chLabel} (${maxChars} حرف — نصك ${currentLen} حرف)${nextHint}`,
  };
}
