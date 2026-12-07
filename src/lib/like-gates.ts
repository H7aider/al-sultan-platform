import { hasPermission, type PermissionActor } from './permissions';

export type LikeGatedFeatureKey =
  | 'mic'
  | 'avatar'
  | 'profileEdit'
  | 'nickChange'
  | 'voiceCall'
  | 'videoCall'
  | 'sendAlert'
  | 'sendPm'
  | 'pmImage'
  | 'wallPost'
  | 'chatImage'
  | 'watchParty'
  | 'moments'
  | 'momentComment'
  | 'animatedGradient'
  | 'voiceNote'
  | 'youtubeEmbed'
  | 'reactions';

export type LikeRequirementsConfig = Record<LikeGatedFeatureKey, number>;

export const DEFAULT_LIKE_REQUIREMENTS: LikeRequirementsConfig = {
  mic: 0,
  avatar: 0,
  profileEdit: 0,
  nickChange: 0,
  voiceCall: 0,
  videoCall: 0,
  sendAlert: 0,
  sendPm: 0,
  pmImage: 0,
  wallPost: 0,
  chatImage: 0,
  watchParty: 0,
  moments: 0,
  momentComment: 0,
  animatedGradient: 0,
  voiceNote: 0,
  youtubeEmbed: 0,
  reactions: 0,
};

export const LIKE_GATED_FEATURES_META: ReadonlyArray<{
  key: LikeGatedFeatureKey;
  labelAr: string;
  hintAr: string;
  categoryAr: string;
}> = [
  {
    key: 'mic',
    labelAr: 'الصعود على المايك الصوتي',
    hintAr: 'استخدام المايك في الغرف العامة',
    categoryAr: 'الصوتيات والبث',
  },
  {
    key: 'voiceCall',
    labelAr: 'إجراء اتصال صوتي خاص',
    hintAr: 'مكالمة صوتية فردية بين عضوين',
    categoryAr: 'الصوتيات والبث',
  },
  {
    key: 'videoCall',
    labelAr: 'إجراء مكالمة فيديو خاصة',
    hintAr: 'مكالمة كاميرا وفيديو فردية',
    categoryAr: 'الصوتيات والبث',
  },
  {
    key: 'watchParty',
    labelAr: 'جلسة المشاهدة المشتركة',
    hintAr: 'مشاركة الفيديوهات أو البث المباشر',
    categoryAr: 'الصوتيات والبث',
  },
  {
    key: 'avatar',
    labelAr: 'رفع أو تغيير الصورة الشخصية',
    hintAr: 'الحد الأدنى لرفع صورة بروفايل',
    categoryAr: 'الملف الشخصي واللحظات',
  },
  {
    key: 'profileEdit',
    labelAr: 'تعديل الحالة والألوان والخط',
    hintAr: 'تعديل الحالة الشخصية وتنسيق الرسائل',
    categoryAr: 'الملف الشخصي واللحظات',
  },
  {
    key: 'nickChange',
    labelAr: 'تغيير الاسم والزخرفة',
    hintAr: 'تغيير الاسم المعروض وزخرفته',
    categoryAr: 'الملف الشخصي واللحظات',
  },
  {
    key: 'animatedGradient',
    labelAr: 'التدرّج اللوني المتحرك للاسم',
    hintAr: 'تفعيل تدرّج لوني متحرك فاخر على الاسم',
    categoryAr: 'الملف الشخصي واللحظات',
  },
  {
    key: 'moments',
    labelAr: 'نشر اللحظات والمعرض',
    hintAr: 'إضافة صور ومقاطع لحظات في البروفايل',
    categoryAr: 'الملف الشخصي واللحظات',
  },
  {
    key: 'momentComment',
    labelAr: 'التعليق على لحظات الأعضاء',
    hintAr: 'كتابة تعليقات على لحظات الآخرين',
    categoryAr: 'الملف الشخصي واللحظات',
  },
  {
    key: 'sendPm',
    labelAr: 'إرسال الرسائل الخاصة',
    hintAr: 'فتح مراسلة خاصة مع الأعضاء',
    categoryAr: 'الدردشة والتواصل',
  },
  {
    key: 'pmImage',
    labelAr: 'إرسال الصور في الخاص',
    hintAr: 'مشاركة الصور داخل المحادثات الخاصة',
    categoryAr: 'الدردشة والتواصل',
  },
  {
    key: 'chatImage',
    labelAr: 'رفع الصور داخل الشات العام',
    hintAr: 'إرسال صور في غرف الدردشة العامة',
    categoryAr: 'الدردشة والتواصل',
  },
  {
    key: 'wallPost',
    labelAr: 'النشر على الحائط',
    hintAr: 'إضافة منشور نصي أو صورة على الحائط',
    categoryAr: 'الدردشة والتواصل',
  },
  {
    key: 'youtubeEmbed',
    labelAr: 'تضمين روابط يوتيوب والفيديو',
    hintAr: 'مشاركة مقاطع يوتيوب في الحائط والغرف',
    categoryAr: 'الدردشة والتواصل',
  },
  {
    key: 'sendAlert',
    labelAr: 'إرسال التنبيهات للأعضاء',
    hintAr: 'إرسال تنبيه منبثق لأي عضو داخل الشات',
    categoryAr: 'الدردشة والتواصل',
  },
  {
    key: 'reactions',
    labelAr: 'التفاعل بالرياكشنات على الرسائل',
    hintAr: 'إضافة رياكشن سريع (🔥 ❤️ 👑) على الرسائل',
    categoryAr: 'الدردشة والتواصل',
  },
  {
    key: 'voiceNote',
    labelAr: 'إرسال الرسائل الصوتية القصيرة',
    hintAr: 'مشاركة مقاطع صوتية داخل الشات',
    categoryAr: 'الدردشة والتواصل',
  },
] as const;

