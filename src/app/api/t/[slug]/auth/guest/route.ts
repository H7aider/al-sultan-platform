import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  authErrorResponse,
  buildTenantCookie,
  buildTenantPayloadFromRecord,
  DEFAULT_SESSION_TTL_SECONDS,
  extractClientIp,
  hashIp,
  normalizeDeviceFingerprint,
  signTenantToken,
} from '@/lib/auth';
import { matchWordFilters } from '@/lib/arabic';
import { parsePermissionsMask } from '@/lib/permissions';
import { createTenantScope, requireActiveTenantBySlug } from '@/lib/tenant-dal';
import {
  emitRoomPresenceMessage,
  getRouteParams,
  resolveDefaultRoomId,
} from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const tenant = await requireActiveTenantBySlug(slug);
    const scope = createTenantScope(tenant.id);
    const settings = await scope.getSettings();

    if (settings && !settings.allowGuests) {
      return NextResponse.json(
        { error: 'دخول الزوار مغلق حالياً في هذا الشات', code: 'GUESTS_DISABLED' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      nickname?: string;
      country?: string;
      deviceFingerprint?: string;
    };

    const rawNick = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    if (rawNick.length < 2 || rawNick.length > 40) {
      return NextResponse.json(
        { error: 'يجب أن يكون الاسم المستعار بين حرفين و40 حرفاً', code: 'INVALID_NICKNAME' },
        { status: 400 }
      );
    }

    const activeFilters = await scope.listWordFilters(true);
    const filterResult = matchWordFilters(rawNick, activeFilters);
    if (filterResult.blocked) {
      return NextResponse.json(
        { error: 'الاسم المستعار يحتوي على كلمات غير مسموح بها', code: 'WORD_FILTER_BLOCKED' },
        { status: 400 }
      );
    }
    const cleanNick = filterResult.sanitizedText.trim();
    if (cleanNick.length < 2 || cleanNick.length > 40) {
      return NextResponse.json(
        {
          error: 'الاسم المستعار غير صالح أو قصير جداً بعد التصفية (يجب أن يكون حرفين على الأقل)',
          code: 'INVALID_NICKNAME',
        },
        { status: 400 }
      );
    }

    const clientIp = extractClientIp(req);
    const ipHash = clientIp ? hashIp(clientIp) : null;
    const fp = normalizeDeviceFingerprint(
      body.deviceFingerprint ?? req.headers.get('x-device-fingerprint')
    );

    const activeBan = await scope.checkActiveBan({
      ipHash,
      deviceFingerprint: fp,
      nickname: cleanNick,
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

    const visitorRank = await scope.getRankByKey('visitor');
    const defaultRoomId = await resolveDefaultRoomId(scope);
    const guestUsername = `guest_${crypto.randomBytes(5).toString('hex')}`;
    const country =
      typeof body.country === 'string' && /^[A-Z]{2,8}$/i.test(body.country.trim())
        ? body.country.trim().toUpperCase()
        : 'SA';

    const member = await scope.createMember({
      username: guestUsername,
      nickname: cleanNick,
      decoratedNick: cleanNick,
      isGuest: true,
      rankId: visitorRank?.id ?? null,
      nickColor: visitorRank?.color ?? '#94a3b8',
      country,
      currentRoomId: defaultRoomId,
      lastIpHash: ipHash,
      deviceFingerprint: fp,
      isStealth: false,
    });

    if (!member) {
      return NextResponse.json(
        { error: 'تعذر إنشاء جلسة الزائر', code: 'CREATE_FAILED' },
        { status: 500 }
      );
    }

    const expiresAt = new Date(Date.now() + DEFAULT_SESSION_TTL_SECONDS * 1000);
    const session = await scope.createSession({
      memberId: member.id,
      nicknameSnapshot: member.nickname,
      ipHash,
      deviceFingerprint: fp,
      userAgent: req.headers.get('user-agent'),
      isStealth: false,
      expiresAt,
    });

    if (!session) {
      return NextResponse.json(
        { error: 'تعذر إنشاء الجلسة', code: 'SESSION_CREATE_FAILED' },
        { status: 500 }
      );
    }

    if (defaultRoomId) {
      await emitRoomPresenceMessage(scope, {
        roomId: defaultRoomId,
        member,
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
      roleKey: visitorRank?.keyName ?? 'visitor',
      rankWeight: visitorRank?.weight ?? 0,
      permissionsMask: parsePermissionsMask(visitorRank?.permissionsMask ?? '0'),
      isStealth: false,
      isGuest: true,
    });

    const token = await signTenantToken(payload, DEFAULT_SESSION_TTL_SECONDS);
    const res = NextResponse.json(
      {
        ok: true,
        slug: tenant.slug,
        memberId: member.id,
        nickname: member.nickname,
        roleKey: payload.roleKey,
        rankWeight: payload.rankWeight,
        defaultRoomId,
        token,
      },
      { status: 201 }
    );
    res.cookies.set(buildTenantCookie(tenant.slug, token, DEFAULT_SESSION_TTL_SECONDS));
    return res;
  } catch (err) {
    return authErrorResponse(err);
  }
}
