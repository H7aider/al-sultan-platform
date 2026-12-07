import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { memberMomentBlocks } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

/**
 * Toggle blocking/unblocking a member from viewing the caller's own Moments & Gallery.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId: rawMemberId } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const ownerId = Number(rawMemberId);
    if (ownerId !== authCtx.memberId) {
      return NextResponse.json(
        { error: 'يمكنك إدارة قائمة الحظر الخاصة بلحظاتك فقط', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      targetMemberId?: number;
      block?: boolean;
    };
    const targetMemberId = Number(body.targetMemberId);
    if (
      !Number.isSafeInteger(targetMemberId) ||
      targetMemberId <= 0 ||
      targetMemberId === authCtx.memberId
    ) {
      return NextResponse.json({ error: 'معرف العضو غير صالح' }, { status: 400 });
    }

    const [existing] = await db
      .select({ id: memberMomentBlocks.id })
      .from(memberMomentBlocks)
      .where(
        and(
          eq(memberMomentBlocks.tenantId, tenant.id),
          eq(memberMomentBlocks.ownerMemberId, authCtx.memberId),
          eq(memberMomentBlocks.blockedMemberId, targetMemberId)
        )
      )
      .limit(1);

    const shouldBlock = typeof body.block === 'boolean' ? body.block : !existing;

    if (shouldBlock && !existing) {
      await db.insert(memberMomentBlocks).values({
        tenantId: tenant.id,
        ownerMemberId: authCtx.memberId,
        blockedMemberId: targetMemberId,
        createdAt: new Date(),
      });
    } else if (!shouldBlock && existing) {
      await db
        .delete(memberMomentBlocks)
        .where(eq(memberMomentBlocks.id, existing.id));
    }

    return NextResponse.json({ ok: true, targetMemberId, blocked: shouldBlock });
  } catch (err) {
    return authErrorResponse(err);
  }
}
