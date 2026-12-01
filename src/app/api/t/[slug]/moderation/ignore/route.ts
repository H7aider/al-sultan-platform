import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const body = (await req.json().catch(() => ({}))) as { targetMemberId?: number };
    const targetMemberId = Number(body.targetMemberId || 0);
    if (!Number.isSafeInteger(targetMemberId) || targetMemberId <= 0) {
      return NextResponse.json(
        { error: 'معرف العضو غير صالح', code: 'INVALID_TARGET' },
        { status: 400 }
      );
    }
    if (targetMemberId === authCtx.memberId) {
      return NextResponse.json(
        { error: 'لا يمكنك تجاهل نفسك', code: 'SELF_ACTION_NOT_ALLOWED' },
        { status: 400 }
      );
    }

    const target = await scope.getMemberById(targetMemberId);
    if (!target) {
      return NextResponse.json(
        { error: 'العضو غير موجود', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    const ignored = await scope.toggleIgnore(authCtx.memberId, targetMemberId);
    return NextResponse.json({ ok: true, ignored, targetMemberId });
  } catch (err) {
    return authErrorResponse(err);
  }
}
