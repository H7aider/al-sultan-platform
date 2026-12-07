import { NextResponse } from 'next/server';
import { and, eq, lte, max } from 'drizzle-orm';
import { db } from '@/db';
import { messages, rooms } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    if (
      authCtx.platformRole !== 'super_admin' &&
      !hasPermission(authCtx, 'DELETE_MESSAGES') &&
      !hasPermission(authCtx, 'MANAGE_ROOMS') &&
      !hasPermission(authCtx, 'FREEZE_ROOM')
    ) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية مسح رسائل الغرفة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const roomId = Number(id);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) {
      return NextResponse.json({ error: 'معرف الغرفة غير صالح' }, { status: 400 });
    }

    const room = await scope.getRoomById(roomId);
    if (!room) {
      return NextResponse.json({ error: 'الغرفة غير موجودة' }, { status: 404 });
    }

    // Capture the highest message ID in THIS room before wiping so every connected client clears live!
    const [maxRow] = await db
      .select({ maxId: max(messages.id) })
      .from(messages)
      .where(and(eq(messages.tenantId, tenant.id), eq(messages.roomId, roomId)));
    const clearBeforeId = Number(maxRow?.maxId ?? 0);

    let clearedCount = 0;
    if (clearBeforeId > 0) {
      const [res] = await db
        .update(messages)
        .set({ isDeleted: true, deletedByMemberId: authCtx.memberId })
        .where(
          and(
            eq(messages.tenantId, tenant.id),
            eq(messages.roomId, roomId),
            lte(messages.id, clearBeforeId),
            eq(messages.isDeleted, false)
          )
        );
      clearedCount = res.affectedRows;

      await db
        .update(rooms)
        .set({ clearedBeforeMessageId: clearBeforeId })
        .where(and(eq(rooms.tenantId, tenant.id), eq(rooms.id, roomId)));
    }

    await scope.insertMessage({
      roomId,
      senderMemberId: authCtx.memberId,
      senderNickSnapshot: authCtx.decoratedNick,
      kind: 'system',
      content: `🧹 تم مسح رسائل هذه الغرفة بواسطة ${authCtx.decoratedNick}`,
    });

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'clear_room_messages',
      targetType: 'room',
      targetId: String(roomId),
      targetLabel: room.name,
      metadataJson: { clearedCount, clearedBeforeMessageId: clearBeforeId },
    });

    return NextResponse.json({
      ok: true,
      roomId,
      clearedCount,
      clearedBeforeMessageId: clearBeforeId,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
