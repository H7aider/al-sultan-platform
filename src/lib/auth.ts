import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { jwtVerify, SignJWT } from 'jose';
import { db } from '../db';
import { platformUsers } from '../db/schema';
import {
  ALL_PERMISSIONS_MASK,
  parsePermissionsMask,
  serializePermissionsMask,
  SUPPORT_DEFAULT_MASK,
} from './permissions';
import {
  createTenantScope,
  DalError,
  normalizeSlug,
  requireActiveTenantBySlug,
  type ResolvedTenant,
  type TenantScope,
} from './tenant-dal';

export const PLATFORM_COOKIE_NAME = 'alsultan_platform_session';
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
export const OVERRIDE_SESSION_TTL_SECONDS = 60 * 60 * 12;

export type PlatformRole = 'super_admin' | 'support' | 'owner';

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403,
    public readonly code:
      | 'UNAUTHORIZED'
      | 'INVALID_TOKEN'
      | 'FORBIDDEN_ROLE'
      | 'CROSS_TENANT_TOKEN'
      | 'SESSION_REVOKED'
      | 'MEMBER_INACTIVE'
      | 'TENANT_BANNED',
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface PlatformTokenPayload {
  scope: 'platform';
  userId: number;
  username: string;
  displayName: string;
  role: PlatformRole;
}

export interface TenantTokenPayload {
  scope: 'tenant';
  tenantId: number;
  slug: string;
  sessionId: string;
  memberId: number;
  username: string | null;
  nickname: string;
  roleKey: string;
  rankWeight: number;
  permissionsMask: string;
  isStealth: boolean;
  isGuest: boolean;
  isPlatformOverride: boolean;
  platformUserId: number | null;
  platformRole: PlatformRole | null;
}

export interface PlatformContext {
  userId: number;
  username: string;
  displayName: string;
  role: PlatformRole;
}

export interface TenantAuthContext {
  tenant: ResolvedTenant;
  scope: TenantScope;
  sessionId: string;
  sessionCreatedAt: Date;
  sessionLastActiveAt: Date;
  sessionClosingAt: Date | null;
  memberId: number;
  username: string;
  nickname: string;
  decoratedNick: string;
  roleKey: string;
  rankWeight: number;
  permissionsMask: bigint;
  isStealth: boolean;
  isGuest: boolean;
  isMutedUntil: Date | null;
  isPlatformOverride: boolean;
  platformUserId: number | null;
  platformRole: PlatformRole | null;
}

export function tenantCookieName(slug: string): string {
  return `alsultan_tenant_${normalizeSlug(slug)}`;
}

export function getAuthSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET ?? '';
  if (process.env.NODE_ENV === 'production') {
    if (secret.length < 32) {
      throw new Error('AUTH_SECRET must be >= 32 chars in production');
    }
    return new TextEncoder().encode(secret);
  }
  const effective =
    secret.length >= 16
      ? secret
      : 'al-sultan-dev-fallback-secret-do-not-use-in-prod-32b';
  return new TextEncoder().encode(effective);
}

export async function signPlatformToken(
  payload: PlatformTokenPayload,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS
): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('alsultan-platform')
    .setAudience('platform')
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(getAuthSecret());
}

export async function verifyPlatformToken(
  token: string
): Promise<PlatformTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, getAuthSecret(), {
      issuer: 'alsultan-platform',
      audience: 'platform',
    });

    if (
      payload.scope !== 'platform' ||
      typeof payload.userId !== 'number' ||
      typeof payload.username !== 'string' ||
      typeof payload.displayName !== 'string' ||
      (payload.role !== 'super_admin' &&
        payload.role !== 'support' &&
        payload.role !== 'owner')
    ) {
      throw new AuthError(401, 'INVALID_TOKEN', 'رمز جلسة المنصة غير صالح');
    }

    return {
      scope: 'platform',
      userId: payload.userId,
      username: payload.username,
      displayName: payload.displayName,
      role: payload.role,
    };
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError(401, 'INVALID_TOKEN', 'انتهت الجلسة أو الرمز غير صالح');
  }
}

export async function signTenantToken(
  payload: TenantTokenPayload,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS
): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('alsultan-platform')
    .setAudience('tenant')
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(getAuthSecret());
}

