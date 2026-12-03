import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  deleteTempRoomIfEmpty,
  emitRoomPresenceMessage,
  getRouteParams,
  mapMessageToDTO,
  releaseMemberMics,
  resolveDefaultRoomId,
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
    const defaultRoomId = await resolveDefaultRoomId(scope);
    const fallbackRoomId = defaultRoomId !== roomId ? defaultRoomId : null;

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
      currentRoomId: fallbackRoomId,
    });

    const tempRoomDeleted = await deleteTempRoomIfEmpty(scope, roomId);

    let joinMessageRow = null;
    if (fallbackRoomId && member && !member.isStealth) {
      joinMessageRow = await emitRoomPresenceMessage(scope, {
        roomId: fallbackRoomId,
        member,
        kind: 'join',
      });
    }
    const roomCursorId = joinMessageRow
      ? joinMessageRow.id
      : fallbackRoomId
        ? await scope.getLatestMessageId(fallbackRoomId)
        : 0;

    return NextResponse.json({
      left: true,
      tempRoomDeleted,
      fallbackRoomId,
      leaveMessage: leaveMessageRow ? mapMessageToDTO(leaveMessageRow) : null,
      joinMessage: joinMessageRow ? mapMessageToDTO(joinMessageRow) : null,
      roomCursorId,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
