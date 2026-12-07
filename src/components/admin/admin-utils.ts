import { authErrorResponse } from '@/lib/auth';
import { decodePermissions, type PermissionKey } from '@/lib/permissions';
import type { TenantScope } from '@/lib/tenant-dal';
import { MediaError } from '@/lib/media';
import type { AdminRankItem, ThemePresetKey } from './types';
import type { rooms, tenantMembers, tenantRanks } from '@/db/schema';

export class AdminValidationError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 405 | 409 | 413 | 415,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'AdminValidationError';
  }
}

export function adminErrorResponse(err: unknown): Response {
  if (err instanceof AdminValidationError) {
    return Response.json(
      { error: err.message, code: err.code, details: err.details ?? null },
      { status: err.status }
    );
  }
  if (err instanceof MediaError) {
    return Response.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  return authErrorResponse(err);
}

export function parsePositiveId(raw: string, label = 'المعرف'): number {
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new AdminValidationError(400, 'INVALID_ID', `${label} غير صالح`);
  }
  return num;
}

export async function parseJsonBody<T extends Record<string, unknown>>(
  req: Request
): Promise<T> {
  try {
    const body = (await req.json()) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AdminValidationError(400, 'INVALID_BODY', 'صيغة البيانات المرسلة غير صالحة');
    }
    return body as T;
  } catch (err) {
    if (err instanceof AdminValidationError) throw err;
    throw new AdminValidationError(400, 'INVALID_JSON', 'تعذر قراءة بيانات JSON');
  }
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function validateHexColor(
  raw: unknown,
  fieldLabel = 'اللون'
): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') {
    throw new AdminValidationError(400, 'INVALID_COLOR', `${fieldLabel} غير صالح`);
  }
  const trimmed = raw.trim();
  if (!HEX_COLOR_RE.test(trimmed)) {
    throw new AdminValidationError(
      400,
      'INVALID_COLOR',
      `${fieldLabel} يجب أن يكون بصيغة Hex مثل #d97706`
    );
  }
  return trimmed.toLowerCase();
}

export function sanitizeLinkUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new AdminValidationError(400, 'INVALID_URL', 'الرابط غير صالح');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 255) {
    throw new AdminValidationError(400, 'INVALID_URL', 'الرابط طويل جداً (الحد الأقصى 255 حرفاً)');
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new AdminValidationError(400, 'UNSAFE_URL', 'الرابط يحتوي على أحرف غير صالحة');
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    throw new AdminValidationError(400, 'UNSAFE_URL', 'الرابط يحتوي على بروتوكول غير مسموح');
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    throw new AdminValidationError(
      400,
      'UNSAFE_URL',
      'الروابط النسبية للبروتوكول (//) غير مسموحة'
    );
  }
  if (
    trimmed.startsWith('/') ||
    lower.startsWith('https://') ||
    lower.startsWith('http://')
  ) {
    return trimmed;
  }
  throw new AdminValidationError(
    400,
    'INVALID_URL',
    'يجب أن يبدأ الرابط بـ / أو https:// أو http://'
  );
}

export function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, '').trim();
}

export function maskIpHash(ipHash: string | null | undefined): string | null {
  if (!ipHash) return null;
  const trimmed = ipHash.trim();
  if (!trimmed) return null;
  return `${trimmed.slice(0, 10)}…`;
}

