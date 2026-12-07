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
} from '@/lib/auth';
import { detectCountryFromRequest } from '@/lib/countries';
import { hasPermission } from '@/lib/permissions';
import { createTenantScope, requireActiveTenantBySlug } from '@/lib/tenant-dal';
import {
  emitRoomPresenceMessage,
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

    let member = await scope.getMemberByUsername(username);
    let authenticatedViaPlatform = false;
    let platformUserRow: typeof platformUsers.$inferSelect | null = null;

    if (member && member.isActive && !member.isGuest && member.passwordHash) {
      const validPassword = await verifyPassword(password, member.passwordHash);
      if (!validPassword) {
        return NextResponse.json(
          { error: 'بيانات الدخول غير صحيحة', code: 'INVALID_CREDENTIALS' },
          { status: 401 }
        );
      }
    } else {
      // Also allow chat Owners / Super Admin / Support to log in directly from the regular Member Login tab!
      const [pu] = await db
        .select()
        .from(platformUsers)
        .where(eq(platformUsers.username, username))
        .limit(1);
      if (
        !pu ||
        !pu.isActive ||
        !(await verifyPassword(password, pu.passwordHash))
      ) {
        return NextResponse.json(
          { error: 'بيانات الدخول غير صحيحة', code: 'INVALID_CREDENTIALS' },
          { status: 401 }
        );
      }
      const isAuthorizedForTenant =
        pu.role === 'super_admin' ||
        pu.role === 'support' ||
        tenant.ownerUserId === pu.id;
      if (!isAuthorizedForTenant) {
        return NextResponse.json(
          { error: 'بيانات الدخول غير صحيحة', code: 'INVALID_CREDENTIALS' },
          { status: 401 }
        );
      }
      platformUserRow = pu;
      authenticatedViaPlatform = true;
      member =
        (await scope.getMemberByPlatformUserId(pu.id)) ??
        (await scope.getMemberByUsername(`__platform_super_${pu.id}`)) ??
        member;

      const profile =
        pu.profileJson && typeof pu.profileJson === 'object'
          ? (pu.profileJson as Record<string, unknown>)
          : {};
      const chatNick =
        (typeof profile.chatNickname === 'string' && profile.chatNickname.trim()) ||
        pu.displayName ||
        pu.username;
      const customCountry =
        typeof profile.country === 'string' && profile.country.trim()
          ? profile.country.trim().toUpperCase()
          : 'IQ';

      if (!member) {
        const ownerRank = await scope.getRankByKey('owner');
        const defaultRoomIdForNew = await resolveDefaultRoomId(scope);
        const sysUser = pu.role === 'super_admin' ? `__platform_super_${pu.id}` : pu.username;
        member = await scope.createMember({
          platformUserId: pu.id,
          username: sysUser,
          nickname: chatNick,
          decoratedNick: `👑 ${chatNick}`,
          isGuest: false,
          rankId: ownerRank?.id ?? null,
          nickColor:
            typeof profile.nickColor === 'string' && profile.nickColor
              ? profile.nickColor
              : '#f59e0b',
          nickGradient:
            typeof profile.nickGradient === 'string' && profile.nickGradient
              ? profile.nickGradient
              : null,
          statusBio:
            typeof profile.statusBio === 'string' && profile.statusBio
              ? profile.statusBio
              : pu.role === 'super_admin'
                ? 'إدارة المنصة'
                : 'مؤسس وصاحب الشات',
          country: customCountry,
          currentRoomId: defaultRoomIdForNew,
        });
      } else if (pu.role === 'super_admin') {
        member = await scope.updateMember(member.id, {
          platformUserId: pu.id,
          nickname: chatNick,
          decoratedNick: `👑 ${chatNick}`,
          country: customCountry,
          nickColor:
            typeof profile.nickColor === 'string' && profile.nickColor
              ? profile.nickColor
              : member.nickColor,
          nickGradient:
            profile.nickGradient !== undefined
              ? (typeof profile.nickGradient === 'string' && profile.nickGradient
                  ? profile.nickGradient
                  : null)
              : member.nickGradient,
          statusBio:
            typeof profile.statusBio === 'string' && profile.statusBio
              ? profile.statusBio
              : member.statusBio || 'إدارة المنصة',
          isActive: true,
        });
      }
    }

    if (!member || !member.isActive) {
      return NextResponse.json(
        { error: 'بيانات الدخول غير صحيحة', code: 'INVALID_CREDENTIALS' },
        { status: 401 }
      );
    }

    const platformRolesMap = member.platformUserId
      ? await getPlatformRolesMap([member.platformUserId])
      : new Map();
    const pRole =
      platformUserRow?.role ??
      (member.platformUserId ? platformRolesMap.get(member.platformUserId) ?? null : null);
    const effectivePlatformRole =
      pRole === 'super_admin' || pRole === 'support' ? pRole : null;
    void authenticatedViaPlatform;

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
            details: {
              expiresAt: activeBan.ban.expiresAt,
              matchedBy: activeBan.matchedBy,
            },
          },
          { status: 403 }
        );
      }
    }

    const ranksList = await scope.listRanks();
    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
    const effRank = resolveMemberEffectiveRank(member, ranksMap, effectivePlatformRole);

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
          {
            error: 'الدخول بالوضع المخفي متاح فقط للمراقبين والمالك المصرح لهم',
            code: 'STEALTH_NOT_ALLOWED',
          },
          { status: 403 }
        );
      }
    }

    const defaultRoomId = await resolveDefaultRoomId(scope);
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
        { error: 'تعذر إنشاء الجلسة', code: 'SESSION_CREATE_FAILED' },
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

    if (member.isWatched) {
      await scope.writeWatchLog({
        targetMemberId: member.id,
        eventType: 'login',
        summary: `تسجيل دخول العضو (${member.nickname})${requestedStealth ? ' [مخفي]' : ''}`,
        roomId: targetRoomId,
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
      isPlatformOverride: effectivePlatformRole !== null,
      platformUserId: member.platformUserId,
      platformRole: effectivePlatformRole,
    });

    const token = await signTenantToken(payload, DEFAULT_SESSION_TTL_SECONDS);
    const res = NextResponse.json({
      ok: true,
      slug: tenant.slug,
      memberId: member.id,
      nickname: member.nickname,
      roleKey: effRank.roleKey,
      rankWeight: effRank.rankWeight,
      isStealth: requestedStealth,
      defaultRoomId: targetRoomId,
      token,
    });
    res.cookies.set(buildTenantCookie(tenant.slug, token, DEFAULT_SESSION_TTL_SECONDS));
    return res;
  } catch (err) {
    return authErrorResponse(err);
  }
}
