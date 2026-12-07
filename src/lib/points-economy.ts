export interface PointsEconomyConfig {
  streakEnabled: boolean;
  storeEnabled: boolean;
  dailyCheckinPoints: number;
  streak7BonusPoints: number;
  dailyMissionPoints: number;
  wallPostPoints: number;
  wallLikePointsEnabled: boolean;
  pointsPerWallLike: number;
  memberLikePointsEnabled: boolean;
  pointsPerMemberLike: number;
  quizWinPoints: number;
}

export const DEFAULT_POINTS_ECONOMY: PointsEconomyConfig = {
  streakEnabled: true,
  storeEnabled: true,
  dailyCheckinPoints: 15,
  streak7BonusPoints: 50,
  dailyMissionPoints: 10,
  wallPostPoints: 5,
  wallLikePointsEnabled: true,
  pointsPerWallLike: 2,
  memberLikePointsEnabled: true,
  pointsPerMemberLike: 2,
  quizWinPoints: 50,
};

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function normalizePointsEconomy(raw: unknown): PointsEconomyConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_POINTS_ECONOMY };
  }
  const o = raw as Record<string, unknown>;
  return {
    streakEnabled: o.streakEnabled !== undefined ? Boolean(o.streakEnabled) : true,
    storeEnabled: o.storeEnabled !== undefined ? Boolean(o.storeEnabled) : true,
    dailyCheckinPoints: clampInt(o.dailyCheckinPoints, 15, 0, 5000),
    streak7BonusPoints: clampInt(o.streak7BonusPoints, 50, 0, 20_000),
    dailyMissionPoints: clampInt(o.dailyMissionPoints, 10, 0, 5000),
    wallPostPoints: clampInt(o.wallPostPoints, 5, 0, 1000),
    wallLikePointsEnabled:
      o.wallLikePointsEnabled !== undefined ? Boolean(o.wallLikePointsEnabled) : true,
    pointsPerWallLike: clampInt(o.pointsPerWallLike, 2, 0, 500),
    memberLikePointsEnabled:
      o.memberLikePointsEnabled !== undefined ? Boolean(o.memberLikePointsEnabled) : true,
    pointsPerMemberLike: clampInt(o.pointsPerMemberLike, 2, 0, 500),
    quizWinPoints: clampInt(o.quizWinPoints, 50, 0, 20_000),
  };
}

export type StoreEffectType =
  | 'frame'
  | 'nick_glow'
  | 'animated_gradient'
  | 'royal_entrance'
  | 'room_applause'
  | 'room_ambiance'
  | 'vip_badge';

export interface DefaultStoreItemSeed {
  keyName: string;
  nameAr: string;
  descriptionAr: string;
  iconEmoji: string;
  effectType: StoreEffectType;
  effectValue: string;
  pricePoints: number;
  durationHours: number; // 0 = instant consumable effect
  sortOrder: number;
}

