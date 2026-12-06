export interface WallSettingsConfig {
  enabled: boolean;
  maxActivePosts: number;
  allowGuests: boolean;
  minLikesToPost: number;
  cooldownSeconds: number;
  allowImages: boolean;
  allowYoutube: boolean;
}

export const DEFAULT_WALL_SETTINGS: WallSettingsConfig = {
  enabled: true,
  maxActivePosts: 100,
  allowGuests: true,
  minLikesToPost: 0,
  cooldownSeconds: 0,
  allowImages: true,
  allowYoutube: true,
};

export function normalizeWallSettings(raw: unknown): WallSettingsConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_WALL_SETTINGS };
  }
  const o = raw as Record<string, unknown>;
  const maxActiveRaw = Number(o.maxActivePosts ?? DEFAULT_WALL_SETTINGS.maxActivePosts);
  const minLikesRaw = Number(o.minLikesToPost ?? DEFAULT_WALL_SETTINGS.minLikesToPost);
  const cooldownRaw = Number(o.cooldownSeconds ?? DEFAULT_WALL_SETTINGS.cooldownSeconds);

  return {
    enabled: o.enabled !== undefined ? Boolean(o.enabled) : true,
    maxActivePosts: Number.isFinite(maxActiveRaw)
      ? Math.max(20, Math.min(500, Math.trunc(maxActiveRaw)))
      : 100,
    allowGuests: o.allowGuests !== undefined ? Boolean(o.allowGuests) : true,
    minLikesToPost: Number.isFinite(minLikesRaw)
      ? Math.max(0, Math.min(100_000, Math.trunc(minLikesRaw)))
      : 0,
    cooldownSeconds: Number.isFinite(cooldownRaw)
      ? Math.max(0, Math.min(3600, Math.trunc(cooldownRaw)))
      : 0,
    allowImages: o.allowImages !== undefined ? Boolean(o.allowImages) : true,
    allowYoutube: o.allowYoutube !== undefined ? Boolean(o.allowYoutube) : true,
  };
}
