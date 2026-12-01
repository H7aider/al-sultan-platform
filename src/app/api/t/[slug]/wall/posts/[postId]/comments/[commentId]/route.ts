import { NextResponse } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { wallComments, wallPosts } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  canManageWall,
  getSocialRouteParams,
  parsePositiveInt,
} from '@/components/social/server/social-helpers';

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; postId: string; commentId: string }> }
) {
  try {
    const {
      slug,
      postId: rawPostId,
      commentId: rawCommentId,
    } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const postId = parsePositiveInt(rawPostId);
    const commentId = parsePositiveInt(rawCommentId);
    if (!postId || !commentId) {
      return NextResponse.json(
        { error: 'معرف المنشور أو التعليق غير صالح', code: 'INVALID_ID' },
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

    const [comment] = await db
      .select()
      .from(wallComments)
      .where(
        and(
          eq(wallComments.tenantId, tenant.id),
          eq(wallComments.postId, postId),
          eq(wallComments.id, commentId),
          eq(wallComments.isDeleted, false)
        )
      )
      .limit(1);

    if (!comment) {
      return NextResponse.json(
        { error: 'التعليق غير موجود', code: 'COMMENT_NOT_FOUND' },
        { status: 404 }
      );
    }

    const isAllowed =
      comment.authorMemberId === authCtx.memberId ||
      post.authorMemberId === authCtx.memberId ||
      canManageWall(authCtx);

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية حذف هذا التعليق', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    await db.transaction(async (tx) => {
      const [delRes] = await tx
        .update(wallComments)
        .set({ isDeleted: true })
        .where(
          and(
            eq(wallComments.tenantId, tenant.id),
            eq(wallComments.postId, postId),
            eq(wallComments.id, commentId),
            eq(wallComments.isDeleted, false)
          )
        );

      if (delRes.affectedRows > 0) {
        await tx
          .update(wallPosts)
          .set({
            commentsCount: sql`GREATEST(0, ${wallPosts.commentsCount} - 1)`,
          })
          .where(and(eq(wallPosts.tenantId, tenant.id), eq(wallPosts.id, postId)));
      }
    });

    return NextResponse.json({ deleted: true, id: commentId });
  } catch (err) {
    return authErrorResponse(err);
  }
}
