import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { tenantMembers } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  awardMemberBadge,
  buildWheelState,
  getSocialRouteParams,
  SOCIAL_BADGE_KEYS,
  WHEEL_COOLDOWN_HOURS,
  WHEEL_SEGMENTS,
} from '@/components/social/server/social-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const member = await authCtx.scope.getMemberById(authCtx.memberId);

    return NextResponse.json(buildWheelState(member?.lastDailyRewardAt ?? null));
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const now = new Date();
    const cutoff = new Date(now.getTime() - WHEEL_COOLDOWN_HOURS * 60 * 60 * 1000);
    const segmentIndex = crypto.randomInt(0, WHEEL_SEGMENTS.length);
    const segment = WHEEL_SEGMENTS[segmentIndex];

    const [updateRes] = await db
      .update(tenantMembers)
      .set({
        lastDailyRewardAt: now,
        points: sql`${tenantMembers.points} + ${segment.points}`,
      })
      .where(
        and(
          eq(tenantMembers.tenantId, tenant.id),
          eq(tenantMembers.id, authCtx.memberId),
          or(
            isNull(tenantMembers.lastDailyRewardAt),
            lte(tenantMembers.lastDailyRewardAt, cutoff)
          )
        )
      );

    if (updateRes.affectedRows === 0) {
      const current = await scope.getMemberById(authCtx.memberId);
      const state = buildWheelState(current?.lastDailyRewardAt ?? null);
      return NextResponse.json(
        {
          error: 'لقد استخدمت عجلة الحظ والمكافأة اليومية بالفعل — حاول غداً',
          code: 'WHEEL_COOLDOWN',
          nextSpinAt: state.nextSpinAt,
          remainingSeconds: state.remainingSeconds,
        },
        { status: 429 }
      );
    }

    const updated = await scope.getMemberById(authCtx.memberId);
    await awardMemberBadge(
      tenant.id,
      authCtx.memberId,
      SOCIAL_BADGE_KEYS.LUCKY_TODAY
    );

    const nextSpinAt = new Date(
      now.getTime() + WHEEL_COOLDOWN_HOURS * 60 * 60 * 1000
    ).toISOString();

    return NextResponse.json({
      ok: true,
      segmentIndex: segment.index,
      segmentLabel: segment.label,
      rewardPoints: segment.points,
      newPoints: updated?.points ?? segment.points,
      nextSpinAt,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
