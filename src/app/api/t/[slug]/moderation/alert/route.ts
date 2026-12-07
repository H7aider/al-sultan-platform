import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { matchWordFilters } from '@/lib/arabic';
import { checkLikeRequirement } from '@/lib/like-gates';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const body = (await req.json().catch(() => ({}))) as {
      targetMemberId?: number;
      message?: string;
    };

    const targetMemberId = Number(body.targetMemberId || 0);
    const rawMsg = typeof body.message === 'string' ? body.message.trim() : '';

    if (!Number.isSafeInteger(targetMemberId) || targetMemberId <= 0) {
      return NextResponse.json(
        { error: 'معرف العضو غير صالح', code: 'INVALID_TARGET' },
        { status: 400 }
      );
    }
    if (targetMemberId === authCtx.memberId) {
      return NextResponse.json(
        { error: 'لا يمكنك إرسال تنبيه لنفسك', code: 'SELF_ACTION_NOT_ALLOWED' },
        { status: 400 }
      );
    }
    if (rawMsg.length === 0 || rawMsg.length > 255) {
      return NextResponse.json(
        { error: 'نص التنبيه يجب أن يكون بين حرف واحد و255 حرفاً', code: 'INVALID_ALERT' },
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

    const isOfficialOverride =
      authCtx.platformRole === 'super_admin' ||
      hasPermission(authCtx, 'OFFICIAL_WARN');

    if (!isOfficialOverride) {
      const [senderMember, settings, activePurchases] = await Promise.all([
        scope.getMemberById(authCtx.memberId),
        scope.getSettings(),
        scope.listActivePurchasesForMember(authCtx.memberId),
      ]);
      const gate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: senderMember?.likesCount ?? 0,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'sendAlert',
        activePurchases,
      });
      if (!gate.allowed) {
        return NextResponse.json(
          { error: gate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
      if (target.alertsDisabled) {
        return NextResponse.json(
          { error: 'هذا العضو قام بتعطيل التنبيهات', code: 'ALERTS_DISABLED' },
          { status: 403 }
        );
      }
      if (await scope.isIgnored(target.id, authCtx.memberId)) {
        return NextResponse.json(
          { error: 'لا يمكنك تنبيه هذا العضو لأنه قام بتجاهلك', code: 'IGNORED_BY_TARGET' },
          { status: 403 }
        );
      }
    }

    const filters = await scope.listWordFilters(true);
    const wf = matchWordFilters(rawMsg, filters);
    if (wf.blocked && authCtx.platformRole !== 'super_admin') {
      return NextResponse.json(
        { error: 'نص التنبيه يحتوي على كلمات محظورة', code: 'WORD_FILTER_BLOCKED' },
        { status: 400 }
      );
    }

    const alertId = await scope.createAlert({
      fromMemberId: authCtx.memberId,
      toMemberId: target.id,
      isOfficialWarning: false,
      message: wf.sanitizedText,
    });

    return NextResponse.json({ ok: true, alertId }, { status: 201 });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const body = (await req.json().catch(() => ({}))) as {
      alertIds?: number[];
    };
    const ids = Array.isArray(body.alertIds)
      ? body.alertIds
          .map((n) => Number(n))
          .filter((n) => Number.isSafeInteger(n) && n > 0)
      : undefined;

    const updated = await authCtx.scope.markAlertsRead(authCtx.memberId, ids);
    return NextResponse.json({ ok: true, updated });
  } catch (err) {
    return authErrorResponse(err);
  }
}
