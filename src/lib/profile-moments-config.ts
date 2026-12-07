export interface ProfileMomentsConfig {
  enabled: boolean;
  allowGuestsMoments: boolean;
  allowGuestsComments: boolean;
  allowVideos: boolean;
  maxMomentsPerDay: number;
  maxMomentsTotal: number;
  maxVideoSizeMb: number;
  maxImagesPerMember: number;
  minLikesMoments: number;
  minLikesMomentComment: number;
  minLikesAvatar: number;
  requireRegisteredForGallery: boolean;
}

export const DEFAULT_PROFILE_MOMENTS_CONFIG: ProfileMomentsConfig = {
  enabled: true,
  allowGuestsMoments: true,
  allowGuestsComments: true,
  allowVideos: true,
  maxMomentsPerDay: 10,
  maxMomentsTotal: 50,
  maxVideoSizeMb: 4,
  maxImagesPerMember: 40,
  minLikesMoments: 0,
  minLikesMomentComment: 0,
  minLikesAvatar: 0,
  requireRegisteredForGallery: false,
};

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function normalizeProfileMomentsConfig(raw: unknown): ProfileMomentsConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_PROFILE_MOMENTS_CONFIG };
  }
  const o = raw as Record<string, unknown>;
  return {
    enabled: o.enabled !== undefined ? Boolean(o.enabled) : true,
    allowGuestsMoments: o.allowGuestsMoments !== undefined ? Boolean(o.allowGuestsMoments) : true,
    allowGuestsComments: o.allowGuestsComments !== undefined ? Boolean(o.allowGuestsComments) : true,
    allowVideos: o.allowVideos !== undefined ? Boolean(o.allowVideos) : true,
    maxMomentsPerDay: clampInt(o.maxMomentsPerDay, 10, 1, 200),
    maxMomentsTotal: clampInt(o.maxMomentsTotal, 50, 1, 500),
    maxVideoSizeMb: clampInt(o.maxVideoSizeMb, 4, 1, 4),
    maxImagesPerMember: clampInt(o.maxImagesPerMember, 40, 1, 500),
    minLikesMoments: clampInt(o.minLikesMoments, 0, 0, 1_000_000),
    minLikesMomentComment: clampInt(o.minLikesMomentComment, 0, 0, 1_000_000),
    minLikesAvatar: clampInt(o.minLikesAvatar, 0, 0, 1_000_000),
    requireRegisteredForGallery:
      o.requireRegisteredForGallery !== undefined ? Boolean(o.requireRegisteredForGallery) : false,
  };
}