export function normalizeThemePreset(raw: unknown): ThemePresetKey {
  if (typeof raw !== 'string') {
    throw new AdminValidationError(400, 'INVALID_THEME_PRESET', 'قالب المظهر غير صالح');
  }
  const normalized = raw.trim().toLowerCase().replace(/_/g, '-');
  if (normalized === 'pearl-light' || normalized === 'light-classic') {
    return 'light-classic';
  }
  if (normalized === 'emerald-oasis' || normalized === 'emerald-night') {
    return 'emerald-night';
  }
  if (normalized === 'midnight-indigo' || normalized === 'tech-blue') {
    return 'tech-blue';
  }
  if (
    normalized === 'royal-dark' ||
    normalized === 'rose-banoota' ||
    normalized === 'classic-banoota' ||
    normalized === 'khaleej-classic'
  ) {
    return normalized;
  }
  throw new AdminValidationError(
    400,
    'INVALID_THEME_PRESET',
    'قالب المظهر غير مدعوم (المتاح: classic-banoota, khaleej-classic, royal-dark, light-classic, rose-banoota, tech-blue, emerald-night)'
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function assertTenantMediaExists(
  scope: TenantScope,
  mediaId: string | null | undefined
): Promise<string | null> {
  if (mediaId === undefined || mediaId === null || mediaId === '') {
    return null;
  }
  const normalized = mediaId.trim().toLowerCase();
  if (!UUID_RE.test(normalized)) {
    throw new AdminValidationError(400, 'INVALID_MEDIA_ID', 'معرف الصورة غير صالح');
  }
  const media = await scope.getMediaById(normalized);
  if (!media) {
    throw new AdminValidationError(
      404,
      'MEDIA_NOT_FOUND',
      'الصورة المطلوبة غير موجودة داخل هذا الشات'
    );
  }
  return media.id;
}

export function serializeRankRow(
  rank: typeof tenantRanks.$inferSelect,
  slugOrIndex?: string | number
): AdminRankItem {
  const decoded: PermissionKey[] = decodePermissions(rank.permissionsMask);
  const slug = typeof slugOrIndex === 'string' ? slugOrIndex : undefined;
  const bannerUrls = slug
    ? mediaUrlsFor(slug, rank.bannerMediaId)
    : { publicUrl: null, adminPreviewUrl: null };
  return {
    id: rank.id,
    keyName: rank.keyName,
    nameAr: rank.nameAr,
    weight: rank.weight,
    color: rank.color,
    badgeIcon: rank.badgeIcon,
    bannerMediaId: rank.bannerMediaId ?? null,
    bannerUrl: bannerUrls.publicUrl,
    bannerPreviewUrl: bannerUrls.adminPreviewUrl,
    permissionsMask: rank.permissionsMask,
    permissionsJson: decoded,
    isSystem: rank.isSystem,
    createdAt: rank.createdAt.toISOString(),
  };
}

export function sanitizeMemberRow(
  member: typeof tenantMembers.$inferSelect,
  rankMap: Map<number, AdminRankItem>
) {
  const rank = member.rankId ? rankMap.get(member.rankId) ?? null : null;
  return {
    id: member.id,
    platformUserId: member.platformUserId ?? null,
    username: member.username,
    nickname: member.nickname,
    decoratedNick: member.decoratedNick ?? null,
    memberNumber: member.memberNumber ?? null,
    isGuest: member.isGuest,
    isActive: member.isActive,
    rankId: member.rankId ?? null,
    rank,
    rankExpiresAt: member.rankExpiresAt ? member.rankExpiresAt.toISOString() : null,
    nickColor: member.nickColor,
    msgColor: member.msgColor,
    msgBg: member.msgBg ?? null,
    vipStyleJson: member.vipStyleJson ?? null,
    isFeaturedVip: member.isFeaturedVip,
    avatarMediaId: member.avatarMediaId ?? null,
    coverMediaId: member.coverMediaId ?? null,
    nameBannerMediaId: member.nameBannerMediaId ?? null,
    statusBio: member.statusBio ?? null,
    country: member.country,
    likesCount: member.likesCount,
    points: member.points,
    ratingSum: member.ratingSum,
    ratingCount: member.ratingCount,
    pmDisabled: member.pmDisabled,
    alertsDisabled: member.alertsDisabled,
    isMutedUntil: member.isMutedUntil ? member.isMutedUntil.toISOString() : null,
    isWatched: member.isWatched,
    isStealth: member.isStealth,
    currentRoomId: member.currentRoomId ?? null,
    ipPrefix: maskIpHash(member.lastIpHash),
    deviceFingerprint: member.deviceFingerprint ?? null,
    previousNicksJson: Array.isArray(member.previousNicksJson) ? member.previousNicksJson : [],
    badgesJson: Array.isArray(member.badgesJson) ? member.badgesJson : [],
    lastSeenAt: member.lastSeenAt ? member.lastSeenAt.toISOString() : null,
    createdAt: member.createdAt.toISOString(),
  };
}

export function sanitizeRoomRow(
  room: typeof rooms.$inferSelect,
  slug: string,
  onlineCount = 0
) {
  return {
    id: room.id,
    name: room.name,
    description: room.description ?? null,
    welcomeMessage: room.welcomeMessage ?? null,
    isPasswordProtected: room.isPasswordProtected,
    minLikes: room.minLikes,
    maxUsers: room.maxUsers,
    voiceEnabled: room.voiceEnabled,
    maxMics: Math.max(0, Math.min(10, Number(room.maxMics ?? 5))),
    micMinLikes: room.micMinLikes,
    isTemporary: room.isTemporary,
    isFrozen: room.isFrozen,
    isDefault: room.isDefault,
    iconMediaId: room.iconMediaId ?? null,
    iconPreviewUrl: room.iconMediaId
      ? `/api/t/${slug}/admin/media/${room.iconMediaId}`
      : null,
    color: room.color,
    onlineCount,
    lastActivityAt: room.lastActivityAt.toISOString(),
    createdAt: room.createdAt.toISOString(),
  };
}

export function mediaUrlsFor(slug: string, mediaId: string | null | undefined) {
  if (!mediaId) {
    return { publicUrl: null, adminPreviewUrl: null };
  }
  return {
    publicUrl: `/api/t/${slug}/media/${mediaId}`,
    adminPreviewUrl: `/api/t/${slug}/admin/media/${mediaId}`,
  };
}
