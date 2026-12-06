import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { normalizePointsEconomy } from '@/lib/points-economy';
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

    const cooldownMinutes = 10;
    const result = await scope.giveLike(authCtx.memberId, targetMemberId, cooldownMinutes);

    if (!result.liked) {
      const remainingMinutes = Math.max(
        1,
        Math.ceil((result.retryAfterSeconds ?? cooldownMinutes * 60) / 60)
      );
      return NextResponse.json(
        {
          error: `يمكنك الإعجاب بهذا العضو مرة كل ${cooldownMinutes} دقائق (متبقي ${remainingMinutes} دقيقة)`,
          code: 'LIKE_COOLDOWN',
          liked: false,
          likesCount: result.likesCount,
          retryAfterSeconds: result.retryAfterSeconds,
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

    void scope.recordDailyActivity(authCtx.memberId, 'like');
    try {
      const settings = await scope.getSettings();
      const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
      if (economy.memberLikePointsEnabled && economy.pointsPerMemberLike > 0) {
        await scope.awardMemberPoints(target.id, economy.pointsPerMemberLike);
      }
    } catch {
      // non-blocking
    }

    return NextResponse.json({
      ok: true,
      liked: true,
      likesCount: result.likesCount,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
