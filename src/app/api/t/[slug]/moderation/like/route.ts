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
        { error: 'لا يمكنك الإعجاب بنفسك', code: 'SELF_ACTION_NOT_ALLOWED' },
        { status: 400 }
      );
    }

    const target = await scope.getMemberById(targetMemberId);
    if (!target || !target.isActive) {
      return NextResponse.json(
        { error: 'العضو غير موجود', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    const settings = await scope.getSettings();
    const cooldown = settings?.likeCooldownHours ?? 24;
    const result = await scope.giveLike(authCtx.memberId, targetMemberId, cooldown);

    if (!result.liked) {
      return NextResponse.json(
        {
          error: `يمكنك الإعجاب بهذا العضو مرة كل ${cooldown} ساعة`,
          code: 'LIKE_COOLDOWN',
          liked: false,
          likesCount: result.likesCount,
        },
        { status: 429 }
      );
    }

    await scope.createAlert({
      fromMemberId: authCtx.memberId,
      toMemberId: target.id,
      isOfficialWarning: false,
      message: '❤️ حصلت على إعجاب',
    });

    return NextResponse.json({
      ok: true,
      liked: true,
      likesCount: result.likesCount,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
