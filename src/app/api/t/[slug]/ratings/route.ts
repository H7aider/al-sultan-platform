import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { tenantMembers, userRatings } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  applySocialWordFilter,
  getSocialRouteParams,
  isDuplicateKeyError,
  parseJsonBodySafe,
  parsePositiveInt,
  resolveSocialAuthorsMap,
  SOCIAL_BADGE_KEYS,
} from '@/components/social/server/social-helpers';
import type { RatingItemDTO } from '@/components/social/types';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const url = new URL(req.url);
    const targetMemberId = parsePositiveInt(url.searchParams.get('targetMemberId'));
    if (!targetMemberId) {
      return NextResponse.json(
        { error: 'معرف العضو المستهدف غير صالح', code: 'INVALID_TARGET_MEMBER_ID' },
        { status: 400 }
      );
    }

    const target = await scope.getMemberById(targetMemberId);
    if (!target || !target.isActive) {
      return NextResponse.json(
        { error: 'العضو المستهدف غير موجود', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    const rows = await db
      .select()
      .from(userRatings)
      .where(
        and(
          eq(userRatings.tenantId, tenant.id),
          eq(userRatings.targetMemberId, target.id)
        )
      )
      .orderBy(desc(userRatings.updatedAt), desc(userRatings.id))
      .limit(100);

    const ratersMap = await resolveSocialAuthorsMap(
      tenant.id,
      rows.map((r) => r.raterMemberId)
    );

    const ratings: RatingItemDTO[] = rows.map((r) => {
      const rater = ratersMap.get(r.raterMemberId);
      return {
        id: r.id,
        raterMemberId: r.raterMemberId,
        raterNickname: rater?.nickname ?? 'عضو',
        raterDecoratedNick: rater?.decoratedNick ?? rater?.nickname ?? 'عضو',
        raterAvatarMediaId: rater?.avatarMediaId ?? null,
        raterNickColor: rater?.nickColor ?? '#38bdf8',
        stars: r.stars,
        reviewText: r.reviewText,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });

    const count = rows.length;
    const sum = rows.reduce((acc, r) => acc + r.stars, 0);
    const average = count > 0 ? Number((sum / count).toFixed(2)) : 0;
    const myRating =
      ratings.find((r) => r.raterMemberId === authCtx.memberId) ?? null;

    return NextResponse.json({
      targetMemberId: target.id,
      average,
      count,
      sum,
      myRating,
      ratings,
      badges: Array.isArray(target.badgesJson) ? target.badgesJson : [],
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
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    if (authCtx.isGuest) {
      return NextResponse.json(
        {
          error: 'لا يمكن للزوار إرسال تقييمات — يرجى تسجيل عضوية دائمة أولاً',
          code: 'GUEST_RATING_FORBIDDEN',
        },
        { status: 403 }
      );
    }

    const parsedBody = await parseJsonBodySafe<{
      targetMemberId?: unknown;
      stars?: unknown;
      review?: unknown;
    }>(req);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const targetMemberId = parsePositiveInt(body.targetMemberId);
    if (!targetMemberId) {
      return NextResponse.json(
        { error: 'معرف العضو المستهدف غير صالح', code: 'INVALID_TARGET_MEMBER_ID' },
        { status: 400 }
      );
    }

    if (targetMemberId === authCtx.memberId) {
      return NextResponse.json(
        { error: 'لا يمكنك تقييم نفسك', code: 'SELF_RATING_NOT_ALLOWED' },
        { status: 400 }
      );
    }

    if (
      typeof body.stars !== 'number' ||
      !Number.isInteger(body.stars) ||
      body.stars < 1 ||
      body.stars > 5
    ) {
      return NextResponse.json(
        {
          error: 'التقييم يجب أن يكون عدداً صحيحاً من 1 إلى 5 نجوم',
          code: 'INVALID_STARS',
        },
        { status: 400 }
      );
    }
    const stars = body.stars;

    if (
      body.review !== undefined &&
      body.review !== null &&
      typeof body.review !== 'string'
    ) {
      return NextResponse.json(
        { error: 'نص المراجعة غير صالح', code: 'INVALID_REVIEW' },
        { status: 400 }
      );
    }
    const rawReview = typeof body.review === 'string' ? body.review.trim() : '';
    if (rawReview.length > 255) {
      return NextResponse.json(
        {
          error: 'نص المراجعة يجب ألا يتجاوز 255 حرفاً',
          code: 'REVIEW_TOO_LONG',
        },
        { status: 400 }
      );
    }

    const [target, rater] = await Promise.all([
      scope.getMemberById(targetMemberId),
      scope.getMemberById(authCtx.memberId),
    ]);

    if (!target || !target.isActive) {
      return NextResponse.json(
        { error: 'العضو المستهدف غير موجود', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }
    if (!rater) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const wf = await applySocialWordFilter(authCtx, rawReview, rater);
    if (!wf.ok) return wf.response;

    const cleanReview = wf.sanitizedText.slice(0, 255) || null;
    const now = new Date();

    const txResult = await db.transaction(async (tx) => {
      // Lock target member FIRST in TiDB pessimistic transaction to serialize
      // concurrent ratings targeting the same member and perform a current-read.
      const [targetRow] = await tx
        .select({
          id: tenantMembers.id,
          isActive: tenantMembers.isActive,
          ratingSum: tenantMembers.ratingSum,
          ratingCount: tenantMembers.ratingCount,
          badgesJson: tenantMembers.badgesJson,
        })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tenant.id),
            eq(tenantMembers.id, target.id)
          )
        )
        .for('update')
        .limit(1);

      if (!targetRow || !targetRow.isActive) {
        return { notFound: true as const };
      }

      // Current-read of any existing rating pair under the target lock
      const [existing] = await tx
        .select()
        .from(userRatings)
        .where(
          and(
            eq(userRatings.tenantId, tenant.id),
            eq(userRatings.raterMemberId, authCtx.memberId),
            eq(userRatings.targetMemberId, target.id)
          )
        )
        .for('update')
        .limit(1);

      let ratingId: number;
      let isUpdate = false;
      let prevStars: number | null = null;
      let createdAt = now;

      if (existing) {
        isUpdate = true;
        prevStars = existing.stars;
        ratingId = existing.id;
        createdAt = existing.createdAt;
        await tx
          .update(userRatings)
          .set({
            stars,
            reviewText: cleanReview,
            updatedAt: now,
          })
          .where(
            and(
              eq(userRatings.tenantId, tenant.id),
              eq(userRatings.id, existing.id)
            )
          );
      } else {
        try {
          const [ins] = await tx.insert(userRatings).values({
            tenantId: tenant.id,
            raterMemberId: authCtx.memberId,
            targetMemberId: target.id,
            stars,
            reviewText: cleanReview,
            createdAt: now,
            updatedAt: now,
          });
          ratingId = Number(ins.insertId);
        } catch (err) {
          if (!isDuplicateKeyError(err)) throw err;
          const [raceRow] = await tx
            .select()
            .from(userRatings)
            .where(
              and(
                eq(userRatings.tenantId, tenant.id),
                eq(userRatings.raterMemberId, authCtx.memberId),
                eq(userRatings.targetMemberId, target.id)
              )
            )
            .for('update')
            .limit(1);
          if (!raceRow) throw err;
          isUpdate = true;
          prevStars = raceRow.stars;
          ratingId = raceRow.id;
          createdAt = raceRow.createdAt;
          await tx
            .update(userRatings)
            .set({
              stars,
              reviewText: cleanReview,
              updatedAt: now,
            })
            .where(
              and(
                eq(userRatings.tenantId, tenant.id),
                eq(userRatings.id, raceRow.id)
              )
            );
        }
      }

      const prevSum = Number(targetRow.ratingSum ?? 0);
      const prevCount = Number(targetRow.ratingCount ?? 0);
      const totalSum = Math.max(
        0,
        prevStars !== null ? prevSum + (stars - prevStars) : prevSum + stars
      );
      const totalCount = Math.max(
        0,
        prevStars !== null ? prevCount : prevCount + 1
      );
      const average =
        totalCount > 0 ? Number((totalSum / totalCount).toFixed(2)) : 0;

      let nextBadges = Array.isArray(targetRow.badgesJson)
        ? targetRow.badgesJson.filter((b): b is string => typeof b === 'string')
        : [];
      if (
        totalCount >= 3 &&
        totalSum / totalCount >= 4.5 &&
        !nextBadges.includes(SOCIAL_BADGE_KEYS.TRUSTED_MEMBER) &&
        nextBadges.length < 12
      ) {
        nextBadges = [...nextBadges, SOCIAL_BADGE_KEYS.TRUSTED_MEMBER];
      }

      await tx
        .update(tenantMembers)
        .set({
          ratingSum: totalSum,
          ratingCount: totalCount,
          badgesJson: nextBadges,
        })
        .where(
          and(
            eq(tenantMembers.tenantId, tenant.id),
            eq(tenantMembers.id, target.id)
          )
        );

      return {
        notFound: false as const,
        isUpdate,
        rating: {
          id: ratingId,
          raterMemberId: authCtx.memberId,
          raterNickname: rater.nickname,
          raterDecoratedNick: rater.decoratedNick ?? rater.nickname,
          raterAvatarMediaId: rater.avatarMediaId,
          raterNickColor: rater.nickColor,
          stars,
          reviewText: cleanReview,
          createdAt: createdAt.toISOString(),
          updatedAt: now.toISOString(),
        } satisfies RatingItemDTO,
        summary: {
          average,
          count: totalCount,
          sum: totalSum,
        },
      };
    });

    if (txResult.notFound) {
      return NextResponse.json(
        { error: 'العضو المستهدف غير موجود', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        isUpdate: txResult.isUpdate,
        rating: txResult.rating,
        summary: txResult.summary,
        warning: wf.warning,
      },
      { status: txResult.isUpdate ? 200 : 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
