import { NextResponse } from 'next/server';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import { db } from '@/db';
import { wallComments, wallPosts, wallPostsTempArchive } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkCharLimit } from '@/lib/char-limits';
import {
  checkLikeRequirement,
  getCharBonusFromPurchases,
  isExemptFromLikeGates,
} from '@/lib/like-gates';
import { fetchTenantMedia } from '@/lib/media';
import { normalizePointsEconomy } from '@/lib/points-economy';
import { normalizeWallSettings } from '@/lib/wall-settings';
import {
  applySocialWordFilter,
  awardMemberBadge,
  canManageWall,
  getSocialRouteParams,
  parseJsonBodySafe,
  parsePositiveInt,
  resolveSocialAuthorsMap,
  sanitizeYoutubeUrl,
  SOCIAL_BADGE_KEYS,
} from '@/components/social/server/social-helpers';
import type {
  SocialAuthorDTO,
  WallCommentDTO,
  WallPostDTO,
} from '@/components/social/types';

const TEMP_ARCHIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Keeps at most `maxActivePosts` active wall posts per tenant (default 100, admin-configurable 20..500);
 * silently moves oldest overflow posts into wall_posts_temp_archive (الملفات المؤقتة).
 */
async function archiveOverflowWallPosts(
  tenantId: number,
  maxActivePosts = 100
): Promise<number> {
  const safeCap = Math.max(20, Math.min(500, Math.trunc(maxActivePosts)));
  const overflow = await db
    .select()
    .from(wallPosts)
    .where(and(eq(wallPosts.tenantId, tenantId), eq(wallPosts.isDeleted, false)))
    .orderBy(desc(wallPosts.isPinned), desc(wallPosts.id))
    .limit(200)
    .offset(safeCap);

  const now = new Date();
  if (overflow.length > 0) {
    const expiresAt = new Date(now.getTime() + TEMP_ARCHIVE_TTL_MS);
    await db.insert(wallPostsTempArchive).values(
      overflow.map((p) => ({
        tenantId,
        originalPostId: p.id,
        authorMemberId: p.authorMemberId,
        content: p.content,
        mediaId: p.mediaId,
        youtubeUrl: p.youtubeUrl,
        likesCount: p.likesCount,
        commentsCount: p.commentsCount,
        originalCreatedAt: p.createdAt,
        archivedAt: now,
        expiresAt,
      }))
    );

    const overflowIds = overflow.map((p) => p.id);
    await db
      .update(wallPosts)
      .set({ isDeleted: true })
      .where(
        and(eq(wallPosts.tenantId, tenantId), inArray(wallPosts.id, overflowIds))
      );
  }

  // Clean up expired temporary archive rows
  await db
    .delete(wallPostsTempArchive)
    .where(
      and(
        eq(wallPostsTempArchive.tenantId, tenantId),
        lt(wallPostsTempArchive.expiresAt, now)
      )
    );

  return overflow.length;
}

