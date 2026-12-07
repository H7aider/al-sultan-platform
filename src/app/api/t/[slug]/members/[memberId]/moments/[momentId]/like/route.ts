import { NextResponse } from 'next/server';
import { and, count, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  memberMomentBlocks,
  memberMomentLikes,
  memberMoments,
} from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function POST(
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
    if (!Number.isSafeInteger(ownerId) || !Number.isSafeInteger(momentId)) {
      return NextResponse.json({ error: 'بيانات غير صالحة' }, { status: 400 });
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

    if (ownerId !== authCtx.memberId && authCtx.platformRole !== 'super_admin') {
      const [blocked] = await db
        .select({ id: memberMomentBlocks.id })
        .from(memberMomentBlocks)
        .where(
          and(
            eq(memberMomentBlocks.tenantId, tenant.id),
            eq(memberMomentBlocks.ownerMemberId, ownerId),
            eq(memberMomentBlocks.blockedMemberId, authCtx.memberId)
          )
        )
        .limit(1);
      if (blocked) {
        return NextResponse.json(
          { error: 'لا يمكنك التفاعل مع لحظات هذا العضو', code: 'MOMENTS_BLOCKED' },
          { status: 403 }
        );
      }
    }

    const [existing] = await db
      .select({ id: memberMomentLikes.id })
      .from(memberMomentLikes)
      .where(
        and(
          eq(memberMomentLikes.tenantId, tenant.id),
          eq(memberMomentLikes.momentId, momentId),
          eq(memberMomentLikes.memberId, authCtx.memberId)
        )
      )
      .limit(1);

    let liked = false;
    if (existing) {
      await db.delete(memberMomentLikes).where(eq(memberMomentLikes.id, existing.id));
      liked = false;
    } else {
      await db.insert(memberMomentLikes).values({
        tenantId: tenant.id,
        momentId,
        memberId: authCtx.memberId,
        createdAt: new Date(),
      });
      liked = true;
    }

    const [cntRow] = await db
      .select({ total: count() })
      .from(memberMomentLikes)
      .where(
        and(
          eq(memberMomentLikes.tenantId, tenant.id),
          eq(memberMomentLikes.momentId, momentId)
        )
      );
    const likesCount = Number(cntRow?.total ?? 0);

    await db
      .update(memberMoments)
      .set({ likesCount })
      .where(and(eq(memberMoments.tenantId, tenant.id), eq(memberMoments.id, momentId)));

    return NextResponse.json({ ok: true, liked, likesCount });
  } catch (err) {
    return authErrorResponse(err);
  }
}
