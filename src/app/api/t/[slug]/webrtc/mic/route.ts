import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { roomMics } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkLikeRequirement } from '@/lib/like-gates';
import { canActOnTarget, hasPermission } from '@/lib/permissions';
import {
  claimRoomMicSlot,
  getEnrichedRoomMics,
  getPlatformRolesMap,
  getRouteParams,
  resolveDefaultRoomId,
  resolveMemberEffectiveRank,
} from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      roomId?: number;
      slotIndex?: number;
      isSpeaking?: boolean;
    };

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const roomId =
      typeof body.roomId === 'number' && body.roomId > 0
        ? body.roomId
        : member.currentRoomId ?? (await resolveDefaultRoomId(scope));

    if (!roomId) {
      return NextResponse.json(
        { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    const room = await scope.getRoomById(roomId);
    if (!room) {
      return NextResponse.json(
        { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    const slotIndex = Number(body.slotIndex ?? -1);
    const needsSlot =
      action === 'claim' ||
      action === 'join' ||
      action === 'leave' ||
      action === 'speaking' ||
      action === 'mod_mute' ||
      action === 'mod_unmute' ||
      action === 'mod_pull';

    if (needsSlot && (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 9)) {
      return NextResponse.json(
        { error: 'رقم خانة المايك غير صالح (0..9)', code: 'INVALID_SLOT_INDEX' },
        { status: 400 }
      );
    }

    if (action === 'claim' || action === 'join') {
      const roomMaxMics = Math.max(0, Math.min(10, Number(room.maxMics ?? 5)));
      if (!room.voiceEnabled || roomMaxMics <= 0) {
        return NextResponse.json(
          { error: 'الصوتيات والمايكات معطلة في هذه الغرفة', code: 'VOICE_DISABLED' },
          { status: 403 }
        );
      }
      if (slotIndex >= roomMaxMics) {
        return NextResponse.json(
          { error: `عدد المايكات المتاحة في هذه الغرفة هو ${roomMaxMics} فقط`, code: 'MIC_SLOT_OUT_OF_RANGE' },
          { status: 400 }
        );
      }
      if (authCtx.platformRole !== 'super_admin') {
        if (member.currentRoomId !== roomId) {
          return NextResponse.json(
            { error: 'يجب الانضمام إلى الغرفة أولاً لاستلام المايك', code: 'NOT_IN_ROOM' },
            { status: 403 }
          );
        }
        const [settings, activePurchases] = await Promise.all([
          scope.getSettings(),
          scope.listActivePurchasesForMember(authCtx.memberId),
        ]);
        const micGate = checkLikeRequirement({
          actor: authCtx,
          currentLikes: member.likesCount,
          rawRequirements: settings?.likeRequirementsJson,
          feature: 'mic',
          extraMinimum: room.micMinLikes,
          activePurchases,
        });
        if (!micGate.allowed) {
          return NextResponse.json(
            {
              error: micGate.error,
              code: 'MIC_MIN_LIKES_REQUIRED',
            },
            { status: 403 }
          );
        }
      }

      await claimRoomMicSlot(tenant.id, roomId, slotIndex, authCtx.memberId);
      const mics = await getEnrichedRoomMics(tenant.id, scope, roomId);
      return NextResponse.json({ ok: true, mics });
    }

    if (action === 'leave') {
      await db
        .update(roomMics)
        .set({
          holderMemberId: null,
          isMutedByMod: false,
          isSpeaking: false,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(roomMics.tenantId, tenant.id),
            eq(roomMics.roomId, roomId),
            eq(roomMics.slotIndex, slotIndex),
            eq(roomMics.holderMemberId, authCtx.memberId)
          )
        );
      const mics = await getEnrichedRoomMics(tenant.id, scope, roomId);
      return NextResponse.json({ ok: true, mics });
    }

    if (action === 'speaking') {
      const [slot] = await db
        .select()
        .from(roomMics)
        .where(
          and(
            eq(roomMics.tenantId, tenant.id),
            eq(roomMics.roomId, roomId),
            eq(roomMics.slotIndex, slotIndex)
          )
        )
        .limit(1);

      if (!slot || slot.holderMemberId !== authCtx.memberId) {
        return NextResponse.json(
          { error: 'أنت لا تحمل هذا المايك', code: 'NOT_MIC_HOLDER' },
          { status: 403 }
        );
      }

      const nextSpeaking = slot.isMutedByMod ? false : Boolean(body.isSpeaking);
      await scope.setRoomMic(roomId, slotIndex, { isSpeaking: nextSpeaking });
      const mics = await getEnrichedRoomMics(tenant.id, scope, roomId);
      return NextResponse.json({ ok: true, mics });
    }

    if (
      action === 'mute_all' ||
      action === 'mod_mute' ||
      action === 'mod_unmute' ||
      action === 'mod_pull'
    ) {
      if (!hasPermission(authCtx, 'MIC_CONTROL')) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية التحكم في المايكات', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }

      const ranksList = await scope.listRanks();
      const ranksMap = new Map(ranksList.map((r) => [r.id, r]));

      if (action === 'mute_all') {
        const currentMics = await scope.listRoomMics(roomId);
        for (const mic of currentMics) {
          if (!mic.holderMemberId) continue;
          const holder = await scope.getMemberById(mic.holderMemberId);
          if (holder && holder.id !== authCtx.memberId) {
            const pMap = holder.platformUserId
              ? await getPlatformRolesMap([holder.platformUserId])
              : new Map();
            const pRole = holder.platformUserId ? pMap.get(holder.platformUserId) ?? null : null;
            const effRole = pRole === 'super_admin' || pRole === 'support' ? pRole : null;
            const eff = resolveMemberEffectiveRank(holder, ranksMap, effRole);
            if (
              canActOnTarget(authCtx, {
                memberId: holder.id,
                rankWeight: eff.rankWeight,
                permissionsMask: eff.permissionsMask,
                platformRole: effRole,
              })
            ) {
              await scope.setRoomMic(roomId, mic.slotIndex, {
                isMutedByMod: true,
                isSpeaking: false,
              });
            }
          }
        }
        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'mic_mute_all',
          targetType: 'room',
          targetId: String(roomId),
          targetLabel: room.name,
        });
        const mics = await getEnrichedRoomMics(tenant.id, scope, roomId);
        return NextResponse.json({ ok: true, mics });
      }

      const [mic] = await db
        .select()
        .from(roomMics)
        .where(
          and(
            eq(roomMics.tenantId, tenant.id),
            eq(roomMics.roomId, roomId),
            eq(roomMics.slotIndex, slotIndex)
          )
        )
        .limit(1);

      if (!mic) {
        return NextResponse.json(
          { error: 'خانة المايك غير موجودة', code: 'MIC_NOT_FOUND' },
          { status: 404 }
        );
      }

      if ((action === 'mod_mute' || action === 'mod_unmute') && !mic.holderMemberId) {
        return NextResponse.json(
          { error: 'خانة المايك فارغة حالياً', code: 'MIC_SLOT_EMPTY' },
          { status: 400 }
        );
      }

      if (mic.holderMemberId) {
        const holder = await scope.getMemberById(mic.holderMemberId);
        if (holder) {
          const pMap = holder.platformUserId
            ? await getPlatformRolesMap([holder.platformUserId])
            : new Map();
          const pRole = holder.platformUserId ? pMap.get(holder.platformUserId) ?? null : null;
          const effRole = pRole === 'super_admin' || pRole === 'support' ? pRole : null;
          const eff = resolveMemberEffectiveRank(holder, ranksMap, effRole);
          if (
            !canActOnTarget(authCtx, {
              memberId: holder.id,
              rankWeight: eff.rankWeight,
              permissionsMask: eff.permissionsMask,
              platformRole: effRole,
            })
          ) {
            return NextResponse.json(
              { error: 'لا يمكنك التحكم بمايك هذه الرتبة', code: 'RANK_FORBIDDEN' },
              { status: 403 }
            );
          }
        }
      }

      if (action === 'mod_mute') {
        await scope.setRoomMic(roomId, slotIndex, { isMutedByMod: true, isSpeaking: false });
      } else if (action === 'mod_unmute') {
        await scope.setRoomMic(roomId, slotIndex, { isMutedByMod: false });
      } else if (action === 'mod_pull') {
        await scope.setRoomMic(roomId, slotIndex, {
          holderMemberId: null,
          isMutedByMod: false,
          isSpeaking: false,
        });
      }

      await scope.writeAuditLog({
        actorPlatformUserId: authCtx.platformUserId,
        actorMemberId: authCtx.memberId,
        actorLabel: authCtx.decoratedNick,
        action,
        targetType: 'room_mic',
        targetId: `${roomId}:${slotIndex}`,
        metadataJson: { holderMemberId: mic.holderMemberId },
      });

      const mics = await getEnrichedRoomMics(tenant.id, scope, roomId);
      return NextResponse.json({ ok: true, mics });
    }

    return NextResponse.json(
      { error: 'إجراء المايك غير معروف', code: 'UNKNOWN_MIC_ACTION' },
      { status: 400 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
