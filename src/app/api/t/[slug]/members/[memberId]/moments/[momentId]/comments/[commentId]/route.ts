import { NextResponse } from 'next/server';
import { and, count, eq } from 'drizzle-orm';
import { db } from '@/db';
import { memberMomentComments, memberMoments } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function DELETE(
  req: Request,
  context: {
    params: Promise<{
      slug: string;
      memberId: string;
      momentId: string;
      commentId: string;
    }>;
  }
) {
  try {
    const {
      slug,
      memberId: rawMemberId,
      momentId: rawMomentId,
      commentId: rawCommentId,
    } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const ownerId = Number(rawMemberId);
    const momentId = Number(rawMomentId);
    const commentId = Number(rawCommentId);
    if (
      !Number.isSafeInteger(ownerId) ||
      !Number.isSafeInteger(momentId) ||
      !Number.isSafeInteger(commentId)
    ) {
      return NextResponse.json({ error: 'بيانات غير صالحة' }, { status: 400 });
    }

    const [comment] = await db
      .select()
      .from(memberMomentComments)
      .where(
        and(
          eq(memberMomentComments.tenantId, tenant.id),
          eq(memberMomentComments.momentId, momentId),
          eq(memberMomentComments.id, commentId)
        )
      )
      .limit(1);

    if (!comment) {
      return NextResponse.json({ error: 'التعليق غير موجود' }, { status: 404 });
    }

    const canDelete =
      comment.authorMemberId === authCtx.memberId ||
      ownerId === authCtx.memberId ||
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 50 ||
      hasPermission(authCtx, 'DELETE_MESSAGES');

    if (!canDelete) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية حذف هذا التعليق', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    await db
      .delete(memberMomentComments)
      .where(
        and(
          eq(memberMomentComments.tenantId, tenant.id),
          eq(memberMomentComments.id, commentId)
        )
      );

    const [cntRow] = await db
      .select({ total: count() })
      .from(memberMomentComments)
      .where(
        and(
          eq(memberMomentComments.tenantId, tenant.id),
          eq(memberMomentComments.momentId, momentId)
        )
      );
    const commentsCount = Number(cntRow?.total ?? 0);

    await db
      .update(memberMoments)
      .set({ commentsCount })
      .where(and(eq(memberMoments.tenantId, tenant.id), eq(memberMoments.id, momentId)));

    return NextResponse.json({ ok: true, commentId, commentsCount });
  } catch (err) {
    return authErrorResponse(err);
  }
}
