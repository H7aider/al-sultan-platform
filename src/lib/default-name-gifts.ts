export type NameGiftCategory = 'classic' | 'vip' | 'royal';

export interface BuiltInNameGiftSeed {
  builtInKey: string;
  name: string;
  imageUrl: string;
  category: NameGiftCategory;
  pricePoints: number;
  sortOrder: number;
}

export const NAME_GIFT_CATEGORY_LABELS: Record<NameGiftCategory, string> = {
  royal: 'ملكي 👑',
  vip: 'VIP 💎',
  classic: 'كلاسيك ✨',
};

export const DEFAULT_NAME_GIFTS_PACK: readonly BuiltInNameGiftSeed[] = [
  // Royal (7)
  {
    builtInKey: 'royal-crown',
    name: 'تاج السلطان الذهبي',
    imageUrl: '/name-gifts/royal-crown.svg',
    category: 'royal',
    pricePoints: 180,
    sortOrder: 1,
  },
  {
    builtInKey: 'crown-diamond',
    name: 'تاج الألماس الملكي',
    imageUrl: '/name-gifts/crown-diamond.svg',
    category: 'royal',
    pricePoints: 220,
    sortOrder: 2,
  },
  {
    builtInKey: 'imperial-shield',
    name: 'درع الإمبراطور',
    imageUrl: '/name-gifts/imperial-shield.svg',
    category: 'royal',
    pricePoints: 190,
    sortOrder: 3,
  },
  {
    builtInKey: 'sultan-star',
    name: 'نجمة السلطان المشعّة',
    imageUrl: '/name-gifts/sultan-star.svg',
    category: 'royal',
    pricePoints: 160,
    sortOrder: 4,
  },
  {
    builtInKey: 'phoenix-flame',
    name: 'لهب العنقاء الذهبي',
    imageUrl: '/name-gifts/phoenix-flame.svg',
    category: 'royal',
    pricePoints: 170,
    sortOrder: 5,
  },
  {
    builtInKey: 'gold-wings',
    name: 'أجنحة الفخامة الذهبية',
    imageUrl: '/name-gifts/gold-wings.svg',
    category: 'royal',
    pricePoints: 200,
    sortOrder: 6,
  },
  {
    builtInKey: 'royal-scepter',
    name: 'صولجان العرش',
    imageUrl: '/name-gifts/royal-scepter.svg',
    category: 'royal',
    pricePoints: 210,
    sortOrder: 7,
  },

  // VIP (7)
  {
    builtInKey: 'diamond-heart',
    name: 'قلب الألماس النابض',
    imageUrl: '/name-gifts/diamond-heart.svg',
    category: 'vip',
    pricePoints: 120,
    sortOrder: 8,
  },
  {
    builtInKey: 'vip-crest',
    name: 'وسام VIP المضيء',
    imageUrl: '/name-gifts/vip-crest.svg',
    category: 'vip',
    pricePoints: 140,
    sortOrder: 9,
  },
  {
    builtInKey: 'emerald-gem',
    name: 'جوهرة الزمرد السماوي',
    imageUrl: '/name-gifts/emerald-gem.svg',
    category: 'vip',
    pricePoints: 110,
    sortOrder: 10,
  },
  {
    builtInKey: 'sapphire-ring',
    name: 'خاتم الياقوت الأزرق',
    imageUrl: '/name-gifts/sapphire-ring.svg',
    category: 'vip',
    pricePoints: 130,
    sortOrder: 11,
  },
  {
    builtInKey: 'golden-butterfly',
    name: 'فراشة الذهب المتحركة',
    imageUrl: '/name-gifts/golden-butterfly.svg',
    category: 'vip',
    pricePoints: 100,
    sortOrder: 12,
  },
  {
    builtInKey: 'aurora-orb',
    name: 'جوهرة الشفق البنفسجي',
    imageUrl: '/name-gifts/aurora-orb.svg',
    category: 'vip',
    pricePoints: 115,
    sortOrder: 13,
  },
  {
    builtInKey: 'lightning-badge',
    name: 'وسام البرق الذهبي',
    imageUrl: '/name-gifts/lightning-badge.svg',
    category: 'vip',
    pricePoints: 105,
    sortOrder: 14,
  },

  // Classic (6)
  {
    builtInKey: 'blooming-rose',
    name: 'وردة الجوري المتفتحة',
    imageUrl: '/name-gifts/blooming-rose.svg',
    category: 'classic',
    pricePoints: 60,
    sortOrder: 15,
  },
  {
    builtInKey: 'pearl-crescent',
    name: 'هلال اللؤلؤ المضيء',
    imageUrl: '/name-gifts/pearl-crescent.svg',
    category: 'classic',
    pricePoints: 65,
    sortOrder: 16,
  },
  {
    builtInKey: 'shooting-star',
    name: 'شهاب النجوم اللامع',
    imageUrl: '/name-gifts/shooting-star.svg',
    category: 'classic',
    pricePoints: 55,
    sortOrder: 17,
  },
  {
    builtInKey: 'sakura-flower',
    name: 'زهرة الساكورا الناعمة',
    imageUrl: '/name-gifts/sakura-flower.svg',
    category: 'classic',
    pricePoints: 60,
    sortOrder: 18,
  },
  {
    builtInKey: 'velvet-heart',
    name: 'قلب الياقوت المخملي',
    imageUrl: '/name-gifts/velvet-heart.svg',
    category: 'classic',
    pricePoints: 50,
    sortOrder: 19,
  },
  {
    builtInKey: 'golden-coffee',
    name: 'فنجان القهوة العربية',
    imageUrl: '/name-gifts/golden-coffee.svg',
    category: 'classic',
    pricePoints: 70,
    sortOrder: 20,
  },
] as const;

export function normalizeNameGiftCategory(raw: unknown): NameGiftCategory {
  if (raw === 'royal' || raw === 'vip' || raw === 'classic') return raw;
  return 'classic';
}
