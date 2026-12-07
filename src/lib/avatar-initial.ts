/**
 * Safely extracts the first displayable Unicode character for avatar fallback badges.
 * Avoids UTF-16 `.slice(0, 1)` which splits surrogate pairs (e.g., emojis like 👑)
 * into unpaired surrogates — preventing both broken "" glyphs and React #418
 * SSR/client text hydration mismatches.
 */
export function getAvatarInitial(name?: string | null, fallback = 'ع'): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return fallback;

  // Prefer the first letter/digit (Arabic, Latin, etc.) so decorated names like
  // "👑 نور بغداد" show "ن" cleanly instead of a surrogate half or ornament.
  const stripped = trimmed
    .replace(/^[\p{Extended_Pictographic}\p{Symbol}\p{Punctuation}\u200D\uFE0F\s]+/gu, '')
    .trim();

  const source = stripped || trimmed;
  const chars = Array.from(source);
  return chars[0] || fallback;
}
