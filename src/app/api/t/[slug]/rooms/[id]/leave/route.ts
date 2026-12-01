import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  deleteTempRoomIfEmpty,
  getRouteParams,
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

    const defaultRoomId = await resolveDefaultRoomId(scope);
    const fallbackRoomId = defaultRoomId !== roomId ? defaultRoomId : null;

    await releaseMemberMics(tenant.id, authCtx.memberId, roomId);
    await scope.updateMember(authCtx.memberId, {
      currentRoomId: fallbackRoomId,
    });

    const tempRoomDeleted = await deleteTempRoomIfEmpty(scope, roomId);

    return NextResponse.json({
      left: true,
      tempRoomDeleted,
      fallbackRoomId,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
