import { hasPermission, type PermissionActor } from './permissions';

export type LikeGatedFeatureKey =
  | 'mic'
  | 'avatar'
  | 'profileEdit'
  | 'voiceCall'
  | 'videoCall'
  | 'sendAlert'
  | 'sendPm'
  | 'wallPost'
  | 'chatImage'
  | 'watchParty';

export type LikeRequirementsConfig = Record<LikeGatedFeatureKey, number>;

export const DEFAULT_LIKE_REQUIREMENTS: LikeRequirementsConfig = {
  mic: 0,
  avatar: 0,
  profileEdit: 0,
  voiceCall: 0,
  videoCall: 0,
  sendAlert: 0,
  sendPm: 0,
  wallPost: 0,
  chatImage: 0,
  watchParty: 0,
};

export const LIKE_GATED_FEATURES_META: ReadonlyArray<{
  key: LikeGatedFeatureKey;
  labelAr: string;
  hintAr: string;
}> = [
  {
    key: 'mic',
    labelAr: 'الصعود على المايك الصوتي',
    hintAr: 'مثال: 10 لايكات لاستخدام المايك في الغرف العامة',
  },
  {
    key: 'avatar',
    labelAr: 'رفع أو تغيير الصورة الشخصية',
    hintAr: 'الحد الأدنى من اللايكات لرفع صورة بروفايل',
  },
  {
    key: 'profileEdit',
    labelAr: 'تغيير الاسم والزخرفة والحالة',
    hintAr: 'تعديل الزخرفة أو الحالة الشخصية في الضبط',
  },
  {
    key: 'voiceCall',
    labelAr: 'إجراء اتصال صوتي خاص',
    hintAr: 'مكالمة صوتية فردية بين عضوين',
  },
  {
    key: 'videoCall',
    labelAr: 'إجراء مكالمة فيديو خاصة',
    hintAr: 'مكالمة كاميرا وفيديو فردية',
  },
  {
    key: 'sendAlert',
    labelAr: 'إرسال التنبيهات للأعضاء',
    hintAr: 'إرسال تنبيه منبثق لأي عضو داخل الشات',
  },
  {
    key: 'sendPm',
    labelAr: 'إرسال الرسائل الخاصة',
    hintAr: 'فتح مراسلة خاصة مع الأعضاء',
  },
  {
    key: 'wallPost',
    labelAr: 'النشر على الحائط',
    hintAr: 'إضافة منشور نصي أو صورة على الحائط',
  },
  {
    key: 'chatImage',
    labelAr: 'رفع الصور داخل الشات العام',
    hintAr: 'إرسال صور في غرف الدردشة العامة',
  },
  {
    key: 'watchParty',
    labelAr: 'جلسة الاستماع والمشاهدة المشتركة',
    hintAr: 'مشاركة الفيديوهات أو البث المباشر مع الأصدقاء في الخاص',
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

export function checkLikeRequirement(params: {
  actor: PermissionActor;
  currentLikes: number;
  rawRequirements: unknown;
  feature: LikeGatedFeatureKey;
  extraMinimum?: number;
}): { allowed: true } | { allowed: false; required: number; current: number; error: string } {
  if (isExemptFromLikeGates(params.actor)) {
    return { allowed: true };
  }
  const reqs = normalizeLikeRequirements(params.rawRequirements);
  const required = Math.max(reqs[params.feature] ?? 0, params.extraMinimum ?? 0);
  if (required <= 0 || params.currentLikes >= required) {
    return { allowed: true };
  }
  const label = LABEL_MAP.get(params.feature) ?? 'هذه الميزة';
  return {
    allowed: false,
    required,
    current: params.currentLikes,
    error: `تحتاج إلى ${required} إعجاب (لايك) على الأقل لاستخدام ميزة «${label}» (رصيدك الحالي: ${params.currentLikes})`,
  };
}