function fallbackAuthor(memberId: number): SocialAuthorDTO {
  return {
    memberId,
    nickname: 'عضو',
    decoratedNick: 'عضو',
    avatarMediaId: null,
    nickColor: '#38bdf8',
    rankNameAr: 'عضو مسجل',
    rankColor: '#38bdf8',
    platformBadge: null,
    isFeaturedVip: false,
    badgesJson: null,
  };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;
    const settings = await scope.getSettings();
    const wallCfg = normalizeWallSettings(settings?.wallSettingsJson);

    const url = new URL(req.url);
    const limitRaw = Number(url.searchParams.get('limit') || wallCfg.maxActivePosts);
    const maxAllowedLimit = Math.max(100, wallCfg.maxActivePosts);
    const limit = Math.min(
      maxAllowedLimit,
      Math.max(1, Number.isFinite(limitRaw) ? Math.trunc(limitRaw) : wallCfg.maxActivePosts)
    );
    const beforeId = parsePositiveInt(url.searchParams.get('beforeId'));
    const authorMemberId = parsePositiveInt(url.searchParams.get('authorMemberId'));

    if (!beforeId && !authorMemberId) {
      await archiveOverflowWallPosts(tenant.id, wallCfg.maxActivePosts);
    }

    const baseConds = [
      eq(wallPosts.tenantId, tenant.id),
      eq(wallPosts.isDeleted, false),
    ];
    if (authorMemberId) {
      baseConds.push(eq(wallPosts.authorMemberId, authorMemberId));
    }

    let sliced: Array<typeof wallPosts.$inferSelect> = [];
    let nextCursor: number | null = null;

    if (beforeId) {
      // Paginate strictly over unpinned posts so pinned posts are never duplicated
      // and newer unpinned posts are never skipped by an older pinned post's ID.
      const unpinnedRows = await db
        .select()
        .from(wallPosts)
        .where(
          and(
            ...baseConds,
            eq(wallPosts.isPinned, false),
            lt(wallPosts.id, beforeId)
          )
        )
        .orderBy(desc(wallPosts.id))
        .limit(limit + 1);

      const hasMore = unpinnedRows.length > limit;
      sliced = hasMore ? unpinnedRows.slice(0, limit) : unpinnedRows;
      nextCursor =
        hasMore && sliced.length > 0 ? sliced[sliced.length - 1].id : null;
    } else {
      const pinnedRows = await db
        .select()
        .from(wallPosts)
        .where(and(...baseConds, eq(wallPosts.isPinned, true)))
        .orderBy(desc(wallPosts.id))
        .limit(50);

      // Always fetch at least 1 unpinned post on page 1 so nextCursor tracks
      // the unpinned feed even when pinnedRows.length >= limit.
      const unpinnedLimit = Math.max(1, limit - pinnedRows.length);
      const unpinnedRows = await db
        .select()
        .from(wallPosts)
        .where(and(...baseConds, eq(wallPosts.isPinned, false)))
        .orderBy(desc(wallPosts.id))
        .limit(unpinnedLimit + 1);

      const hasMore = unpinnedRows.length > unpinnedLimit;
      const takenUnpinned = hasMore
        ? unpinnedRows.slice(0, unpinnedLimit)
        : unpinnedRows;
      nextCursor =
        hasMore && takenUnpinned.length > 0
          ? takenUnpinned[takenUnpinned.length - 1].id
          : null;
      sliced = [...pinnedRows, ...takenUnpinned];
    }

    if (sliced.length === 0) {
      return NextResponse.json({ posts: [], nextCursor: null });
    }

    const postIds = sliced.map((p) => p.id);
    const commentRows = await db
      .select()
      .from(wallComments)
      .where(
        and(
          eq(wallComments.tenantId, tenant.id),
          eq(wallComments.isDeleted, false),
          inArray(wallComments.postId, postIds)
        )
      )
      .orderBy(asc(wallComments.id));

    const allAuthorIds = [
      ...sliced.map((p) => p.authorMemberId),
      ...commentRows.map((c) => c.authorMemberId),
    ];
    const authorsMap = await resolveSocialAuthorsMap(tenant.id, allAuthorIds);
    const isWallManager = canManageWall(authCtx);

    const postAuthorByPostId = new Map(sliced.map((p) => [p.id, p.authorMemberId]));
    const commentsByPost = new Map<number, WallCommentDTO[]>();
    for (const c of commentRows) {
      const list = commentsByPost.get(c.postId) ?? [];
      const postAuthorId = postAuthorByPostId.get(c.postId);
      list.push({
        id: c.id,
        postId: c.postId,
        authorMemberId: c.authorMemberId,
        author: authorsMap.get(c.authorMemberId) ?? fallbackAuthor(c.authorMemberId),
        content: c.content,
        canDelete:
          c.authorMemberId === authCtx.memberId ||
          postAuthorId === authCtx.memberId ||
          isWallManager,
        createdAt: c.createdAt.toISOString(),
      });
      commentsByPost.set(c.postId, list);
    }

    const posts: WallPostDTO[] = sliced.map((p) => {
      const likedBy = Array.isArray(p.likedByJson) ? p.likedByJson : [];
      return {
        id: p.id,
        tenantId: p.tenantId,
        authorMemberId: p.authorMemberId,
        author: authorsMap.get(p.authorMemberId) ?? fallbackAuthor(p.authorMemberId),
        content: p.content,
        mediaId: p.mediaId,
        mediaUrl: p.mediaId ? `/api/t/${tenant.slug}/media/${p.mediaId}` : null,
        youtubeUrl: p.youtubeUrl,
        likesCount: p.likesCount,
        likedByMe: likedBy.includes(authCtx.memberId),
        commentsCount: p.commentsCount,
        isPinned: p.isPinned,
        canDelete: p.authorMemberId === authCtx.memberId || isWallManager,
        canPin: isWallManager,
        comments: commentsByPost.get(p.id) ?? [],
        createdAt: p.createdAt.toISOString(),
      };
    });

    return NextResponse.json({ posts, nextCursor });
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

    const parsedBody = await parseJsonBodySafe<{
      content?: unknown;
      mediaId?: unknown;
      youtubeUrl?: unknown;
    }>(req);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const [settings, activePurchases] = await Promise.all([
      scope.getSettings(),
      scope.listActivePurchasesForMember(authCtx.memberId),
    ]);
    const wallCfg = normalizeWallSettings(settings?.wallSettingsJson);
    const economyCfg = normalizePointsEconomy(settings?.pointsEconomyJson);
    const isWallManagerPost = canManageWall(authCtx);

    if (!wallCfg.enabled && !isWallManagerPost) {
      return NextResponse.json(
        { error: 'تم إيقاف النشر على الحائط مؤقتاً من قبل الإدارة', code: 'WALL_DISABLED' },
        { status: 403 }
      );
    }
    if (!wallCfg.allowGuests && authCtx.isGuest && !isWallManagerPost) {
      return NextResponse.json(
        { error: 'النشر على الحائط متاح للأعضاء المسجلين فقط', code: 'GUESTS_DISALLOWED' },
        { status: 403 }
      );
    }

    const wallGate = checkLikeRequirement({
      actor: authCtx,
      currentLikes: member.likesCount,
      rawRequirements: settings?.likeRequirementsJson,
      feature: 'wallPost',
      extraMinimum: wallCfg.minLikesToPost,
      activePurchases,
    });
    if (!wallGate.allowed) {
      return NextResponse.json(
        { error: wallGate.error, code: 'MIN_LIKES_REQUIRED' },
        { status: 403 }
      );
    }

    if (wallCfg.cooldownSeconds > 0 && !isWallManagerPost) {
      const [latestMine] = await db
        .select({ createdAt: wallPosts.createdAt })
        .from(wallPosts)
        .where(
          and(
            eq(wallPosts.tenantId, tenant.id),
            eq(wallPosts.authorMemberId, member.id)
          )
        )
        .orderBy(desc(wallPosts.id))
        .limit(1);
      if (latestMine) {
        const elapsedSec = Math.floor((Date.now() - latestMine.createdAt.getTime()) / 1000);
        if (elapsedSec < wallCfg.cooldownSeconds) {
          const waitSec = wallCfg.cooldownSeconds - elapsedSec;
          return NextResponse.json(
            {
              error: `يرجى الانتظار ${waitSec} ثانية قبل نشر مشاركة جديدة على الحائط`,
              code: 'WALL_COOLDOWN',
            },
            { status: 429 }
          );
        }
      }
    }

    if (
      body.content !== undefined &&
      body.content !== null &&
      typeof body.content !== 'string'
    ) {
      return NextResponse.json(
        { error: 'محتوى المنشور يجب أن يكون نصياً', code: 'INVALID_CONTENT' },
        { status: 400 }
      );
    }
    const rawContent = typeof body.content === 'string' ? body.content.trim() : '';
    if (rawContent.length > 0) {
      const charCheck = checkCharLimit({
        text: rawContent,
        channel: 'wallPost',
        likesCount: member.likesCount,
        isExempt: isExemptFromLikeGates(authCtx),
        rawConfig: settings?.charLimitsJson,
        bonusChars: getCharBonusFromPurchases(activePurchases),
      });
      if (!charCheck.ok) {
        return NextResponse.json(
          { error: charCheck.error, code: 'CHAR_LIMIT_EXCEEDED', maxChars: charCheck.maxChars },
          { status: 400 }
        );
      }
    }

    const ytCheck = sanitizeYoutubeUrl(body.youtubeUrl);
    if (ytCheck.ok && ytCheck.url) {
      const ytGate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: member.likesCount,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'youtubeEmbed',
        activePurchases,
      });
      if (!ytGate.allowed) {
        return NextResponse.json(
          { error: ytGate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }
    if (!ytCheck.ok) {
      return NextResponse.json(
        { error: ytCheck.error, code: 'INVALID_YOUTUBE_URL' },
        { status: 400 }
      );
    }
    if (ytCheck.url && !wallCfg.allowYoutube && !isWallManagerPost) {
      return NextResponse.json(
        { error: 'تم تعطيل إرفاق مقاطع يوتيوب في الحائط من الإدارة', code: 'YOUTUBE_DISALLOWED' },
        { status: 403 }
      );
    }

    let verifiedMediaId: string | null = null;
    if (typeof body.mediaId === 'string' && body.mediaId.trim().length > 0) {
      if (!wallCfg.allowImages && !isWallManagerPost) {
        return NextResponse.json(
          { error: 'تم تعطيل إرفاق الصور في الحائط من الإدارة', code: 'IMAGES_DISALLOWED' },
          { status: 403 }
        );
      }
      const media = await fetchTenantMedia(scope, body.mediaId.trim());
      if (!media) {
        return NextResponse.json(
          { error: 'الصورة غير موجودة في هذا الشات', code: 'MEDIA_NOT_FOUND' },
          { status: 404 }
        );
      }
      verifiedMediaId = media.id;
    }

    if (rawContent.length === 0 && !verifiedMediaId && !ytCheck.url) {
      return NextResponse.json(
        {
          error: 'يجب إدخال نص أو إرفاق صورة أو رابط يوتيوب صالح',
          code: 'EMPTY_POST',
        },
        { status: 400 }
      );
    }

    const wf = await applySocialWordFilter(authCtx, rawContent, member);
    if (!wf.ok) return wf.response;

    const now = new Date();
    const [insertRes] = await db.insert(wallPosts).values({
      tenantId: tenant.id,
      authorMemberId: member.id,
      content: wf.sanitizedText,
      mediaId: verifiedMediaId,
      youtubeUrl: ytCheck.url,
      likesCount: 0,
      likedByJson: [],
      commentsCount: 0,
      isPinned: false,
      isDeleted: false,
      createdAt: now,
    });

    const postId = Number(insertRes.insertId);
    const archivedOverflowCount = await archiveOverflowWallPosts(
      tenant.id,
      wallCfg.maxActivePosts
    );
    const [created] = await db
      .select()
      .from(wallPosts)
      .where(and(eq(wallPosts.tenantId, tenant.id), eq(wallPosts.id, postId)))
      .limit(1);

    await awardMemberBadge(tenant.id, member.id, SOCIAL_BADGE_KEYS.WALL_STAR);
    void scope.recordDailyActivity(member.id, 'wall');
    if (economyCfg.wallPostPoints > 0) {
      await scope.awardMemberPoints(member.id, economyCfg.wallPostPoints);
    }

    if (member.isWatched) {
      await scope.writeWatchLog({
        targetMemberId: member.id,
        eventType: 'wall_post',
        summary: `نشر على الحائط: ${(wf.sanitizedText || '[وسائط]').slice(0, 120)}`,
      });
    }

    const authorsMap = await resolveSocialAuthorsMap(tenant.id, [member.id]);
    const isWallManager = canManageWall(authCtx);

    const postDto: WallPostDTO = {
      id: created.id,
      tenantId: created.tenantId,
      authorMemberId: created.authorMemberId,
      author: authorsMap.get(member.id) ?? fallbackAuthor(member.id),
      content: created.content,
      mediaId: created.mediaId,
      mediaUrl: created.mediaId
        ? `/api/t/${tenant.slug}/media/${created.mediaId}`
        : null,
      youtubeUrl: created.youtubeUrl,
      likesCount: 0,
      likedByMe: false,
      commentsCount: 0,
      isPinned: created.isPinned,
      canDelete: true,
      canPin: isWallManager,
      comments: [],
      createdAt: created.createdAt.toISOString(),
    };

    return NextResponse.json(
      { post: postDto, warning: wf.warning, archivedOverflowCount },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
