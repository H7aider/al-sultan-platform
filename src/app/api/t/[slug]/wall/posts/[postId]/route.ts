import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { wallPosts } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  canManageWall,
  getSocialRouteParams,
  parseJsonBodySafe,
  parsePositiveInt,
} from '@/components/social/server/social-helpers';

export async function DELETE(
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

    const [post] = await db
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
      return NextResponse.json(
        { error: 'المنشور غير موجود', code: 'POST_NOT_FOUND' },
        { status: 404 }
      );
    }

    const isOwnerOrMod = canManageWall(authCtx);
    if (post.authorMemberId !== authCtx.memberId && !isOwnerOrMod) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية حذف هذا المنشور', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    await db
      .update(wallPosts)
      .set({ isDeleted: true })
      .where(and(eq(wallPosts.tenantId, tenant.id), eq(wallPosts.id, postId)));

    if (post.authorMemberId !== authCtx.memberId) {
      await scope.writeAuditLog({
        actorPlatformUserId: authCtx.platformUserId,
        actorMemberId: authCtx.memberId,
        actorLabel: authCtx.decoratedNick,
        action: 'wall.post.delete',
        targetType: 'wall_post',
        targetId: String(postId),
        targetLabel: post.content.slice(0, 80) || `منشور #${postId}`,
      });
    }

    return NextResponse.json({ deleted: true, id: postId });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; postId: string }> }
) {
  try {
    const { slug, postId: rawPostId } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    if (!canManageWall(authCtx)) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية تثبيت منشورات الحائط', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const postId = parsePositiveInt(rawPostId);
    if (!postId) {
      return NextResponse.json(
        { error: 'معرف المنشور غير صالح', code: 'INVALID_POST_ID' },
        { status: 400 }
      );
    }

    const parsedBody = await parseJsonBodySafe<{ isPinned?: unknown }>(req);
    if (!parsedBody.ok) return parsedBody.response;

    if (typeof parsedBody.data.isPinned !== 'boolean') {
      return NextResponse.json(
        { error: 'قيمة التثبيت يجب أن تكون منطقية', code: 'INVALID_PIN_VALUE' },
        { status: 400 }
      );
    }

    const [post] = await db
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
      return NextResponse.json(
        { error: 'المنشور غير موجود', code: 'POST_NOT_FOUND' },
        { status: 404 }
      );
    }

    await db
      .update(wallPosts)
      .set({ isPinned: parsedBody.data.isPinned })
      .where(and(eq(wallPosts.tenantId, tenant.id), eq(wallPosts.id, postId)));

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: parsedBody.data.isPinned ? 'wall.post.pin' : 'wall.post.unpin',
      targetType: 'wall_post',
      targetId: String(postId),
      targetLabel: post.content.slice(0, 80) || `منشور #${postId}`,
    });

    return NextResponse.json({
      ok: true,
      id: postId,
      isPinned: parsedBody.data.isPinned,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
