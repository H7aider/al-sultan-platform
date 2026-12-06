import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

/**
 * In-chat quick announcement endpoint (used from SettingsDrawer inside chat).
 * Posts an inline colored announcement into the current room or all rooms.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    if (
      authCtx.platformRole !== 'super_admin' &&
      !hasPermission(authCtx, 'SEND_ANNOUNCEMENT')
    ) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية نشر إعلان عام في الشات', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      title?: string;
      content?: string;
      titleColor?: string;
      textColor?: string;
      bgColor?: string;
      targetScope?: 'current' | 'all';
      roomId?: number | null;
    };

    const content = typeof body.content === 'string'
      ? body.content.replace(/<[^>]*>/g, '').trim().slice(0, 1000)
      : '';
    if (content.length < 2) {
      return NextResponse.json(
        { error: 'يرجى كتابة نص الإعلان (حرفين على الأقل)' },
        { status: 400 }
      );
    }

    const member = await scope.getMemberById(authCtx.memberId);
    const title =
      typeof body.title === 'string' && body.title.trim().length > 0
        ? body.title.replace(/<[^>]*>/g, '').trim().slice(0, 80)
        : authCtx.decoratedNick;

    const hexRegex = /^#[0-9a-fA-F]{3,8}$/;
    const titleColor =
      typeof body.titleColor === 'string' && hexRegex.test(body.titleColor.trim())
        ? body.titleColor.trim()
        : '#dc2626';
    const textColor =
      typeof body.textColor === 'string' && hexRegex.test(body.textColor.trim())
        ? body.textColor.trim()
        : '#1e3a8a';
    const bgColor =
      typeof body.bgColor === 'string' && hexRegex.test(body.bgColor.trim())
        ? body.bgColor.trim()
        : '#eff6ff';

    const targetScope = body.targetScope === 'current' ? 'current' : 'all';
    const allRooms = await scope.listRooms();
    let targetRoomIds: number[] = [];

    if (targetScope === 'current') {
      const requestedRoomId =
        typeof body.roomId === 'number' && body.roomId > 0
          ? body.roomId
          : member?.currentRoomId ?? allRooms[0]?.id ?? null;
      if (requestedRoomId) targetRoomIds = [requestedRoomId];
    } else {
      targetRoomIds = allRooms.map((r) => r.id);
    }

    if (targetRoomIds.length === 0) {
      return NextResponse.json({ error: 'لا توجد غرفة متاحة لنشر الإعلان' }, { status: 400 });
    }

    for (const rid of targetRoomIds) {
      await scope.insertMessage({
        roomId: rid,
        senderMemberId: authCtx.memberId,
        senderNickSnapshot: authCtx.decoratedNick,
        senderRankSnapshot: 'إعلان',
        senderColorSnapshot: titleColor,
        senderFontSnapshot: member?.fontFamily ?? null,
        kind: 'announcement',
        content,
        metadataJson: {
          title,
          titleColor,
          textColor,
          bgColor,
          avatarMediaId: member?.avatarMediaId ?? tenant.logoMediaId ?? null,
          senderNick: authCtx.decoratedNick,
          isPeriodic: false,
        },
      });
    }

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'chat_publish_announcement',
      targetType: 'announcement',
      targetLabel: title,
      metadataJson: { targetScope, roomsCount: targetRoomIds.length },
    });

    return NextResponse.json({ ok: true, roomsCount: targetRoomIds.length }, { status: 201 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