export async function verifyTenantToken(
  token: string
): Promise<TenantTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, getAuthSecret(), {
      issuer: 'alsultan-platform',
      audience: 'tenant',
    });

    if (
      payload.scope !== 'tenant' ||
      typeof payload.tenantId !== 'number' ||
      typeof payload.slug !== 'string' ||
      typeof payload.sessionId !== 'string' ||
      typeof payload.memberId !== 'number' ||
      typeof payload.nickname !== 'string' ||
      typeof payload.roleKey !== 'string' ||
      typeof payload.rankWeight !== 'number' ||
      typeof payload.permissionsMask !== 'string'
    ) {
      throw new AuthError(401, 'INVALID_TOKEN', 'رمز جلسة الشات غير صالح');
    }

    return {
      scope: 'tenant',
      tenantId: payload.tenantId,
      slug: payload.slug,
      sessionId: payload.sessionId,
      memberId: payload.memberId,
      username: typeof payload.username === 'string' ? payload.username : null,
      nickname: payload.nickname,
      roleKey: payload.roleKey,
      rankWeight: payload.rankWeight,
      permissionsMask: payload.permissionsMask,
      isStealth: Boolean(payload.isStealth),
      isGuest: Boolean(payload.isGuest),
      isPlatformOverride: Boolean(payload.isPlatformOverride),
      platformUserId:
        typeof payload.platformUserId === 'number' ? payload.platformUserId : null,
      platformRole:
        payload.platformRole === 'super_admin' ||
        payload.platformRole === 'support' ||
        payload.platformRole === 'owner'
          ? payload.platformRole
          : null,
    };
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError(401, 'INVALID_TOKEN', 'انتهت جلسة الشات أو الرمز غير صالح');
  }
}

export function parseCookieHeader(cookieHeader: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        map.set(key, decodeURIComponent(val));
      } catch {
        map.set(key, val);
      }
    }
  }
  return map;
}

function extractTokenFromRequest(req: Request, cookieName: string): string | null {
  const cookies = parseCookieHeader(req.headers.get('cookie'));
  const cookieVal = cookies.get(cookieName);
  if (cookieVal && cookieVal.trim()) {
    return cookieVal.trim();
  }

  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  return null;
}

export async function requirePlatformAuth(
  req: Request,
  allowedRoles?: readonly PlatformRole[]
): Promise<PlatformContext> {
  const token = extractTokenFromRequest(req, PLATFORM_COOKIE_NAME);
  if (!token) {
    throw new AuthError(401, 'UNAUTHORIZED', 'يرجى تسجيل الدخول إلى منصة السلطان');
  }

  const payload = await verifyPlatformToken(token);
  const [user] = await db
    .select()
    .from(platformUsers)
    .where(eq(platformUsers.id, payload.userId))
    .limit(1);

  if (!user || !user.isActive) {
    throw new AuthError(401, 'UNAUTHORIZED', 'الحساب غير نشط أو غير موجود');
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    throw new AuthError(403, 'FORBIDDEN_ROLE', 'لا تملك صلاحية الوصول إلى هذه اللوحة');
  }

  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
  };
}

export async function requireTenantAuth(
  req: Request,
  slug: string
): Promise<TenantAuthContext> {
  const tenant = await requireActiveTenantBySlug(slug);
  const cookieName = tenantCookieName(tenant.slug);
  const token = extractTokenFromRequest(req, cookieName);

  if (!token) {
    throw new AuthError(401, 'UNAUTHORIZED', 'يرجى تسجيل الدخول إلى هذا الشات أولاً');
  }

  const payload = await verifyTenantToken(token);

  if (payload.tenantId !== tenant.id || payload.slug !== tenant.slug) {
    throw new AuthError(
      403,
      'CROSS_TENANT_TOKEN',
      'لا يمكن استخدام جلسة شات آخر هنا'
    );
  }

  const scope = createTenantScope(tenant.id);
  const session = await scope.getActiveSession(payload.sessionId);
  if (!session || session.memberId !== payload.memberId) {
    throw new AuthError(401, 'SESSION_REVOKED', 'تم إنهاء جلستك أو انتهت صلاحيتها');
  }

  const member = await scope.getMemberById(payload.memberId);
  if (!member || !member.isActive) {
    throw new AuthError(401, 'MEMBER_INACTIVE', 'العضوية غير نشطة أو غير موجودة');
  }

  let effectivePlatformRole: PlatformRole | null = null;
  if (payload.isPlatformOverride && payload.platformUserId) {
    const [pUser] = await db
      .select()
      .from(platformUsers)
      .where(eq(platformUsers.id, payload.platformUserId))
      .limit(1);
    if (!pUser || !pUser.isActive) {
      throw new AuthError(401, 'UNAUTHORIZED', 'حساب المنصة غير نشط');
    }
    effectivePlatformRole = pUser.role;
  }

  const clientIp = extractClientIp(req);
  const requestIpHash = clientIp !== null ? hashIp(clientIp) : null;
  const effectiveFingerprint =
    normalizeDeviceFingerprint(req.headers.get('x-device-fingerprint')) ??
    session.deviceFingerprint ??
    member.deviceFingerprint;

  if (effectivePlatformRole !== 'super_admin') {
    const activeBan = await scope.checkActiveBan({
      memberId: member.id,
      ipHash: requestIpHash,
      deviceFingerprint: effectiveFingerprint,
      nickname: member.nickname,
      username: member.username,
    });

    if (activeBan) {
      throw new AuthError(
        403,
        'TENANT_BANNED',
        activeBan.ban.reason || 'أنت محظور من دخول هذا الشات',
        {
          expiresAt: activeBan.ban.expiresAt,
          matchedBy: activeBan.matchedBy,
        }
      );
    }
  }

  let roleKey = payload.roleKey;
  let rankWeight = payload.rankWeight;
  let permissionsMask = parsePermissionsMask(payload.permissionsMask);

  if (effectivePlatformRole === 'super_admin') {
    roleKey = 'super_admin';
    rankWeight = 999_999;
    permissionsMask = ALL_PERMISSIONS_MASK;
  } else if (effectivePlatformRole === 'support') {
    roleKey = 'support';
    rankWeight = 999_990;
    permissionsMask = SUPPORT_DEFAULT_MASK;
  } else if (member.rankId) {
    const liveRank = await scope.getRankById(member.rankId);
    if (liveRank) {
      const rankExpired =
        member.rankExpiresAt !== null && member.rankExpiresAt <= new Date();
      if (!rankExpired) {
        roleKey = liveRank.keyName;
        rankWeight = liveRank.weight;
        permissionsMask = parsePermissionsMask(liveRank.permissionsMask);
      } else {
        roleKey = member.isGuest ? 'visitor' : 'member';
        rankWeight = member.isGuest ? 0 : 10;
        permissionsMask = 0n;
      }
    } else {
      roleKey = member.isGuest ? 'visitor' : 'member';
      rankWeight = member.isGuest ? 0 : 10;
      permissionsMask = 0n;
    }
  } else {
    roleKey = member.isGuest ? 'visitor' : 'member';
    rankWeight = member.isGuest ? 0 : 10;
    permissionsMask = 0n;
  }

  return {
    tenant,
    scope,
    sessionId: session.id,
    sessionCreatedAt: session.createdAt,
    sessionLastActiveAt: session.lastActiveAt,
    sessionClosingAt: session.closingAt ?? null,
    memberId: member.id,
    username: member.username,
    nickname: member.nickname,
    decoratedNick: member.decoratedNick ?? member.nickname,
    roleKey,
    rankWeight,
    permissionsMask,
    isStealth: Boolean(member.isStealth),
    isGuest: member.isGuest,
    isMutedUntil: member.isMutedUntil,
    isPlatformOverride: payload.isPlatformOverride,
    platformUserId: payload.platformUserId,
    platformRole: effectivePlatformRole,
  };
}

