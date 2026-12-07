export type LoginTemplateKey = 'falla-classic' | 'royal-gold' | 'midnight-pro' | 'rose-velvet';

export interface LoginDesignConfig {
  templateKey: LoginTemplateKey;
  heroTitle: string;
  heroSubtitle: string;
  heroBadgeText: string;
  heroBgFrom: string;
  heroBgTo: string;
  pageBgColor: string;
  cardTheme: 'light' | 'dark' | 'glass';
  accentColor: string;
  showOnlineCounter: boolean;
  showWelcomeRibbon: boolean;
  welcomeRibbonText: string;
  guestBtnLabel: string;
  memberBtnLabel: string;
  heroImageUrl: string;
}

export const LOGIN_DESIGN_PRESETS: Record<
  LoginTemplateKey,
  { labelAr: string; descAr: string; config: Omit<LoginDesignConfig, 'heroTitle' | 'heroSubtitle' | 'welcomeRibbonText' | 'heroImageUrl'> }
> = {
  'falla-classic': {
    labelAr: 'فلة الخليج الكلاسيكي ✨',
    descAr: 'خلفية فاتحة نظيفة، ترويسة زرقاء/كحلية أنيقة، وبطاقة دخول خفيفة وسريعة مثل فلة الخليج',
    config: {
      templateKey: 'falla-classic',
      heroBadgeText: 'دردشة عربية مباشرة • صوت وكتابة',
      heroBgFrom: '#1e3a5f',
      heroBgTo: '#0f172a',
      pageBgColor: '#f1f5f9',
      cardTheme: 'light',
      accentColor: '#2563eb',
      showOnlineCounter: true,
      showWelcomeRibbon: true,
      guestBtnLabel: 'دخول الزوار',
      memberBtnLabel: 'دخول الأعضاء',
    },
  },
  'royal-gold': {
    labelAr: 'ملكي ذهبي سلطاني 👑',
    descAr: 'فخامة داكنة بتدرجات الذهب الملكي ولمسة سلطانية راقية',
    config: {
      templateKey: 'royal-gold',
      heroBadgeText: 'ملتقى النخبة • دردشة ملكية',
      heroBgFrom: '#78350f',
      heroBgTo: '#0f172a',
      pageBgColor: '#090d16',
      cardTheme: 'dark',
      accentColor: '#f59e0b',
      showOnlineCounter: true,
      showWelcomeRibbon: true,
      guestBtnLabel: 'دخول كزائر',
      memberBtnLabel: 'دخول الأعضاء',
    },
  },
  'midnight-pro': {
    labelAr: 'ليلي عصري متوهج 🌙',
    descAr: 'أزرق نيلي عصري هادئ ببطاقة زجاجية واضحة',
    config: {
      templateKey: 'midnight-pro',
      heroBadgeText: 'ساحة التواصل والغرف الصوتية',
      heroBgFrom: '#312e81',
      heroBgTo: '#020617',
      pageBgColor: '#020617',
      cardTheme: 'glass',
      accentColor: '#6366f1',
      showOnlineCounter: true,
      showWelcomeRibbon: true,
      guestBtnLabel: 'دخول سريع',
      memberBtnLabel: 'دخول الأعضاء',
    },
  },
  'rose-velvet': {
    labelAr: 'وردي هادئ ناعم 🌸',
    descAr: 'ألوان ناعمة ومشرقة بلمسة وردية دافئة وأنيقة',
    config: {
      templateKey: 'rose-velvet',
      heroBadgeText: 'أجواء راقية وصحبة طيبة',
      heroBgFrom: '#be185d',
      heroBgTo: '#831843',
      pageBgColor: '#fff1f2',
      cardTheme: 'light',
      accentColor: '#e11d48',
      showOnlineCounter: true,
      showWelcomeRibbon: true,
      guestBtnLabel: 'دخول الزوار',
      memberBtnLabel: 'دخول الأعضاء',
    },
  },
};

export const DEFAULT_LOGIN_DESIGN: LoginDesignConfig = {
  ...LOGIN_DESIGN_PRESETS['falla-classic'].config,
  heroTitle: '',
  heroSubtitle: 'أهلاً بك في أجواء راقية — دردشة كتابية وصوتية وغرف تفاعلية مجانية',
  welcomeRibbonText: 'مرحباً بالجميع — نتمنى لكم أطيب الأوقات وأجمل الصحبة ✨',
  heroImageUrl: '',
};

function cleanStr(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

function cleanHex(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const s = val.trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : fallback;
}

export function normalizeLoginDesign(raw: unknown): LoginDesignConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_LOGIN_DESIGN };
  }
  const o = raw as Record<string, unknown>;
  const tplRaw = typeof o.templateKey === 'string' ? o.templateKey : 'falla-classic';
  const templateKey: LoginTemplateKey =
    tplRaw === 'royal-gold' || tplRaw === 'midnight-pro' || tplRaw === 'rose-velvet'
      ? tplRaw
      : 'falla-classic';
  const base = LOGIN_DESIGN_PRESETS[templateKey].config;
  const cardTheme =
    o.cardTheme === 'dark' || o.cardTheme === 'glass' || o.cardTheme === 'light'
      ? o.cardTheme
      : base.cardTheme;

  return {
    templateKey,
    heroTitle: cleanStr(o.heroTitle, '', 120),
    heroSubtitle: cleanStr(o.heroSubtitle, DEFAULT_LOGIN_DESIGN.heroSubtitle, 240),
    heroBadgeText: cleanStr(o.heroBadgeText, base.heroBadgeText, 90),
    heroBgFrom: cleanHex(o.heroBgFrom, base.heroBgFrom),
    heroBgTo: cleanHex(o.heroBgTo, base.heroBgTo),
    pageBgColor: cleanHex(o.pageBgColor, base.pageBgColor),
    cardTheme,
    accentColor: cleanHex(o.accentColor, base.accentColor),
    showOnlineCounter: o.showOnlineCounter !== undefined ? Boolean(o.showOnlineCounter) : true,
    showWelcomeRibbon: o.showWelcomeRibbon !== undefined ? Boolean(o.showWelcomeRibbon) : true,
    welcomeRibbonText: cleanStr(o.welcomeRibbonText, DEFAULT_LOGIN_DESIGN.welcomeRibbonText, 240),
    guestBtnLabel: cleanStr(o.guestBtnLabel, base.guestBtnLabel, 40) || base.guestBtnLabel,
    memberBtnLabel: cleanStr(o.memberBtnLabel, base.memberBtnLabel, 40) || base.memberBtnLabel,
    heroImageUrl: cleanStr(o.heroImageUrl, '', 500),
  };
}
