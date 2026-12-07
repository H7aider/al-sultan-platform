import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { messages } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkLikeRequirement } from '@/lib/like-gates';
import { normalizePointsEconomy } from '@/lib/points-economy';
import { hasPermission } from '@/lib/permissions';
import {
  checkRoomKickBan,
  countRoomOnlineMembers,
  getRouteParams,
  toggleMessageReaction,
} from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const messageId = Number(id);
    if (!Number.isSafeInteger(messageId) || messageId <= 0) {
      return NextResponse.json(
        { error: 'معرف الرسالة غير صالح', code: 'INVALID_MESSAGE_ID' },
        { status: 400 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as { emoji?: string };
    const emoji = typeof body.emoji === 'string' ? body.emoji.trim() : '';
    if (emoji.length === 0 || emoji.length > 16) {
      return NextResponse.json(
        { error: 'رمز التفاعل غير صالح', code: 'INVALID_EMOJI' },
        { status: 400 }
      );
    }

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const [targetMsg] = await db
      .select({ id: messages.id, roomId: messages.roomId, senderMemberId: messages.senderMemberId })
      .from(messages)
      .where(
        and(
          eq(messages.tenantId, tenant.id),
          eq(messages.id, messageId),
          eq(messages.isDeleted, false)
        )
      )
      .limit(1);

    if (!targetMsg) {
      return NextResponse.json(
        { error: 'الرسالة غير موجودة', code: 'MESSAGE_NOT_FOUND' },
        { status: 404 }
      );
    }

    const room = await scope.getRoomById(targetMsg.roomId);
    if (!room) {
      return NextResponse.json(
        { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (authCtx.platformRole !== 'super_admin') {
      const kick = await checkRoomKickBan(tenant.id, authCtx.memberId, targetMsg.roomId);
      if (kick) {
        return NextResponse.json(
          { error: kick.reason || 'تم طردك من هذه الغرفة', code: 'ROOM_KICKED' },
          { status: 403 }
        );
      }

      const canBypassGates =
        authCtx.rankWeight >= 100 || hasPermission(authCtx, 'MANAGE_ROOMS');

      if (!canBypassGates && member.currentRoomId !== targetMsg.roomId) {
        if (member.likesCount < room.minLikes) {
          return NextResponse.json(
            {
              error: `يتطلب التفاعل في هذه الغرفة ${room.minLikes} إعجاب على الأقل`,
              code: 'MIN_LIKES_REQUIRED',
            },
            { status: 403 }
          );
        }
        if (room.isPasswordProtected) {
          return NextResponse.json(
            {
              error: 'لا تملك صلاحية التفاعل في هذه الغرفة المحمية',
              code: 'ROOM_PASSWORD_REQUIRED',
            },
            { status: 403 }
          );
        }
        const currentCount = await countRoomOnlineMembers(tenant.id, targetMsg.roomId);
        if (currentCount >= room.maxUsers) {
          return NextResponse.json(
            { error: 'الغرفة ممتلئة حالياً', code: 'ROOM_FULL' },
            { status: 403 }
          );
        }
      }
    }

    const [settings, activePurchases] = await Promise.all([
      scope.getSettings(),
      scope.listActivePurchasesForMember(authCtx.memberId),
    ]);
    const reactGate = checkLikeRequirement({
      actor: authCtx,
      currentLikes: member.likesCount,
      rawRequirements: settings?.likeRequirementsJson,
      feature: 'reactions',
      activePurchases,
    });
    if (!reactGate.allowed) {
      return NextResponse.json(
        { error: reactGate.error, code: 'MIN_LIKES_REQUIRED' },
        { status: 403 }
      );
    }

    const reactionsJson = await toggleMessageReaction(
      tenant.id,
      messageId,
      authCtx.memberId,
      emoji
    );

    // Optional reaction points bonus for the message author (when someone else adds a reaction!)
    const eco = normalizePointsEconomy(settings?.pointsEconomyJson);
    const addedNow = Boolean(reactionsJson[emoji]?.includes(authCtx.memberId));
    if (
      addedNow &&
      eco.reactionPointsEnabled &&
      eco.pointsPerReaction > 0 &&
      targetMsg.senderMemberId !== authCtx.memberId
    ) {
      await scope.awardMemberPoints(targetMsg.senderMemberId, eco.pointsPerReaction);
    }

    return NextResponse.json({ ok: true, messageId, reactionsJson });
  } catch (err) {
    return authErrorResponse(err);
  }
}
