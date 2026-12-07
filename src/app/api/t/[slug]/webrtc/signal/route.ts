import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkLikeRequirement } from '@/lib/like-gates';
import {
  getRouteParams,
  insertWebrtcSignal,
} from '@/components/chat/server/chat-helpers';

const VALID_SIGNAL_TYPES = new Set([
  'ring',
  'offer',
  'answer',
  'ice',
  'accept',
  'reject',
  'hangup',
]);
const VALID_CALL_MODES = new Set(['audio', 'video', 'mic', 'watch']);

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const body = (await req.json().catch(() => ({}))) as {
      callId?: string;
      roomId?: number | null;
      toMemberId?: number;
      callMode?: string;
      signalType?: string;
      payload?: Record<string, unknown>;
    };

    const toMemberId = Number(body.toMemberId || 0);
    if (!Number.isSafeInteger(toMemberId) || toMemberId <= 0 || toMemberId === authCtx.memberId) {
      return NextResponse.json(
        { error: 'المستلم غير صالح للإشارة', code: 'INVALID_RECIPIENT' },
        { status: 400 }
      );
    }

    const signalType = typeof body.signalType === 'string' ? body.signalType.trim() : '';
    const callMode = typeof body.callMode === 'string' ? body.callMode.trim() : 'audio';
    if (!VALID_SIGNAL_TYPES.has(signalType) || !VALID_CALL_MODES.has(callMode)) {
      return NextResponse.json(
        { error: 'نوع الإشارة أو وضع الاتصال غير صالح', code: 'INVALID_SIGNAL' },
        { status: 400 }
      );
    }

    const target = await scope.getMemberById(toMemberId);
    if (!target || !target.isActive) {
      return NextResponse.json(
        { error: 'العضو المستلم غير موجود في هذا الشات', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (
      (signalType === 'ring' || signalType === 'offer') &&
      (callMode === 'audio' || callMode === 'video')
    ) {
      const [caller, settings, activePurchases] = await Promise.all([
        scope.getMemberById(authCtx.memberId),
        scope.getSettings(),
        scope.listActivePurchasesForMember(authCtx.memberId),
      ]);
      const gate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: caller?.likesCount ?? 0,
        rawRequirements: settings?.likeRequirementsJson,
        feature: callMode === 'video' ? 'videoCall' : 'voiceCall',
        activePurchases,
      });
      if (!gate.allowed) {
        return NextResponse.json(
          { error: gate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }

    if (authCtx.platformRole !== 'super_admin') {
      const ignored = await scope.isIgnored(target.id, authCtx.memberId);
      if (ignored) {
        return NextResponse.json(
          { error: 'لا يمكنك الاتصال بعضو قام بتجاهلك', code: 'IGNORED_BY_TARGET' },
          { status: 403 }
        );
      }
    }

    const payloadJson =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? body.payload
        : {};
    if (JSON.stringify(payloadJson).length > 32_768) {
      return NextResponse.json(
        { error: 'حجم بيانات الإشارة يتجاوز الحد المسموح', code: 'PAYLOAD_TOO_LARGE' },
        { status: 400 }
      );
    }

    const created = await insertWebrtcSignal(tenant.id, {
      callId: typeof body.callId === 'string' ? body.callId : undefined,
      roomId: typeof body.roomId === 'number' && body.roomId > 0 ? body.roomId : null,
      fromMemberId: authCtx.memberId,
      toMemberId: target.id,
      callMode: callMode as 'audio' | 'video' | 'mic' | 'watch',
      signalType: signalType as
        | 'ring'
        | 'offer'
        | 'answer'
        | 'ice'
        | 'accept'
        | 'reject'
        | 'hangup',
      payloadJson,
    });

    return NextResponse.json(
      {
        ok: true,
        id: created.id,
        callId: created.callId,
        createdAt: created.createdAt.toISOString(),
      },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
