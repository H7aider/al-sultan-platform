import { NextResponse } from 'next/server';
import { AccessToken } from 'livekit-server-sdk';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

function getLiveKitConfig() {
  const url = (process.env.LIVEKIT_URL || '').trim();
  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  if (!url || !apiKey || !apiSecret) return null;
  return { url, apiKey, apiSecret };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    await requireTenantAuth(req, slug);
    const cfg = getLiveKitConfig();
    return NextResponse.json({
      configured: Boolean(cfg),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const cfg = getLiveKitConfig();
    if (!cfg) {
      return NextResponse.json(
        {
          error: 'خدمة LiveKit غير مفعّلة حالياً في إعدادات الخادم',
          code: 'LIVEKIT_NOT_CONFIGURED',
        },
        { status: 503 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as { sessionId?: unknown };
    const sessionId = Number(body.sessionId || 0);
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
      return NextResponse.json(
        { error: 'معرف جلسة البث غير صالح', code: 'INVALID_SESSION_ID' },
        { status: 400 }
      );
    }

    const session = await scope.getWatchSessionById(sessionId);
    if (!session || !session.isActive) {
      return NextResponse.json(
        { error: 'جلسة البث غير نشطة أو غير موجودة', code: 'NOT_FOUND' },
        { status: 404 }
      );
    }

    if (
      session.scopeType === 'pm' &&
      session.hostMemberId !== authCtx.memberId &&
      session.peerMemberId !== authCtx.memberId
    ) {
      return NextResponse.json(
        { error: 'غير مصرح بالانضمام لهذه الجلسة الخاصة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const member = await scope.getMemberById(authCtx.memberId);
    const isPublisher = session.hostMemberId === authCtx.memberId;
    const isCoHost =
      session.coHostMemberId !== null && session.coHostMemberId === authCtx.memberId;
    const canPublishAudio = isPublisher || isCoHost;
    const roomName = `sultan-t${tenant.id}-ws${session.id}`;
    const identity = `m-${authCtx.memberId}-${isPublisher ? 'host' : 'viewer'}`;
    const displayName = (member?.decoratedNick || member?.nickname || authCtx.nickname).slice(
      0,
      64
    );

    const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
      identity,
      name: displayName,
      ttl: '4h',
    });
    at.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: canPublishAudio,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();
    return NextResponse.json({
      url: cfg.url,
      token,
      roomName,
      isPublisher,
      isCoHost,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
