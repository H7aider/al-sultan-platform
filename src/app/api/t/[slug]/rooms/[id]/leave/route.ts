import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  deleteTempRoomIfEmpty,
  emitRoomPresenceMessage,
  getRouteParams,
  mapMessageToDTO,
  releaseMemberMics,
} from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const roomId = Number(id);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) {
      return NextResponse.json(
        { error: 'معرف الغرفة غير صالح', code: 'INVALID_ROOM_ID' },
        { status: 400 }
      );
    }

    const member = await scope.getMemberById(authCtx.memberId);

    let leaveMessageRow = null;
    if (member && !member.isStealth) {
      leaveMessageRow = await emitRoomPresenceMessage(scope, {
        roomId,
        member,
        kind: 'leave_room',
      });
    }

    await releaseMemberMics(tenant.id, authCtx.memberId, roomId);
    await scope.updateMember(authCtx.memberId, {
      currentRoomId: null,
      isRoomless: true,
    });

    const tempRoomDeleted = await deleteTempRoomIfEmpty(scope, roomId);

    return NextResponse.json({
      left: true,
      isRoomless: true,
      tempRoomDeleted,
      fallbackRoomId: null,
      leaveMessage: leaveMessageRow ? mapMessageToDTO(leaveMessageRow) : null,
      joinMessage: null,
      roomCursorId: 0,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
