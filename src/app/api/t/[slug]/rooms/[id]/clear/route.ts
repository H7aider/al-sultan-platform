import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { messages } from '@/db/schema';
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

    const [res] = await db
      .update(messages)
      .set({ isDeleted: true, deletedByMemberId: authCtx.memberId })
      .where(
        and(
          eq(messages.tenantId, tenant.id),
          eq(messages.roomId, roomId),
          eq(messages.isDeleted, false)
        )
      );

    await scope.insertMessage({
      roomId,
      senderMemberId: authCtx.memberId,
      senderNickSnapshot: authCtx.decoratedNick,
      kind: 'system',
      content: `🧹 تم مسح رسائل الغرفة بواسطة ${authCtx.decoratedNick}`,
    });

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'clear_room_messages',
      targetType: 'room',
      targetId: String(roomId),
      targetLabel: room.name,
      metadataJson: { clearedCount: res.affectedRows },
    });

    return NextResponse.json({ ok: true, roomId, clearedCount: res.affectedRows });
  } catch (err) {
    return authErrorResponse(err);
  }
}
