import { cookies, headers } from 'next/headers';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { platformUsers } from '@/db/schema';
import {
  AuthError,
  extractClientIp,
  hashIp,
  normalizeDeviceFingerprint,
  parseCookieHeader,
  PLATFORM_COOKIE_NAME,
  requirePlatformAuth,
  requireTenantAuth,
  tenantCookieName,
  type PlatformRole,
} from '@/lib/auth';
import {
  ALL_PERMISSIONS_MASK,
  decodePermissions,
  hasPermission,
  type PermissionKey,
} from '@/lib/permissions';
import {
  createTenantScope,
  DalError,
  requireActiveTenantBySlug,
  resolveTenantBySlug,
  type ResolvedTenant,
  type TenantScope,
} from '@/lib/tenant-dal';
import type { AdminActorSummary, AdminTenantSummary } from './types';

export interface AdminAuthContext {
  tenant: ResolvedTenant;
  scope: TenantScope;
  actorMemberId: number | null;
  actorPlatformUserId: number | null;
  actorLabel: string;
  roleKey: string;
  rankWeight: number;
  permissionsMask: bigint;
  platformRole: PlatformRole | null;
  authSource: 'tenant' | 'platform';
}

export type ServerAdminContextResult =
  | {
      ok: true;
      ctx: AdminAuthContext;
      actorSummary: AdminActorSummary;
      tenantSummary: AdminTenantSummary;
    }
  | {
      ok: false;
      status: 400 | 401 | 403 | 404 | 500;
      code: string;
      message: string;
      tenantPublicName: string | null;
    };

