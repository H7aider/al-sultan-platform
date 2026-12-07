import { NextResponse } from 'next/server';
import {
  authErrorResponse,
  requireTenantAuth,
  verifyPassword,
} from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import {
  checkRoomKickBan,
  countRoomOnlineMembers,
  deleteTempRoomIfEmpty,
  emitRoomPresenceMessage,
  getEnrichedRoomMics,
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

    const room = await scope.getRoomById(roomId);
    if (!room) {
      return NextResponse.json(
        { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      password?: string;
    };

    if (authCtx.platformRole !== 'super_admin') {
      const roomKick = await checkRoomKickBan(tenant.id, authCtx.memberId, roomId);
      if (roomKick) {
        return NextResponse.json(
          {
            error: roomKick.reason || 'تم طردك من هذه الغرفة مؤقتاً',
            code: 'ROOM_KICKED',
            details: { expiresAt: roomKick.expiresAt },
          },
          { status: 403 }
        );
      }
    }

    const canBypassGates =
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 100 ||
      hasPermission(authCtx, 'MANAGE_ROOMS');

    if (!canBypassGates) {
      if (member.likesCount < room.minLikes) {
        return NextResponse.json(
          {
            error: `يتطلب دخول هذه الغرفة ${room.minLikes} إعجاب على الأقل`,
            code: 'MIN_LIKES_REQUIRED',
          },
          { status: 403 }
        );
      }

      if (room.isPasswordProtected && room.passwordHash) {
        const provided = typeof body.password === 'string' ? body.password : '';
        if (!provided || !(await verifyPassword(provided, room.passwordHash))) {
          return NextResponse.json(
            { error: 'كلمة مرور الغرفة غير صحيحة أو مطلوبة', code: 'ROOM_PASSWORD_REQUIRED' },
            { status: 403 }
          );
        }
      }

      if (member.currentRoomId !== roomId) {
        const currentCount = await countRoomOnlineMembers(tenant.id, roomId);
        if (currentCount >= room.maxUsers) {
          return NextResponse.json(
            { error: 'الغرفة ممتلئة حالياً', code: 'ROOM_FULL' },
            { status: 403 }
          );
        }
      }
    }

    const prevRoomId = member.currentRoomId;
    if (prevRoomId && prevRoomId !== roomId) {
      await releaseMemberMics(tenant.id, authCtx.memberId, prevRoomId);
      if (!member.isStealth) {
        await emitRoomPresenceMessage(scope, {
          roomId: prevRoomId,
          member,
          kind: 'move',
          targetRoomId: room.id,
          targetRoomName: room.name,
        });
      }
    }

    await scope.touchPresence(authCtx.memberId, authCtx.sessionId, roomId);
    await scope.touchActivity(authCtx.memberId);
    await scope.updateRoom(roomId, { lastActivityAt: new Date() });

    let prevTempDeleted = false;
    if (prevRoomId && prevRoomId !== roomId) {
      prevTempDeleted = await deleteTempRoomIfEmpty(scope, prevRoomId);
    }

    let joinMessageRow = null;
    if (prevRoomId !== roomId && !member.isStealth) {
      joinMessageRow = await emitRoomPresenceMessage(scope, {
        roomId: room.id,
        member,
        kind: 'join',
        roomName: room.name,
      });
    }
    const roomCursorId = joinMessageRow
      ? joinMessageRow.id
      : await scope.getLatestMessageId(room.id);

    if (member.isWatched) {
      await scope.writeWatchLog({
        targetMemberId: member.id,
        eventType: 'join_room',
        summary: `دخل الغرفة: ${room.name}`,
        roomId: room.id,
      });
    }

    const mics = await getEnrichedRoomMics(tenant.id, scope, roomId);

    return NextResponse.json({
      ok: true,
      prevTempDeleted,
      joinMessage: joinMessageRow ? mapMessageToDTO(joinMessageRow) : null,
      roomCursorId,
      room: {
        id: room.id,
        name: room.name,
        description: room.description,
        welcomeMessage: room.welcomeMessage,
        isPasswordProtected: room.isPasswordProtected,
        minLikes: room.minLikes,
        maxUsers: room.maxUsers,
        voiceEnabled: room.voiceEnabled,
        micMinLikes: room.micMinLikes,
        isTemporary: room.isTemporary,
        isFrozen: room.isFrozen,
        isDefault: room.isDefault,
        iconMediaId: room.iconMediaId,
        color: room.color,
        createdByMemberId: room.createdByMemberId,
        lastActivityAt: new Date().toISOString(),
      },
      mics,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
