import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers, tenantMembers, tenants } from '@/db/schema';
import { normalizeArabicIdentifier } from '@/lib/arabic';
import { normalizeCountryCode } from '@/lib/countries';
import { normalizeNickGradient } from '@/lib/name-gradients';
import {
  AuthError,
  buildTenantCookie,
  buildTenantPayloadFromRecord,
  DEFAULT_SESSION_TTL_SECONDS,
  extractClientIp,
  hashIp,
  normalizeDeviceFingerprint,
  OVERRIDE_SESSION_TTL_SECONDS,
  requirePlatformAuth,
  signTenantToken,
} from '@/lib/auth';
import {
  ALL_PERMISSIONS_MASK,
  decodePermissions,
  DEFAULT_RANK_TIERS,
  serializePermissionsMask,
  SUPPORT_DEFAULT_MASK,
} from '@/lib/permissions';
import { createTenantScope } from '@/lib/tenant-dal';
import { emitRoomPresenceMessage } from '@/components/chat/server/chat-helpers';
import { handleApiError, jsonError } from './http';
import { parseJsonBody, parsePositiveIntId } from './validation';

export async function handleEnterTenant(
  req: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req);
    const { id: rawId } = await context.params;
    const tenantId = parsePositiveIntId(rawId);
    if (!tenantId) {
      return jsonError(400, 'INVALID_TENANT_ID', 'معرف الشات غير صالح');
    }

    const bodyResult = await parseJsonBody(req, { allowEmpty: true });
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    const body = bodyResult.data;

    if (body.stealth !== undefined && typeof body.stealth !== 'boolean') {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'قيمة الوضع المخفي (stealth) يجب أن تكون منطقية (true أو false)',
        { stealth: 'invalid_type' }
      );
    }

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    if (!tenant || tenant.status === 'archived') {
      return jsonError(404, 'TENANT_NOT_FOUND', 'الشات المطلوب غير موجود');
    }

    if (tenant.status === 'suspended') {
      return jsonError(
        403,
        'TENANT_SUSPENDED',
        'هذا الشات موقوف مؤقتاً — يرجى تفعيله من لوحة المدير الأعلى أولاً'
      );
    }

    const scope = createTenantScope(tenant.id);
    const settings = await scope.getSettings();
    const roomsList = await scope.listRooms();
    const defaultRoomId =
      settings?.defaultRoomId ??
      roomsList.find((r) => r.isDefault)?.id ??
      roomsList[0]?.id ??
      null;

    let isPlatformOverride = false;
    let platformRole: 'super_admin' | 'support' | null = null;
    let roleKey = 'owner';
    let rankWeight = 100;
    let permissionsMask = ALL_PERMISSIONS_MASK;
    let ttlSeconds = DEFAULT_SESSION_TTL_SECONDS;
    let isStealth = false;
    let auditAction = 'platform.tenant.owner_enter';

    let member: typeof tenantMembers.$inferSelect | null =
      await scope.getMemberByPlatformUserId(auth.userId);

    const [platformUserRow] = await db
      .select({
        profileJson: platformUsers.profileJson,
        displayName: platformUsers.displayName,
      })
      .from(platformUsers)
      .where(eq(platformUsers.id, auth.userId))
      .limit(1);

    const rawProfile =
      platformUserRow?.profileJson && typeof platformUserRow.profileJson === 'object'
        ? (platformUserRow.profileJson as Record<string, unknown>)
        : {};

    if (auth.role === 'super_admin') {
      isPlatformOverride = true;
      platformRole = 'super_admin';
      roleKey = 'super_admin';
      rankWeight = 999;
      permissionsMask = ALL_PERMISSIONS_MASK;
      ttlSeconds = OVERRIDE_SESSION_TTL_SECONDS;
      const identityMode =
        body.identityMode === 'stealth' || body.stealth === true ? 'stealth' : 'official';
      isStealth = identityMode === 'stealth';
      auditAction = 'platform.tenant.super_override_enter';

      const chatNick =
        typeof rawProfile.chatNickname === 'string' && rawProfile.chatNickname.trim().length > 0
          ? rawProfile.chatNickname.trim().slice(0, 60)
          : (platformUserRow?.displayName || auth.displayName || 'حيدر ادارة المنصة').trim();
      const customCountry = normalizeCountryCode(
        typeof rawProfile.country === 'string' ? rawProfile.country : null,
        'IQ'
      );
      const customNickColor =
        typeof rawProfile.nickColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(rawProfile.nickColor.trim())
          ? rawProfile.nickColor.trim()
          : '#f59e0b';
      const customNickGradient = normalizeNickGradient(rawProfile.nickGradient);
      const customStatusBio =
        typeof rawProfile.statusBio === 'string' && rawProfile.statusBio.trim().length > 0
          ? rawProfile.statusBio.trim().slice(0, 140)
          : 'إدارة المنصة';

      const ownerRank = await scope.getRankByKey('owner');
      const sysUsername = `__platform_super_${auth.userId}`;
      if (!member) {
        member = await scope.getMemberByUsername(sysUsername);
      }

      if (!member) {
        member = await scope.createMember({
          platformUserId: auth.userId,
          username: sysUsername,
          nickname: chatNick,
          decoratedNick: `👑 ${chatNick}`,
          isGuest: false,
          rankId: ownerRank?.id ?? null,
          nickColor: customNickColor,
          nickGradient: customNickGradient,
          msgColor: '#fef3c7',
          statusBio: customStatusBio,
          country: customCountry,
          currentRoomId: defaultRoomId,
          isStealth,
        });
      } else {
        member = await scope.updateMember(member.id, {
          platformUserId: auth.userId,
          nickname: chatNick,
          nicknameNormalized: normalizeArabicIdentifier(chatNick),
          decoratedNick: `👑 ${chatNick}`,
          country: customCountry,
          nickColor: customNickColor,
          nickGradient: customNickGradient,
          statusBio: customStatusBio,
          isActive: true,
          isStealth,
          currentRoomId: member.currentRoomId ?? defaultRoomId,
        });
      }
    } else if (auth.role === 'support') {
      isPlatformOverride = true;
      platformRole = 'support';
      roleKey = 'support';
      rankWeight = 900;
      permissionsMask = SUPPORT_DEFAULT_MASK;
      ttlSeconds = OVERRIDE_SESSION_TTL_SECONDS;
      isStealth = false;
      auditAction = 'platform.tenant.support_enter';

      const superRank = await scope.getRankByKey('super');
      const sysUsername = `__platform_support_${auth.userId}`;
      if (!member) {
        member = await scope.getMemberByUsername(sysUsername);
      }

      if (!member) {
        member = await scope.createMember({
          platformUserId: auth.userId,
          username: sysUsername,
          nickname: auth.displayName || 'دعم فني المنصة',
          decoratedNick: `🛡️ ${auth.displayName || 'دعم فني المنصة'}`,
          isGuest: false,
          rankId: superRank?.id ?? null,
          nickColor: '#38bdf8',
          msgColor: '#e0f2fe',
          currentRoomId: defaultRoomId,
          isStealth,
        });
      } else {
        member = await scope.updateMember(member.id, {
          platformUserId: auth.userId,
          isActive: true,
          isStealth,
          currentRoomId: member.currentRoomId ?? defaultRoomId,
        });
      }
    } else {
      // Owner entry: must own this tenant
      if (tenant.ownerUserId !== auth.userId) {
        throw new AuthError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية الدخول كمالك لهذا الشات'
        );
      }

      isStealth = body.stealth === true;

      let ownerRank = await scope.getRankByKey('owner');
      if (!ownerRank) {
        const ownerTier = DEFAULT_RANK_TIERS[0];
        ownerRank = await scope.upsertRank({
          keyName: ownerTier.keyName,
          nameAr: ownerTier.nameAr,
          weight: ownerTier.weight,
          color: ownerTier.color,
          badgeIcon: ownerTier.badgeIcon,
          permissionsMask: serializePermissionsMask(ownerTier.mask),
          permissionsJson: decodePermissions(ownerTier.mask),
          isSystem: ownerTier.isSystem,
        });
      }

      if (!member) {
        const byUsername = await scope.getMemberByUsername(auth.username);
        if (byUsername && byUsername.platformUserId === auth.userId) {
          member = byUsername;
        }
      }

      if (!member) {
        const ownerUsernameCandidate =
          (await scope.getMemberByUsername(auth.username)) === null
            ? auth.username
            : `__platform_owner_${auth.userId}`;
        member = await scope.createMember({
          platformUserId: auth.userId,
          username: ownerUsernameCandidate,
          nickname: auth.displayName,
          decoratedNick: `👑 ${auth.displayName}`,
          passwordHash: null,
          isGuest: false,
          rankId: ownerRank?.id ?? null,
          nickColor: '#f59e0b',
          msgColor: '#fef3c7',
          currentRoomId: defaultRoomId,
          isStealth,
        });
      } else {
        member = await scope.updateMember(member.id, {
          platformUserId: auth.userId,
          rankId: ownerRank?.id ?? member.rankId,
          isActive: true,
          isStealth,
          currentRoomId: member.currentRoomId ?? defaultRoomId,
        });
      }
    }

    if (!member) {
      return jsonError(500, 'MEMBER_SYNC_FAILED', 'تعذر تجهيز عضوية الدخول للشات');
    }

    const clientIp = extractClientIp(req);
    const ipHash = clientIp ? hashIp(clientIp) : null;
    const deviceFingerprint = normalizeDeviceFingerprint(
      req.headers.get('x-device-fingerprint')
    );
    const userAgent = req.headers.get('user-agent')?.slice(0, 255) ?? null;

    const sessionId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    const createdSession = await scope.createSession({
      id: sessionId,
      memberId: member.id,
      platformUserId: auth.userId,
      nicknameSnapshot: member.nickname,
      ipHash,
      deviceFingerprint,
      userAgent,
      isStealth,
      expiresAt,
    });

    if (!createdSession) {
      return jsonError(500, 'SESSION_CREATE_FAILED', 'تعذر إنشاء جلسة الشات');
    }

    const entryRoomId = member.currentRoomId ?? defaultRoomId;
    if (entryRoomId && !isStealth) {
      await emitRoomPresenceMessage(scope, {
        roomId: entryRoomId,
        member: { ...member, isStealth: false },
        kind: 'join',
      });
    }

    await scope.writeAuditLog({
      actorPlatformUserId: auth.userId,
      actorMemberId: member.id,
      actorLabel: auth.displayName,
      action: auditAction,
      targetType: 'tenant',
      targetId: String(tenant.id),
      targetLabel: tenant.slug,
      reason: isPlatformOverride
        ? auth.role === 'super_admin'
          ? 'دخول بصفتي المدير الأعلى العام'
          : 'دخول كدعم فني للمنصة'
        : 'دخول مالك الشات',
      metadataJson: {
        platformRole: auth.role,
        isPlatformOverride,
        isStealth,
        sessionId,
      },
    });

    const tokenPayload = buildTenantPayloadFromRecord({
      tenantId: tenant.id,
      slug: tenant.slug,
      sessionId,
      memberId: member.id,
      username: member.username,
      nickname: member.nickname,
      roleKey,
      rankWeight,
      permissionsMask,
      isStealth,
      isGuest: false,
      isPlatformOverride,
      platformUserId: auth.userId,
      platformRole,
    });

    const token = await signTenantToken(tokenPayload, ttlSeconds);
    const cookieConfig = buildTenantCookie(tenant.slug, token, ttlSeconds);

    const res = NextResponse.json({
      ok: true,
      redirectUrl: `/c/${tenant.slug}`,
      adminUrl: auth.role !== 'support' ? `/c/${tenant.slug}/admin` : null,
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
      },
      entryRole: auth.role,
      roleKey,
      rankWeight,
      isPlatformOverride,
      isStealth,
    });
    res.cookies.set(cookieConfig);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
