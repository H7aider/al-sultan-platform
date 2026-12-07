import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  memberMomentComments,
  memberMomentLikes,
  memberMoments,
} from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string; momentId: string }> }
) {
  try {
    const { slug, memberId: rawMemberId, momentId: rawMomentId } =
      await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const ownerId = Number(rawMemberId);
    const momentId = Number(rawMomentId);
    if (
      !Number.isSafeInteger(ownerId) ||
      ownerId <= 0 ||
      !Number.isSafeInteger(momentId) ||
      momentId <= 0
    ) {
      return NextResponse.json({ error: 'معرف اللحظة غير صالح' }, { status: 400 });
    }

    const [moment] = await db
      .select()
      .from(memberMoments)
      .where(
        and(
          eq(memberMoments.tenantId, tenant.id),
          eq(memberMoments.id, momentId),
          eq(memberMoments.authorMemberId, ownerId)
        )
      )
      .limit(1);

    if (!moment) {
      return NextResponse.json({ error: 'اللحظة غير موجودة' }, { status: 404 });
    }

    const canDelete =
      moment.authorMemberId === authCtx.memberId ||
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 50 ||
      hasPermission(authCtx, 'DELETE_MESSAGES');

    if (!canDelete) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية حذف هذه اللحظة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    await Promise.all([
      db
        .delete(memberMomentLikes)
        .where(
          and(
            eq(memberMomentLikes.tenantId, tenant.id),
            eq(memberMomentLikes.momentId, momentId)
          )
        ),
      db
        .delete(memberMomentComments)
        .where(
          and(
            eq(memberMomentComments.tenantId, tenant.id),
            eq(memberMomentComments.momentId, momentId)
          )
        ),
      db
        .delete(memberMoments)
        .where(and(eq(memberMoments.tenantId, tenant.id), eq(memberMoments.id, momentId))),
    ]);

    return NextResponse.json({ ok: true, momentId });
  } catch (err) {
    return authErrorResponse(err);
  }
}
