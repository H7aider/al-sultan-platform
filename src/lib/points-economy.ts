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
  // Unified Economy: Points -> Likes Exchange & Reactions & Star of the Day
  pointsToLikeEnabled: boolean;
  pointsPerPurchasedLike: number;
  maxPurchasedLikesPerDay: number;
  reactionPointsEnabled: boolean;
  pointsPerReaction: number;
  honorTop1Points: number;
  honorTop2Points: number;
  honorTop3Points: number;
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
  pointsToLikeEnabled: true,
  pointsPerPurchasedLike: 10,
  maxPurchasedLikesPerDay: 50,
  reactionPointsEnabled: true,
  pointsPerReaction: 1,
  honorTop1Points: 60,
  honorTop2Points: 40,
  honorTop3Points: 25,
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
    pointsToLikeEnabled:
      o.pointsToLikeEnabled !== undefined ? Boolean(o.pointsToLikeEnabled) : true,
    pointsPerPurchasedLike: clampInt(o.pointsPerPurchasedLike, 10, 1, 10000),
    maxPurchasedLikesPerDay: clampInt(o.maxPurchasedLikesPerDay, 50, 0, 10000),
    reactionPointsEnabled:
      o.reactionPointsEnabled !== undefined ? Boolean(o.reactionPointsEnabled) : true,
    pointsPerReaction: clampInt(o.pointsPerReaction, 1, 0, 100),
    honorTop1Points: clampInt(o.honorTop1Points, 60, 0, 10000),
    honorTop2Points: clampInt(o.honorTop2Points, 40, 0, 10000),
    honorTop3Points: clampInt(o.honorTop3Points, 25, 0, 10000),
  };
}

export type StoreEffectType =
  | 'frame'
  | 'nick_glow'
  | 'animated_gradient'
  | 'royal_entrance'
  | 'royal_entrance_sound'
  | 'room_applause'
  | 'room_ambiance'
  | 'vip_badge'
  | 'permission_pass'
  | 'char_boost'
  | 'name_gift';

export interface DefaultStoreItemSeed {
  keyName: string;
  nameAr: string;
  descriptionAr: string;
  iconEmoji: string;
  effectType: StoreEffectType;
  effectValue: string;
  pricePoints: number;
  durationHours: number; // 0 = instant consumable / permanent effect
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
    keyName: 'royal_sound_entrance',
    nameAr: 'دخول ملكي فاخر بإطار وصوت',
    descriptionAr: 'إطار ذهبي متوهج مع نغمة دخول ملكية راقية عند دخولك الغرف لمدة 72 ساعة',
    iconEmoji: '🎺',
    effectType: 'royal_entrance_sound',
    effectValue: 'royal_chime',
    pricePoints: 160,
    durationHours: 72,
    sortOrder: 6,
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
    sortOrder: 7,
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
    sortOrder: 8,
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
    sortOrder: 9,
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
    sortOrder: 10,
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
    sortOrder: 11,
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
    sortOrder: 12,
  },
  // Permission Unlock Passes & Character Limit Boosters
  {
    keyName: 'pass_mic_7d',
    nameAr: 'تذكرة فتح المايك الصوتي (7 أيام)',
    descriptionAr: 'تمنحك صلاحية الصعود على المايك فوراً لمدة 7 أيام حتى قبل بلوغ حد اللايكات',
    iconEmoji: '🎤',
    effectType: 'permission_pass',
    effectValue: 'mic',
    pricePoints: 120,
    durationHours: 168,
    sortOrder: 13,
  },
  {
    keyName: 'boost_chars_150',
    nameAr: 'باقة +150 حرف إضافي (7 أيام)',
    descriptionAr: 'ترفع الحد الأقصى للحروف +150 حرفاً إضافياً في العام والخاص والحائط واللحظات لمدة أسبوع',
    iconEmoji: '✍️',
    effectType: 'char_boost',
    effectValue: '150',
    pricePoints: 100,
    durationHours: 168,
    sortOrder: 14,
  },
  {
    keyName: 'pass_moments_7d',
    nameAr: 'تذكرة اللحظات والمعرض (7 أيام)',
    descriptionAr: 'تفتح لك نشر اللحظات والصور والتعليق على لحظات الأعضاء فوراً لمدة 7 أيام',
    iconEmoji: '📸',
    effectType: 'permission_pass',
    effectValue: 'moments,momentComment',
    pricePoints: 95,
    durationHours: 168,
    sortOrder: 15,
  },
  {
    keyName: 'pass_calls_pm_7d',
    nameAr: 'تذكرة الخاص والمكالمات (7 أيام)',
    descriptionAr: 'تفتح الرسائل الخاصة وإرسال الصور بالخاص والمكالمات الصوتية والفيديو لمدة 7 أيام',
    iconEmoji: '📞',
    effectType: 'permission_pass',
    effectValue: 'sendPm,pmImage,voiceCall,videoCall',
    pricePoints: 140,
    durationHours: 168,
    sortOrder: 16,
  },
  {
    keyName: 'pass_all_vip_3d',
    nameAr: 'بطاقة VIP الشاملة لفتح كل الصلاحيات (3 أيام)',
    descriptionAr: 'تفتح جميع الصلاحيات المقيّدة باللايكات فوراً لمدة 72 ساعة كاملة!',
    iconEmoji: '💎',
    effectType: 'permission_pass',
    effectValue: 'all_vip',
    pricePoints: 250,
    durationHours: 72,
    sortOrder: 17,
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