export function buildPlatformCookie(
  token: string,
  maxAge = DEFAULT_SESSION_TTL_SECONDS
) {
  return {
    name: PLATFORM_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  };
}

export function clearPlatformCookie() {
  return buildPlatformCookie('', 0);
}

export function buildTenantCookie(
  slug: string,
  token: string,
  maxAge = DEFAULT_SESSION_TTL_SECONDS
) {
  return {
    name: tenantCookieName(slug),
    value: token,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  };
}

export function clearTenantCookie(slug: string) {
  return buildTenantCookie(slug, '', 0);
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function extractClientIp(req: Request): string | null {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first && first.toLowerCase() !== 'unknown') return first;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp && realIp.toLowerCase() !== 'unknown') return realIp;
  return null;
}

export function hashIp(ip: string): string {
  return crypto
    .createHmac('sha256', getAuthSecret())
    .update(ip.trim())
    .digest('hex');
}

export function normalizeDeviceFingerprint(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
  if (trimmed.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return crypto.createHash('sha256').update(trimmed).digest('hex');
  }
  return trimmed;
}

export function buildTenantPayloadFromRecord(params: {
  tenantId: number;
  slug: string;
  sessionId: string;
  memberId: number;
  username: string | null;
  nickname: string;
  roleKey: string;
  rankWeight: number;
  permissionsMask: bigint;
  isStealth: boolean;
  isGuest: boolean;
  isPlatformOverride?: boolean;
  platformUserId?: number | null;
  platformRole?: PlatformRole | null;
}): TenantTokenPayload {
  return {
    scope: 'tenant',
    tenantId: params.tenantId,
    slug: params.slug,
    sessionId: params.sessionId,
    memberId: params.memberId,
    username: params.username,
    nickname: params.nickname,
    roleKey: params.roleKey,
    rankWeight: params.rankWeight,
    permissionsMask: serializePermissionsMask(params.permissionsMask),
    isStealth: params.isStealth,
    isGuest: params.isGuest,
    isPlatformOverride: params.isPlatformOverride ?? false,
    platformUserId: params.platformUserId ?? null,
    platformRole: params.platformRole ?? null,
  };
}

export function authErrorResponse(err: unknown): Response {
  if (err instanceof AuthError) {
    return Response.json(
      { error: err.message, code: err.code, details: err.details ?? null },
      { status: err.status }
    );
  }
  if (err instanceof DalError) {
    return Response.json(
      { error: err.message, code: err.code, details: err.details ?? null },
      { status: err.status }
    );
  }
  console.error('[authErrorResponse] Unexpected error:', err);
  return Response.json(
    { error: 'حدث خطأ داخلي في الخادم', code: 'INTERNAL_ERROR' },
    { status: 500 }
  );
}
