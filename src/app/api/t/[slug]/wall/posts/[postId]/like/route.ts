import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { wallPosts } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { normalizePointsEconomy } from '@/lib/points-economy';
import {
  awardMemberBadge,
  getSocialRouteParams,
  parsePositiveInt,
  SOCIAL_BADGE_KEYS,
} from '@/components/social/server/social-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; postId: string }> }
) {
  try {
    const { slug, postId: rawPostId } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const postId = parsePositiveInt(rawPostId);
    if (!postId) {
      return NextResponse.json(
        { error: 'معرف المنشور غير صالح', code: 'INVALID_POST_ID' },
        { status: 400 }
      );
    }

    const result = await db.transaction(async (tx) => {
      const [post] = await tx
        .select()
        .from(wallPosts)
        .where(
          and(
            eq(wallPosts.tenantId, tenant.id),
            eq(wallPosts.id, postId),
            eq(wallPosts.isDeleted, false)
          )
        )
        .for('update')
        .limit(1);

      if (!post) {
        return null;
      }

      const existingIds = Array.isArray(post.likedByJson)
        ? post.likedByJson.filter(
            (n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
          )
        : [];
      const set = new Set<number>(existingIds);

      let liked: boolean;
      if (set.has(authCtx.memberId)) {
        set.delete(authCtx.memberId);
        liked = false;
      } else {
        set.add(authCtx.memberId);
        liked = true;
      }

      const nextLikedBy = Array.from(set);
      const nextCount = nextLikedBy.length;

      await tx
        .update(wallPosts)
        .set({
          likedByJson: nextLikedBy,
          likesCount: nextCount,
        })
        .where(and(eq(wallPosts.tenantId, tenant.id), eq(wallPosts.id, postId)));

      return {
        authorMemberId: post.authorMemberId,
        liked,
        likesCount: nextCount,
      };
    });

    if (!result) {
      return NextResponse.json(
        { error: 'المنشور غير موجود', code: 'POST_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (result.liked && result.authorMemberId !== authCtx.memberId) {
      if (result.likesCount >= 5) {
        await awardMemberBadge(
          tenant.id,
          result.authorMemberId,
          SOCIAL_BADGE_KEYS.WALL_CREATOR
        );
      }
      // Award configurable points to the post author when receiving a wall post like
      try {
        const settings = await scope.getSettings();
        const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
        if (economy.wallLikePointsEnabled && economy.pointsPerWallLike > 0) {
          await scope.awardMemberPoints(
            result.authorMemberId,
            economy.pointsPerWallLike
          );
        }
      } catch {
        // non-blocking
      }
    }

    return NextResponse.json({
      ok: true,
      postId,
      liked: result.liked,
      likesCount: result.likesCount,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
