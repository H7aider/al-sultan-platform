import type { LikeRequirementsConfig } from './like-gates';

export type GuidedFeatureKey =
  | 'chatImage'
  | 'voiceCall'
  | 'videoCall'
  | 'wallPost'
  | 'mic'
  | 'avatar'
  | 'decoration'
  | 'moments'
  | 'animatedGradient';

const FEATURE_LABELS_AR: Record<GuidedFeatureKey, string> = {
  chatImage: 'إرسال الصور في الشات العام',
  voiceCall: 'إجراء المكالمات الصوتية',
  videoCall: 'إجراء مكالمات الفيديو',
  wallPost: 'النشر على الحائط',
  mic: 'استلام المايك الصوتي',
  avatar: 'تغيير الصورة الرمزية',
  decoration: 'زخرفة الاسم والألوان',
  moments: 'مشاركة اللحظات والمعرض',
  animatedGradient: 'التدرّج اللوني المتحرك للاسم',
};

/**
 * Generates a warm, motivating Arabic message showing exact progress and the
 * clearest path to unlock any gated feature (Likes remaining, Registration, or Points Store).
 */
export function buildMotivationalUnlockMessage(params: {
  feature: GuidedFeatureKey;
  isGuest?: boolean;
  currentLikes?: number;
  requiredLikes?: number;
  missingPermission?: boolean;
  canBuyFromStore?: boolean;
}): string {
  const label = FEATURE_LABELS_AR[params.feature];
  const req = Math.max(0, Math.trunc(params.requiredLikes ?? 0));
  const cur = Math.max(0, Math.trunc(params.currentLikes ?? 0));

  if (req > 0 && cur < req) {
    const remaining = req - cur;
    return `✨ ${label} متاح عند الوصول إلى ${req} لايك — لديك الآن ${cur} ❤️ (متبقي لك ${remaining} ${remaining === 1 ? 'لايك واحد' : remaining <= 10 ? 'لايكات' : 'لايك'} فقط! شارك وتفاعل مع الأعضاء لفتحها سريعاً).`;
  }

  if (params.canBuyFromStore) {
    return `✨ ${label} ميزة مميزة — يمكنك فتحها فوراً عبر «متجر المكافآت والنقاط» 🛍️ أو بالترقية لرتبة أعلى!`;
  }

  if (params.isGuest) {
    return `✨ ${label} متاح للأعضاء المسجّلين — سجّل عضويتك مجاناً في ثوانٍ لتحفظ نقاطك ولايكاتك وتستمتع بجميع المزايا!`;
  }

  if (params.missingPermission) {
    return `✨ ${label} متاح للرتب المصرح لها — تفاعل في الغرف والحائط لرفع نقاطك وترقية رتبتك أو اطلبها من إدارة الشات!`;
  }

  return `✨ ${label} غير متاح لرتبتك حالياً — تفاعل لجمع النقاط واللايكات وفتح الميزة!`;
}

export function getRequiredLikesForFeature(
  raw: LikeRequirementsConfig | undefined | null,
  feature: Exclude<GuidedFeatureKey, 'moments' | 'animatedGradient'>
): number {
  if (!raw) return 0;
  const val = raw[feature as keyof LikeRequirementsConfig];
  return typeof val === 'number' && Number.isFinite(val) ? Math.max(0, Math.trunc(val)) : 0;
}
