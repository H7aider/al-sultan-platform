import { NextResponse } from 'next/server';
import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '@/db';
import { wallPosts } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  getSocialRouteParams,
  resolveSocialAuthorsMap,
} from '@/components/social/server/social-helpers';
import type { PodiumPeriod, WallPodiumLeaderDTO } from '@/components/social/types';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const url = new URL(req.url);
    const rawPeriod = url.searchParams.get('period');
    const period: PodiumPeriod =
      rawPeriod === 'month' || rawPeriod === 'all' ? rawPeriod : 'week';

    const conds = [
      eq(wallPosts.tenantId, tenant.id),
      eq(wallPosts.isDeleted, false),
    ];

    if (period === 'week') {
      conds.push(gte(wallPosts.createdAt, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)));
    } else if (period === 'month') {
      conds.push(gte(wallPosts.createdAt, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)));
    }

    const aggRows = await db
      .select({
        authorMemberId: wallPosts.authorMemberId,
        postsCount: sql<number>`COUNT(*)`,
        totalLikes: sql<number>`COALESCE(SUM(${wallPosts.likesCount}), 0)`,
        totalComments: sql<number>`COALESCE(SUM(${wallPosts.commentsCount}), 0)`,
      })
      .from(wallPosts)
      .where(and(...conds))
      .groupBy(wallPosts.authorMemberId);

    const scored = aggRows
      .map((row) => {
        const postsCount = Number(row.postsCount || 0);
        const totalLikes = Number(row.totalLikes || 0);
        const totalComments = Number(row.totalComments || 0);
        const score = postsCount * 10 + totalLikes * 5 + totalComments * 3;
        return {
          memberId: row.authorMemberId,
          postsCount,
          totalLikes,
          totalComments,
          score,
        };
      })
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.totalLikes !== a.totalLikes) return b.totalLikes - a.totalLikes;
        if (b.postsCount !== a.postsCount) return b.postsCount - a.postsCount;
        return a.memberId - b.memberId;
      })
      .slice(0, 10);

    const authorsMap = await resolveSocialAuthorsMap(
      tenant.id,
      scored.map((s) => s.memberId)
    );

    const leaders: WallPodiumLeaderDTO[] = scored.map((item, idx) => {
      const author = authorsMap.get(item.memberId);
      const rank = idx + 1;
      const tier: WallPodiumLeaderDTO['tier'] =
        rank === 1 ? 'gold' : rank === 2 ? 'silver' : rank === 3 ? 'bronze' : null;
      return {
        rank,
        tier,
        memberId: item.memberId,
        nickname: author?.nickname ?? 'عضو',
        decoratedNick: author?.decoratedNick ?? author?.nickname ?? 'عضو',
        avatarMediaId: author?.avatarMediaId ?? null,
        nickColor: author?.nickColor ?? '#38bdf8',
        rankNameAr: author?.rankNameAr ?? 'عضو مسجل',
        rankColor: author?.rankColor ?? '#38bdf8',
        platformBadge: author?.platformBadge ?? null,
        badgesJson: author?.badgesJson ?? null,
        postsCount: item.postsCount,
        totalLikes: item.totalLikes,
        totalComments: item.totalComments,
        score: item.score,
      };
    });

    return NextResponse.json({ period, leaders });
  } catch (err) {
    return authErrorResponse(err);
  }
}