const LABEL_MAP = new Map<LikeGatedFeatureKey, string>(
  LIKE_GATED_FEATURES_META.map((item) => [item.key, item.labelAr])
);

export function normalizeLikeRequirements(raw: unknown): LikeRequirementsConfig {
  const out: LikeRequirementsConfig = { ...DEFAULT_LIKE_REQUIREMENTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  const obj = raw as Record<string, unknown>;
  for (const item of LIKE_GATED_FEATURES_META) {
    const val = Number(obj[item.key]);
    if (Number.isFinite(val) && val >= 0) {
      out[item.key] = Math.min(1_000_000, Math.trunc(val));
    }
  }
  return out;
}

export function isExemptFromLikeGates(actor: PermissionActor): boolean {
  if (actor.platformRole === 'super_admin' || actor.platformRole === 'support') {
    return true;
  }
  if (actor.rankWeight >= 50) {
    return true;
  }
  return hasPermission(actor, 'ADMIN_PANEL') || hasPermission(actor, 'ADJUST_POINTS');
}

export interface ActiveStorePerk {
  effectType: string;
  effectValue: string;
  expiresAt?: Date | string | null;
}

/**
 * Checks whether an active store purchase grants access to a gated feature.
 * Supports:
 * - effectType='permission_pass' with effectValue=featureKey OR comma-separated keys OR 'all_vip'
 * - effectType='animated_gradient' when feature === 'animatedGradient'
 */
export function hasStoreUnlockForFeature(
  activePurchases: readonly ActiveStorePerk[] | undefined | null,
  feature: LikeGatedFeatureKey
): boolean {
  if (!activePurchases || activePurchases.length === 0) return false;
  const now = Date.now();
  for (const p of activePurchases) {
    if (p.expiresAt) {
      const expMs = typeof p.expiresAt === 'string' ? Date.parse(p.expiresAt) : p.expiresAt.getTime();
      if (Number.isFinite(expMs) && expMs <= now) continue;
    }
    if (p.effectType === 'permission_pass') {
      const val = (p.effectValue || '').trim();
      if (val === 'all_vip' || val === '*' || val === feature) return true;
      if (val.includes(',')) {
        const list = val.split(',').map((x) => x.trim());
        if (list.includes(feature)) return true;
      }
    }
    if (feature === 'animatedGradient' && p.effectType === 'animated_gradient') {
      return true;
    }
  }
  return false;
}

/**
 * Sums extra character limit bonuses from active store `char_boost` purchases.
 */
export function getCharBonusFromPurchases(
  activePurchases: readonly ActiveStorePerk[] | undefined | null
): number {
  if (!activePurchases || activePurchases.length === 0) return 0;
  const now = Date.now();
  let bonus = 0;
  for (const p of activePurchases) {
    if (p.effectType !== 'char_boost') continue;
    if (p.expiresAt) {
      const expMs = typeof p.expiresAt === 'string' ? Date.parse(p.expiresAt) : p.expiresAt.getTime();
      if (Number.isFinite(expMs) && expMs <= now) continue;
    }
    const n = Number(p.effectValue);
    if (Number.isFinite(n) && n > 0) {
      bonus += Math.min(1000, Math.trunc(n));
    }
  }
  return Math.min(1000, bonus);
}

/**
 * Unified OR-logic access gate:
 * Allowed if ANY of:
 * 1) Staff / exempt rank
 * 2) currentLikes >= requiredLikes
 * 3) Active Store Pass unlocking this feature
 */
export function checkLikeRequirement(params: {
  actor: PermissionActor;
  currentLikes: number;
  rawRequirements: unknown;
  feature: LikeGatedFeatureKey;
  extraMinimum?: number;
  activePurchases?: readonly ActiveStorePerk[] | null;
}):
  | { allowed: true; unlockedBy?: 'staff' | 'likes' | 'store' }
  | { allowed: false; required: number; current: number; error: string } {
  if (isExemptFromLikeGates(params.actor)) {
    return { allowed: true, unlockedBy: 'staff' };
  }
  const reqs = normalizeLikeRequirements(params.rawRequirements);
  const required = Math.max(reqs[params.feature] ?? 0, params.extraMinimum ?? 0);
  if (required <= 0 || params.currentLikes >= required) {
    return { allowed: true, unlockedBy: 'likes' };
  }
  if (hasStoreUnlockForFeature(params.activePurchases, params.feature)) {
    return { allowed: true, unlockedBy: 'store' };
  }
  const label = LABEL_MAP.get(params.feature) ?? 'هذه الميزة';
  return {
    allowed: false,
    required,
    current: params.currentLikes,
    error: `تحتاج إلى ${required} لايك لاستخدام «${label}» (رصيدك: ${params.currentLikes}) — يمكنك جمع اللايكات أو تبديل نقاطك من المتجر أو شراء تذكرة فتح فورية 🛍️`,
  };
}
