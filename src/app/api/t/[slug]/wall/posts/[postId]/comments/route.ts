import { NextResponse } from 'next/server';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { wallComments, wallPosts } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  applySocialWordFilter,
  canManageWall,
  getSocialRouteParams,
  parseJsonBodySafe,
  parsePositiveInt,
  resolveSocialAuthorsMap,
} from '@/components/social/server/social-helpers';
import type { SocialAuthorDTO, WallCommentDTO } from '@/components/social/types';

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
  context: { params: Promise<{ slug: string; postId: string }> }
) {
  try {
    const { slug, postId: rawPostId } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const postId = parsePositiveInt(rawPostId);
    if (!postId) {
      return NextResponse.json(
        { error: 'معرف المنشور غير صالح', code: 'INVALID_POST_ID' },
        { status: 400 }
      );
    }

    const [post] = await db
      .select({ id: wallPosts.id, authorMemberId: wallPosts.authorMemberId })
      .from(wallPosts)
      .where(
        and(
          eq(wallPosts.tenantId, tenant.id),
          eq(wallPosts.id, postId),
          eq(wallPosts.isDeleted, false)
        )
      )
      .limit(1);

    if (!post) {
      return NextResponse.json(
        { error: 'المنشور غير موجود', code: 'POST_NOT_FOUND' },
        { status: 404 }
      );
    }

    const rows = await db
      .select()
      .from(wallComments)
      .where(
        and(
          eq(wallComments.tenantId, tenant.id),
          eq(wallComments.postId, postId),
          eq(wallComments.isDeleted, false)
        )
      )
      .orderBy(asc(wallComments.id));

    const authorsMap = await resolveSocialAuthorsMap(
      tenant.id,
      rows.map((r) => r.authorMemberId)
    );
    const isWallManager = canManageWall(authCtx);

    const comments: WallCommentDTO[] = rows.map((c) => ({
      id: c.id,
      postId: c.postId,
      authorMemberId: c.authorMemberId,
      author: authorsMap.get(c.authorMemberId) ?? fallbackAuthor(c.authorMemberId),
      content: c.content,
      canDelete:
        c.authorMemberId === authCtx.memberId ||
        post.authorMemberId === authCtx.memberId ||
        isWallManager,
      createdAt: c.createdAt.toISOString(),
    }));

    return NextResponse.json({ comments });
  } catch (err) {
    return authErrorResponse(err);
  }
}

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

    const parsedBody = await parseJsonBodySafe<{ content?: unknown }>(req);
    if (!parsedBody.ok) return parsedBody.response;

    if (typeof parsedBody.data.content !== 'string') {
      return NextResponse.json(
        { error: 'نص التعليق مطلوب', code: 'EMPTY_COMMENT' },
        { status: 400 }
      );
    }

    const rawContent = parsedBody.data.content.trim();
    if (rawContent.length === 0) {
      return NextResponse.json(
        { error: 'لا يمكن إرسال تعليق فارغ', code: 'EMPTY_COMMENT' },
        { status: 400 }
      );
    }
    if (rawContent.length > 1000) {
      return NextResponse.json(
        { error: 'التعليق طويل جداً (الحد الأقصى 1000 حرف)', code: 'COMMENT_TOO_LONG' },
        { status: 400 }
      );
    }

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const wf = await applySocialWordFilter(authCtx, rawContent, member);
    if (!wf.ok) return wf.response;

    const now = new Date();
    const txResult = await db.transaction(async (tx) => {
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
        .limit(1);

      if (!post) {
        return null;
      }

      const [cRes] = await tx.insert(wallComments).values({
        tenantId: tenant.id,
        postId,
        authorMemberId: member.id,
        content: wf.sanitizedText,
        isDeleted: false,
        createdAt: now,
      });

      await tx
        .update(wallPosts)
        .set({ commentsCount: sql`${wallPosts.commentsCount} + 1` })
        .where(and(eq(wallPosts.tenantId, tenant.id), eq(wallPosts.id, postId)));

      const [updatedPost] = await tx
        .select({ commentsCount: wallPosts.commentsCount })
        .from(wallPosts)
        .where(and(eq(wallPosts.tenantId, tenant.id), eq(wallPosts.id, postId)))
        .limit(1);

      return {
        commentId: Number(cRes.insertId),
        commentsCount: updatedPost?.commentsCount ?? post.commentsCount + 1,
      };
    });

    if (!txResult) {
      return NextResponse.json(
        { error: 'المنشور غير موجود', code: 'POST_NOT_FOUND' },
        { status: 404 }
      );
    }

    const authorsMap = await resolveSocialAuthorsMap(tenant.id, [member.id]);
    const comment: WallCommentDTO = {
      id: txResult.commentId,
      postId,
      authorMemberId: member.id,
      author: authorsMap.get(member.id) ?? fallbackAuthor(member.id),
      content: wf.sanitizedText,
      canDelete: true,
      createdAt: now.toISOString(),
    };

    return NextResponse.json(
      {
        comment,
        commentsCount: txResult.commentsCount,
        warning: wf.warning,
      },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