export const DEFAULT_STORE_ITEMS: readonly DefaultStoreItemSeed[] = [
  {
    keyName: 'frame_gold',
    nameAr: 'إطار وهالة ذهبية ملكية',
    descriptionAr: 'يحيط بصورتك ورسائلك بهالة ذهبية فخمة لمدة 24 ساعة',
    iconEmoji: '👑',
    effectType: 'frame',
    effectValue: 'gold',
    pricePoints: 60,
    durationHours: 24,
    sortOrder: 1,
  },
  {
    keyName: 'frame_neon',
    nameAr: 'هالة نيون بنفسجية متوهجة',
    descriptionAr: 'توهج نيون بنفسجي ساحر حول صورتك واسمك لمدة 24 ساعة',
    iconEmoji: '🔮',
    effectType: 'frame',
    effectValue: 'neon',
    pricePoints: 75,
    durationHours: 24,
    sortOrder: 2,
  },
  {
    keyName: 'frame_rose',
    nameAr: 'إطار وردي رومانسي فاخر',
    descriptionAr: 'إطار وردي لامع يبرز حضورك في الغرفة والمتواجدين لمدة 24 ساعة',
    iconEmoji: '🌹',
    effectType: 'frame',
    effectValue: 'rose',
    pricePoints: 60,
    durationHours: 24,
    sortOrder: 3,
  },
  {
    keyName: 'nick_glow_rainbow',
    nameAr: 'توهج وزخرفة اسم ذهبي',
    descriptionAr: 'يجعل اسمك يلمع بتأثير متدرج فاخر في ساحة الدردشة لمدة 48 ساعة',
    iconEmoji: '✨',
    effectType: 'nick_glow',
    effectValue: '#f59e0b',
    pricePoints: 90,
    durationHours: 48,
    sortOrder: 4,
  },
  {
    keyName: 'royal_entrance_pass',
    nameAr: 'تصريح الدخول الملكي الساحر',
    descriptionAr: 'يُعلن دخولك لأي غرفة برسالة ملكية ذهبية مميزة لمدة 48 ساعة',
    iconEmoji: '🦁',
    effectType: 'royal_entrance',
    effectValue: 'royal',
    pricePoints: 120,
    durationHours: 48,
    sortOrder: 5,
  },
  {
    keyName: 'room_applause_blast',
    nameAr: 'موجة تصفيق واحتفال للغرفة',
    descriptionAr: 'مؤثر صوتي وبصري فوري يطلق احتفالاً وتصفيقاً جماعياً لكل المتواجدين في غرفتك',
    iconEmoji: '👏',
    effectType: 'room_applause',
    effectValue: 'applause',
    pricePoints: 40,
    durationHours: 0,
    sortOrder: 6,
  },
  {
    keyName: 'room_roses_ambiance',
    nameAr: 'أمطار الورد والنجوم في الغرفة',
    descriptionAr: 'ينثر بتلات الورد المتساقطة الساحرة في غرفتك الحالية فوراً لجميع الأعضاء',
    iconEmoji: '🌸',
    effectType: 'room_ambiance',
    effectValue: 'roses',
    pricePoints: 55,
    durationHours: 0,
    sortOrder: 7,
  },
  {
    keyName: 'loyalty_champion_badge',
    nameAr: 'شارة نجم التميّز والولاء',
    descriptionAr: 'شارة حصرية تزين ملفك واسمك وتمنحك تميز VIP لمدة 72 ساعة',
    iconEmoji: '🏆',
    effectType: 'vip_badge',
    effectValue: 'نجم التميز',
    pricePoints: 150,
    durationHours: 72,
    sortOrder: 8,
  },
  {
    keyName: 'gradient_gold_royal',
    nameAr: 'اسم متدرج متحرك — الذهبي السلطاني',
    descriptionAr: 'تدرّج لوني ذهبي ملكي متحرك بفخامة وأناقة لاسمك في الشات والمتواجدين لمدة 72 ساعة',
    iconEmoji: '👑',
    effectType: 'animated_gradient',
    effectValue: 'gold_royal',
    pricePoints: 110,
    durationHours: 72,
    sortOrder: 9,
  },
  {
    keyName: 'gradient_violet_aurora',
    nameAr: 'اسم متدرج متحرك — الشفق البنفسجي',
    descriptionAr: 'تدرّج لوني أرجواني ووردي متحرك ناعم يميّز اسمك في كل مكان لمدة 72 ساعة',
    iconEmoji: '🔮',
    effectType: 'animated_gradient',
    effectValue: 'violet_aurora',
    pricePoints: 110,
    durationHours: 72,
    sortOrder: 10,
  },
  {
    keyName: 'gradient_ruby_fire',
    nameAr: 'اسم متدرج متحرك — الياقوت المشتعل',
    descriptionAr: 'تدرّج ياقوتي وذهبي متوهج ومتحرك يبرز حضورك في الغرف لمدة 72 ساعة',
    iconEmoji: '🔥',
    effectType: 'animated_gradient',
    effectValue: 'ruby_fire',
    pricePoints: 110,
    durationHours: 72,
    sortOrder: 11,
  },
] as const;

export interface DailyMissionStatus {
  key: 'checkin' | 'messages_5' | 'give_like' | 'wall_post';
  labelAr: string;
  progress: number;
  target: number;
  rewardPoints: number;
  completed: boolean;
  claimed: boolean;
}
