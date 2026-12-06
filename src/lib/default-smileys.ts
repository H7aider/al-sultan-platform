export interface DefaultSmileySeed {
  code: string;
  label: string;
  imageUrl: string;
  category: 'ios' | 'love' | 'funny' | 'custom';
  sortOrder: number;
}

/**
 * Built-in Telegram / iOS-style animated WebP starter pack served locally
 * from /public/smileys so every new and existing chat has fast, reliable
 * interactive animated smileys out of the box.
 */
export const DEFAULT_ANIMATED_SMILEYS: readonly DefaultSmileySeed[] = [
  { code: 'ف1', label: 'وردة متحركة', imageUrl: '/smileys/f1-rose.webp', category: 'love', sortOrder: 1 },
  { code: 'ف2', label: 'قلب ينبض', imageUrl: '/smileys/f2-heart.webp', category: 'love', sortOrder: 2 },
  { code: 'ف3', label: 'ضحك بدموع', imageUrl: '/smileys/f3-joy.webp', category: 'funny', sortOrder: 3 },
  { code: 'ف4', label: 'عيون قلوب', imageUrl: '/smileys/f4-heart-eyes.webp', category: 'love', sortOrder: 4 },
  { code: 'ف5', label: 'نار حماس', imageUrl: '/smileys/f5-fire.webp', category: 'ios', sortOrder: 5 },
  { code: 'ف6', label: 'بريق ونجوم', imageUrl: '/smileys/f6-sparkles.webp', category: 'ios', sortOrder: 6 },
  { code: 'ف7', label: 'تصفيق', imageUrl: '/smileys/f7-clap.webp', category: 'ios', sortOrder: 7 },
  { code: 'ف8', label: 'قبلة قلب', imageUrl: '/smileys/f8-kiss.webp', category: 'love', sortOrder: 8 },
  { code: 'ف9', label: 'ضحك هستيري', imageUrl: '/smileys/f9-rofl.webp', category: 'funny', sortOrder: 9 },
  { code: 'ف10', label: 'حب وقلوب', imageUrl: '/smileys/f10-inlove.webp', category: 'love', sortOrder: 10 },
  { code: 'ف11', label: 'كشخة ونظارة', imageUrl: '/smileys/f11-cool.webp', category: 'ios', sortOrder: 11 },
  { code: 'ف12', label: 'انبهار نجوم', imageUrl: '/smileys/f12-star-struck.webp', category: 'ios', sortOrder: 12 },
  { code: 'ف13', label: 'بكاء', imageUrl: '/smileys/f13-cry.webp', category: 'funny', sortOrder: 13 },
  { code: 'ف14', label: 'غضب', imageUrl: '/smileys/f14-rage.webp', category: 'funny', sortOrder: 14 },
  { code: 'ف15', label: 'احتفال', imageUrl: '/smileys/f15-party.webp', category: 'ios', sortOrder: 15 },
  { code: 'ف16', label: 'قصاصات فرح', imageUrl: '/smileys/f16-confetti.webp', category: 'ios', sortOrder: 16 },
  { code: 'ف17', label: 'غمزة', imageUrl: '/smileys/f17-wink.webp', category: 'funny', sortOrder: 17 },
  { code: 'ف18', label: 'ابتسامة لطيفة', imageUrl: '/smileys/f18-blush.webp', category: 'ios', sortOrder: 18 },
  { code: 'ف19', label: 'تفكير', imageUrl: '/smileys/f19-thinking.webp', category: 'funny', sortOrder: 19 },
  { code: 'ف20', label: 'عيون بريئة', imageUrl: '/smileys/f20-pleading.webp', category: 'love', sortOrder: 20 },
  { code: 'ف21', label: 'إعجاب', imageUrl: '/smileys/f21-thumbsup.webp', category: 'ios', sortOrder: 21 },
  { code: 'ف22', label: 'دعاء وشكر', imageUrl: '/smileys/f22-pray.webp', category: 'ios', sortOrder: 22 },
  { code: 'ف23', label: 'مية بالمية', imageUrl: '/smileys/f23-hundred.webp', category: 'ios', sortOrder: 23 },
  { code: 'ف24', label: 'باقة ورد', imageUrl: '/smileys/f24-bouquet.webp', category: 'love', sortOrder: 24 },
] as const;

export interface SmileyDTO {
  id: number;
  code: string;
  label: string;
  src: string;
  mediaId: string | null;
  imageUrl: string | null;
  category: string;
  sortOrder: number;
  isActive: boolean;
}
