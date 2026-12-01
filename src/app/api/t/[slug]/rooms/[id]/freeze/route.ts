import { NextResponse } from 'next/server';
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
    const { scope } = authCtx;

    if (
      !hasPermission(authCtx, 'FREEZE_ROOM') &&
      !hasPermission(authCtx, 'MANAGE_ROOMS')
    ) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية تجميد أو فك تجميد الغرفة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const roomId = Number(id);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) {
      return NextResponse.json(
        { error: 'معرف الغرفة غير صالح', code: 'INVALID_ROOM_ID' },
        { status: 400 }
      );
    }

    const room = await scope.getRoomById(roomId);
    if (!room) {
      return NextResponse.json(
        { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as { isFrozen?: boolean };
    const nextFrozen =
      typeof body.isFrozen === 'boolean' ? body.isFrozen : !room.isFrozen;

    await scope.updateRoom(roomId, { isFrozen: nextFrozen });
    await scope.insertMessage({
      roomId,
      senderMemberId: authCtx.memberId,
      senderNickSnapshot: authCtx.decoratedNick,
      kind: 'system',
      content: nextFrozen
        ? `تم تجميد الغرفة بواسطة ${authCtx.decoratedNick}`
        : `تم فك تجميد الغرفة بواسطة ${authCtx.decoratedNick}`,
    });

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'freeze_room',
      targetType: 'room',
      targetId: String(roomId),
      targetLabel: room.name,
      metadataJson: { isFrozen: nextFrozen },
    });

    return NextResponse.json({ ok: true, roomId, isFrozen: nextFrozen });
  } catch (err) {
    return authErrorResponse(err);
  }
}
