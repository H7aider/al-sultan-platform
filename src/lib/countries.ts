export interface CountryInfo {
  code: string;
  nameAr: string;
  emoji: string;
  flagUrl: string;
}

const RAW_COUNTRIES: ReadonlyArray<[string, string, string]> = [
  ['SA', 'السعودية', '🇸🇦'],
  ['IQ', 'العراق', '🇮🇶'],
  ['AE', 'الإمارات', '🇦🇪'],
  ['KW', 'الكويت', '🇰🇼'],
  ['QA', 'قطر', '🇶🇦'],
  ['BH', 'البحرين', '🇧🇭'],
  ['OM', 'عُمان', '🇴🇲'],
  ['YE', 'اليمن', '🇾🇪'],
  ['JO', 'الأردن', '🇯🇴'],
  ['PS', 'فلسطين', '🇵🇸'],
  ['SY', 'سوريا', '🇸🇾'],
  ['LB', 'لبنان', '🇱🇧'],
  ['EG', 'مصر', '🇪🇬'],
  ['SD', 'السودان', '🇸🇩'],
  ['LY', 'ليبيا', '🇱🇾'],
  ['TN', 'تونس', '🇹🇳'],
  ['DZ', 'الجزائر', '🇩🇿'],
  ['MA', 'المغرب', '🇲🇦'],
  ['MR', 'موريتانيا', '🇲🇷'],
  ['SO', 'الصومال', '🇸🇴'],
  ['DJ', 'جيبوتي', '🇩🇯'],
  ['KM', 'جزر القمر', '🇰🇲'],
  ['TR', 'تركيا', '🇹🇷'],
  ['DE', 'ألمانيا', '🇩🇪'],
  ['GB', 'بريطانيا', '🇬🇧'],
  ['UK', 'بريطانيا', '🇬🇧'],
  ['US', 'أمريكا', '🇺🇸'],
  ['CA', 'كندا', '🇨🇦'],
  ['FR', 'فرنسا', '🇫🇷'],
  ['NL', 'هولندا', '🇳🇱'],
  ['SE', 'السويد', '🇸🇪'],
  ['NO', 'النرويج', '🇳🇴'],
  ['DK', 'الدنمارك', '🇩🇰'],
  ['BE', 'بلجيكا', '🇧🇪'],
  ['AT', 'النمسا', '🇦🇹'],
  ['CH', 'سويسرا', '🇨🇭'],
  ['IT', 'إيطاليا', '🇮🇹'],
  ['ES', 'إسبانيا', '🇪🇸'],
  ['AU', 'أستراليا', '🇦🇺'],
  ['NZ', 'نيوزيلندا', '🇳🇿'],
  ['MY', 'ماليزيا', '🇲🇾'],
  ['ID', 'إندونيسيا', '🇮🇩'],
  ['PK', 'باكستان', '🇵🇰'],
  ['IN', 'الهند', '🇮🇳'],
  ['RU', 'روسيا', '🇷🇺'],
  ['JP', 'اليابان', '🇯🇵'],
  ['KR', 'كوريا الجنوبية', '🇰🇷'],
  ['CN', 'الصين', '🇨🇳'],
  ['BR', 'البرازيل', '🇧🇷'],
  ['IR', 'إيران', '🇮🇷'],
  ['GR', 'اليونان', '🇬🇷'],
  ['CY', 'قبرص', '🇨🇾'],
  ['PL', 'بولندا', '🇵🇱'],
  ['RO', 'رومانيا', '🇷🇴'],
  ['FI', 'فنلندا', '🇫🇮'],
  ['IE', 'أيرلندا', '🇮🇪'],
  ['PT', 'البرتغال', '🇵🇹'],
  ['SG', 'سنغافورة', '🇸🇬'],
];

export const COUNTRY_MAP: ReadonlyMap<string, CountryInfo> = new Map(
  RAW_COUNTRIES.map(([code, nameAr, emoji]) => {
    const cdnCode = code === 'UK' ? 'gb' : code.toLowerCase();
    return [
      code,
      {
        code: code === 'UK' ? 'GB' : code,
        nameAr,
        emoji,
        flagUrl: `https://flagcdn.com/w40/${cdnCode}.png`,
      },
    ];
  })
);

export const ALL_COUNTRIES: readonly CountryInfo[] = Array.from(
  new Map(
    RAW_COUNTRIES.filter(([c]) => c !== 'UK').map(([code, nameAr, emoji]) => [
      code,
      {
        code,
        nameAr,
        emoji,
        flagUrl: `https://flagcdn.com/w40/${code.toLowerCase()}.png`,
      },
    ])
  ).values()
);

function iso2ToEmoji(code: string): string {
  const clean = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return '🌍';
  const offset = 0x1f1e6 - 65;
  return String.fromCodePoint(clean.charCodeAt(0) + offset, clean.charCodeAt(1) + offset);
}

export function normalizeCountryCode(raw: string | null | undefined, fallback = 'SA'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === 'UK') return 'GB';
  if (/^[A-Z]{2}$/.test(trimmed) && trimmed !== 'XX' && trimmed !== 'T1') {
    return trimmed;
  }
  return fallback;
}

export function getCountryInfo(rawCode: string | null | undefined): CountryInfo {
  const code = normalizeCountryCode(rawCode, 'SA');
  const known = COUNTRY_MAP.get(code);
  if (known) return known;
  return {
    code,
    nameAr: code,
    emoji: iso2ToEmoji(code),
    flagUrl: `https://flagcdn.com/w40/${code.toLowerCase()}.png`,
  };
}

/**
 * Automatically detects the visitor's ISO-2 country from CDN/edge IP headers.
 * Works natively on Vercel (`x-vercel-ip-country`) and Cloudflare (`cf-ipcountry`),
 * falling back cleanly to `'SA'` for localhost/private development networks.
 */
export function detectCountryFromRequest(req: Request, fallback = 'SA'): string {
  const candidates = [
    req.headers.get('x-vercel-ip-country'),
    req.headers.get('cf-ipcountry'),
    req.headers.get('x-country-code'),
    req.headers.get('x-appengine-country'),
    req.headers.get('x-geo-country'),
  ];
  for (const cand of candidates) {
    if (!cand) continue;
    const cleaned = cand.trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(cleaned) && cleaned !== 'XX' && cleaned !== 'T1' && cleaned !== 'ZZ') {
      return cleaned === 'UK' ? 'GB' : cleaned;
    }
  }
  return fallback;
}

export function matchesCountryQuery(countryCode: string | null | undefined, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const info = getCountryInfo(countryCode);
  return (
    info.code.toLowerCase() === q ||
    info.nameAr.toLowerCase().includes(q)
  );
}
