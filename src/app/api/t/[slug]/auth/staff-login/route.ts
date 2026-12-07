import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers } from '@/db/schema';
import {
  authErrorResponse,
  buildTenantCookie,
  buildTenantPayloadFromRecord,
  DEFAULT_SESSION_TTL_SECONDS,
  extractClientIp,
  hashIp,
  normalizeDeviceFingerprint,
  signTenantToken,
  verifyPassword,
  type PlatformRole,
} from '@/lib/auth';
import { detectCountryFromRequest } from '@/lib/countries';
import { hasPermission } from '@/lib/permissions';
import { createTenantScope, requireActiveTenantBySlug } from '@/lib/tenant-dal';
import {
  emitRoomPresenceMessage,
  ensurePlatformMemberInTenant,
  getPlatformRolesMap,
  getRouteParams,
  resolveDefaultRoomId,
  resolveMemberEffectiveRank,
} from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const tenant = await requireActiveTenantBySlug(slug);
    const scope = createTenantScope(tenant.id);

    const body = (await req.json().catch(() => ({}))) as {
      username?: string;
      password?: string;
      isStealth?: boolean;
      deviceFingerprint?: string;
    };

    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return NextResponse.json(
        { error: 'يرجى إدخال اسم المستخدم وكلمة المرور', code: 'MISSING_CREDENTIALS' },
        { status: 400 }
      );
    }

    const defaultRoomId = await resolveDefaultRoomId(scope);
    const ranksList = await scope.listRanks();
    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));

    let member = await scope.getMemberByUsername(username);
    let isPlatformOverride = false;
    let effectivePlatformRole: PlatformRole | null = null;
    let authenticated = false;

    if (member && member.isActive && !member.isGuest && member.passwordHash) {
      if (await verifyPassword(password, member.passwordHash)) {
        authenticated = true;
        if (member.platformUserId) {
          const rolesMap = await getPlatformRolesMap([member.platformUserId]);
          const r = rolesMap.get(member.platformUserId) ?? null;
          if (r === 'super_admin' || r === 'support') {
            effectivePlatformRole = r;
            isPlatformOverride = true;
          }
        }
      }
    }

    if (!authenticated) {
      const [pUser] = await db
        .select()
        .from(platformUsers)
        .where(eq(platformUsers.username, username))
        .limit(1);

      if (pUser && pUser.isActive && (await verifyPassword(password, pUser.passwordHash))) {
        const allowedPlatform =
          pUser.role === 'super_admin' ||
          pUser.role === 'support' ||
          (pUser.role === 'owner' && pUser.id === tenant.ownerUserId);

        if (!allowedPlatform) {
          return NextResponse.json(
            { error: 'هذا الحساب غير مخول لإدارة هذا الشات', code: 'STAFF_ONLY' },
            { status: 403 }
          );
        }

        authenticated = true;
        isPlatformOverride = true;
        effectivePlatformRole = pUser.role;
        member = await ensurePlatformMemberInTenant(scope, pUser, defaultRoomId);
      }
    }

    if (!authenticated || !member) {
      return NextResponse.json(
        { error: 'بيانات دخول الإدارة غير صحيحة', code: 'INVALID_CREDENTIALS' },
        { status: 401 }
      );
    }

    const effRank = resolveMemberEffectiveRank(member, ranksMap, effectivePlatformRole);
    const isStaff =
      effRank.rankWeight >= 50 ||
      effectivePlatformRole === 'super_admin' ||
      effectivePlatformRole === 'support' ||
      hasPermission(
        {
          memberId: member.id,
          rankWeight: effRank.rankWeight,
          permissionsMask: effRank.permissionsMask,
          platformRole: effectivePlatformRole,
        },
        'ADMIN_PANEL'
      );

    if (!isStaff) {
      return NextResponse.json(
        {
          error: 'بوابة دخول الإدارة مخصصة للمراقبين والسوابر والمالك فقط',
          code: 'STAFF_ONLY',
        },
        { status: 403 }
      );
    }

    const clientIp = extractClientIp(req);
    const ipHash = clientIp ? hashIp(clientIp) : null;
    const fp = normalizeDeviceFingerprint(
      body.deviceFingerprint ?? req.headers.get('x-device-fingerprint')
    );

    if (effectivePlatformRole !== 'super_admin') {
      const activeBan = await scope.checkActiveBan({
        memberId: member.id,
        ipHash,
        deviceFingerprint: fp,
        nickname: member.nickname,
        username: member.username,
      });
      if (activeBan) {
        return NextResponse.json(
          {
            error: activeBan.ban.reason || 'أنت محظور من دخول هذا الشات',
            code: 'TENANT_BANNED',
          },
          { status: 403 }
        );
      }
    }

    const requestedStealth = Boolean(body.isStealth);
    if (requestedStealth) {
      const canStealth = hasPermission(
        {
          memberId: member.id,
          rankWeight: effRank.rankWeight,
          permissionsMask: effRank.permissionsMask,
          platformRole: effectivePlatformRole,
        },
        'STEALTH_MODE'
      );
      if (!canStealth) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية الدخول بالوضع المخفي', code: 'STEALTH_NOT_ALLOWED' },
          { status: 403 }
        );
      }
    }

    const targetRoomId = member.currentRoomId ?? defaultRoomId;
    const detectedCountry = detectCountryFromRequest(req, '');
    const assignedNumber =
      member.memberNumber ?? (await scope.allocateMemberNumber(false));
    const now = new Date();
    await scope.updateMember(member.id, {
      lastIpHash: ipHash ?? member.lastIpHash,
      deviceFingerprint: fp ?? member.deviceFingerprint,
      currentRoomId: targetRoomId,
      isRoomless: false,
      isAway: false,
      awaySinceAt: null,
      isStealth: requestedStealth,
      memberNumber: assignedNumber,
      ...(detectedCountry ? { country: detectedCountry } : {}),
      lastActivityAt: now,
      lastSeenAt: now,
    });

    const expiresAt = new Date(Date.now() + DEFAULT_SESSION_TTL_SECONDS * 1000);
    const session = await scope.createSession({
      memberId: member.id,
      platformUserId: member.platformUserId,
      nicknameSnapshot: member.nickname,
      ipHash,
      deviceFingerprint: fp,
      userAgent: req.headers.get('user-agent'),
      isStealth: requestedStealth,
      expiresAt,
    });

    if (!session) {
      return NextResponse.json(
        { error: 'تعذر إنشاء جلسة الإدارة', code: 'SESSION_CREATE_FAILED' },
        { status: 500 }
      );
    }

    if (targetRoomId && !requestedStealth) {
      await emitRoomPresenceMessage(scope, {
        roomId: targetRoomId,
        member: { ...member, isStealth: false },
        kind: 'join',
      });
    }

    const payload = buildTenantPayloadFromRecord({
      tenantId: tenant.id,
      slug: tenant.slug,
      sessionId: session.id,
      memberId: member.id,
      username: member.username,
      nickname: member.nickname,
      roleKey: effRank.roleKey,
      rankWeight: effRank.rankWeight,
      permissionsMask: effRank.permissionsMask,
      isStealth: requestedStealth,
      isGuest: false,
      isPlatformOverride,
      platformUserId: member.platformUserId,
      platformRole: effectivePlatformRole,
    });

    const token = await signTenantToken(payload, DEFAULT_SESSION_TTL_SECONDS);
    const canAdminPanel = hasPermission(
      {
        memberId: member.id,
        rankWeight: effRank.rankWeight,
        permissionsMask: effRank.permissionsMask,
        platformRole: effectivePlatformRole,
      },
      'ADMIN_PANEL'
    );

    const res = NextResponse.json({
      ok: true,
      slug: tenant.slug,
      memberId: member.id,
      nickname: member.nickname,
      roleKey: effRank.roleKey,
      rankWeight: effRank.rankWeight,
      canAdminPanel,
      isStealth: requestedStealth,
      token,
    });
    res.cookies.set(buildTenantCookie(tenant.slug, token, DEFAULT_SESSION_TTL_SECONDS));
    return res;
  } catch (err) {
    return authErrorResponse(err);
  }
}