async function evaluatePlatformFallback(
  req: Request,
  tenant: ResolvedTenant
): Promise<AdminAuthContext> {
  const platform = await requirePlatformAuth(req);
  const scope = createTenantScope(tenant.id);

  if (platform.role === 'super_admin') {
    const linkedMember = await scope.getMemberByPlatformUserId(platform.userId);
    return {
      tenant,
      scope,
      actorMemberId: linkedMember?.id ?? null,
      actorPlatformUserId: platform.userId,
      actorLabel: linkedMember?.nickname ?? platform.displayName ?? platform.username,
      roleKey: 'super_admin',
      rankWeight: 999,
      permissionsMask: ALL_PERMISSIONS_MASK,
      platformRole: 'super_admin',
      authSource: 'platform',
    };
  }

  if (platform.role === 'owner') {
    if (tenant.ownerUserId !== platform.userId) {
      throw new AuthError(403, 'FORBIDDEN_ROLE', 'هذا الشات لا يتبع حسابك');
    }

    const linkedMember = await scope.getMemberByPlatformUserId(platform.userId);
    if (linkedMember && !linkedMember.isActive) {
      throw new AuthError(401, 'MEMBER_INACTIVE', 'العضوية غير نشطة أو غير موجودة');
    }

    if (linkedMember) {
      const clientIp = extractClientIp(req);
      const requestIpHash = clientIp !== null ? hashIp(clientIp) : null;
      const effectiveFingerprint =
        normalizeDeviceFingerprint(req.headers.get('x-device-fingerprint')) ??
        linkedMember.deviceFingerprint;

      const activeBan = await scope.checkActiveBan({
        memberId: linkedMember.id,
        ipHash: requestIpHash,
        deviceFingerprint: effectiveFingerprint,
        nickname: linkedMember.nickname,
        username: linkedMember.username,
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

    return {
      tenant,
      scope,
      actorMemberId: linkedMember?.id ?? null,
      actorPlatformUserId: platform.userId,
      actorLabel: linkedMember?.nickname ?? platform.displayName ?? platform.username,
      roleKey: 'owner',
      rankWeight: 100,
      permissionsMask: ALL_PERMISSIONS_MASK,
      platformRole: 'owner',
      authSource: 'platform',
    };
  }

  throw new AuthError(
    403,
    'FORBIDDEN_ROLE',
    'حساب الدعم الفني يتطلب رمز دخول إداري مصرحاً لهذا الشات'
  );
}

export async function requireTenantAdminAuth(
  req: Request,
  slug: string,
  opts?: { requiredPermission?: PermissionKey; ownerOnly?: boolean }
): Promise<AdminAuthContext> {
  const tenant = await requireActiveTenantBySlug(slug);
  const cookiesMap = parseCookieHeader(req.headers.get('cookie'));
  const tCookieName = tenantCookieName(tenant.slug);
  const hasTenantCookie = Boolean(cookiesMap.get(tCookieName)?.trim());
  const authHeader = req.headers.get('authorization');
  const hasBearer = Boolean(
    authHeader && authHeader.toLowerCase().startsWith('bearer ') && authHeader.slice(7).trim()
  );
  const hasPlatformCookie = Boolean(cookiesMap.get(PLATFORM_COOKIE_NAME)?.trim());

  let adminCtx: AdminAuthContext | null = null;

  if (hasTenantCookie || hasBearer) {
    try {
      const tCtx = await requireTenantAuth(req, tenant.slug);
      const isAuthorizedTenantActor =
        tCtx.platformRole === 'super_admin' ||
        tCtx.rankWeight >= 100 ||
        hasPermission(tCtx, 'ADMIN_PANEL');

      if (isAuthorizedTenantActor) {
        adminCtx = {
          tenant: tCtx.tenant,
          scope: tCtx.scope,
          actorMemberId: tCtx.memberId,
          actorPlatformUserId: tCtx.platformUserId,
          actorLabel: tCtx.nickname || tCtx.username,
          roleKey: tCtx.roleKey,
          rankWeight: tCtx.rankWeight,
          permissionsMask: tCtx.permissionsMask,
          platformRole: tCtx.platformRole,
          authSource: 'tenant',
        };
      } else if (!hasBearer && hasPlatformCookie) {
        adminCtx = await evaluatePlatformFallback(req, tenant);
      } else {
        throw new AuthError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية الوصول إلى لوحة إدارة الشات'
        );
      }
    } catch (err) {
      if (err instanceof AuthError) {
        if (err.code === 'CROSS_TENANT_TOKEN' || err.code === 'TENANT_BANNED') {
          throw err;
        }
        if (
          (err.code === 'UNAUTHORIZED' ||
            err.code === 'INVALID_TOKEN' ||
            err.code === 'SESSION_REVOKED') &&
          !hasBearer &&
          hasPlatformCookie
        ) {
          adminCtx = await evaluatePlatformFallback(req, tenant);
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }
  } else {
    adminCtx = await evaluatePlatformFallback(req, tenant);
  }

  if (opts?.ownerOnly) {
    const isOwnerLevel =
      adminCtx.platformRole === 'super_admin' || adminCtx.rankWeight >= 100;
    if (!isOwnerLevel) {
      throw new AuthError(
        403,
        'FORBIDDEN_ROLE',
        'هذا الإجراء متاح لصاحب الشات أو المدير الأعلى فقط'
      );
    }
  }

  if (opts?.requiredPermission) {
    const allowed =
      adminCtx.platformRole === 'super_admin' ||
      adminCtx.rankWeight >= 100 ||
      hasPermission(adminCtx, opts.requiredPermission);

    if (!allowed) {
      throw new AuthError(
        403,
        'FORBIDDEN_ROLE',
        'لا تملك الصلاحية المطلوبة لتنفيذ هذا الإجراء'
      );
    }
  }

  return adminCtx;
}

export async function resolveTargetPlatformRole(
  platformUserId: number | null | undefined
): Promise<PlatformRole | null> {
  if (!platformUserId) return null;
  const [pUser] = await db
    .select({ role: platformUsers.role })
    .from(platformUsers)
    .where(eq(platformUsers.id, platformUserId))
    .limit(1);
  return pUser?.role ?? null;
}

export function toActorSummary(ctx: AdminAuthContext): AdminActorSummary {
  return {
    memberId: ctx.actorMemberId,
    platformUserId: ctx.actorPlatformUserId,
    label: ctx.actorLabel,
    roleKey: ctx.roleKey,
    rankWeight: ctx.rankWeight,
    platformRole: ctx.platformRole,
    permissions: decodePermissions(ctx.permissionsMask),
    isFullOwner: ctx.platformRole === 'super_admin' || ctx.rankWeight >= 100,
  };
}

export function toTenantSummary(tenant: ResolvedTenant): AdminTenantSummary {
  return {
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    plan: tenant.plan,
    maxRooms: tenant.maxRooms,
    maxOnline: tenant.maxOnline,
    maxStorageMb: tenant.maxStorageMb,
    logoMediaId: tenant.logoMediaId,
  };
}

export async function getServerAdminContext(
  slug: string
): Promise<ServerAdminContextResult> {
  let tenantPublicName: string | null = null;
  try {
    const resolved = await resolveTenantBySlug(slug, { includeSuspended: true });
    if (resolved) {
      tenantPublicName = resolved.name;
    }

    const cookieStore = await cookies();
    const headerStore = await headers();
    const serializedCookies = cookieStore
      .getAll()
      .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
      .join('; ');

    const reqHeaders = new Headers();
    if (serializedCookies) {
      reqHeaders.set('cookie', serializedCookies);
    }
    const xff = headerStore.get('x-forwarded-for');
    if (xff) reqHeaders.set('x-forwarded-for', xff);
    const xri = headerStore.get('x-real-ip');
    if (xri) reqHeaders.set('x-real-ip', xri);

    const syntheticReq = new Request(`https://localhost/c/${encodeURIComponent(slug)}/admin`, {
      method: 'GET',
      headers: reqHeaders,
    });

    const ctx = await requireTenantAdminAuth(syntheticReq, slug);
    return {
      ok: true,
      ctx,
      actorSummary: toActorSummary(ctx),
      tenantSummary: toTenantSummary(ctx.tenant),
    };
  } catch (err) {
    if (err instanceof AuthError) {
      return {
        ok: false,
        status: err.status,
        code: err.code,
        message: err.message,
        tenantPublicName,
      };
    }
    if (err instanceof DalError) {
      return {
        ok: false,
        status: err.status === 409 ? 403 : err.status,
        code: err.code,
        message: err.message,
        tenantPublicName,
      };
    }
    console.error('[getServerAdminContext] Unexpected error:', err);
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: 'تعذر التحقق من صلاحية الوصول',
      tenantPublicName,
    };
  }
}
