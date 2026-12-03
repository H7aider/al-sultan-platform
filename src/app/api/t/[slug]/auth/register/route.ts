import { NextResponse } from 'next/server';
import {
  authErrorResponse,
  buildTenantCookie,
  buildTenantPayloadFromRecord,
  DEFAULT_SESSION_TTL_SECONDS,
  extractClientIp,
  hashIp,
  hashPassword,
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

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const tenant = await requireActiveTenantBySlug(slug);
    const scope = createTenantScope(tenant.id);
    const settings = await scope.getSettings();

    if (settings && !settings.allowRegistration) {
      return NextResponse.json(
        { error: 'تسجيل العضويات الجديدة مغلق حالياً', code: 'REGISTRATION_DISABLED' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      username?: string;
      nickname?: string;
      password?: string;
      country?: string;
      deviceFingerprint?: string;
    };

    const rawUser = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const rawNick = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!USERNAME_RE.test(rawUser)) {
      return NextResponse.json(
        {
          error: 'اسم المستخدم يجب أن يكون بالإنجليزية (3 إلى 32 حرفاً: أحرف وأرقام و _ . -)',
          code: 'INVALID_USERNAME',
        },
        { status: 400 }
      );
    }

    if (rawNick.length < 2 || rawNick.length > 40) {
      return NextResponse.json(
        { error: 'يجب أن يكون الاسم المستعار بين حرفين و40 حرفاً', code: 'INVALID_NICKNAME' },
        { status: 400 }
      );
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل', code: 'WEAK_PASSWORD' },
        { status: 400 }
      );
    }

    const activeFilters = await scope.listWordFilters(true);
    const filterResult = matchWordFilters(rawNick, activeFilters);
    if (filterResult.blocked) {
      return NextResponse.json(
        { error: 'الاسم المستعار يحتوي على كلمات محظورة', code: 'WORD_FILTER_BLOCKED' },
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
      username: rawUser,
    });
    if (activeBan) {
      return NextResponse.json(
        {
          error: activeBan.ban.reason || 'أنت محظور من التسجيل في هذا الشات',
          code: 'TENANT_BANNED',
          details: {
            expiresAt: activeBan.ban.expiresAt,
            matchedBy: activeBan.matchedBy,
          },
        },
        { status: 403 }
      );
    }

    const existing = await scope.getMemberByUsername(rawUser);
    if (existing) {
      return NextResponse.json(
        { error: 'اسم المستخدم مسجل مسبقاً', code: 'USERNAME_TAKEN' },
        { status: 409 }
      );
    }

    const memberRank = await scope.getRankByKey('member');
    const defaultRoomId = await resolveDefaultRoomId(scope);
    const passwordHash = await hashPassword(password);
    const country =
      typeof body.country === 'string' && /^[A-Z]{2,8}$/i.test(body.country.trim())
        ? body.country.trim().toUpperCase()
        : 'SA';

    const member = await scope.createMember({
      username: rawUser,
      nickname: cleanNick,
      decoratedNick: cleanNick,
      passwordHash,
      isGuest: false,
      rankId: memberRank?.id ?? null,
      nickColor: memberRank?.color ?? '#38bdf8',
      country,
      currentRoomId: defaultRoomId,
      lastIpHash: ipHash,
      deviceFingerprint: fp,
      isStealth: false,
    });

    if (!member) {
      return NextResponse.json(
        { error: 'تعذر إنشاء العضوية', code: 'CREATE_FAILED' },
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
      roleKey: memberRank?.keyName ?? 'member',
      rankWeight: memberRank?.weight ?? 10,
      permissionsMask: parsePermissionsMask(memberRank?.permissionsMask ?? '0'),
      isStealth: false,
      isGuest: false,
    });

    const token = await signTenantToken(payload, DEFAULT_SESSION_TTL_SECONDS);
    const res = NextResponse.json(
      {
        ok: true,
        slug: tenant.slug,
        memberId: member.id,
        username: member.username,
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
