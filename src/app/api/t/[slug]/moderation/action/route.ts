import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { auditLogs, bans, messages, roomMics, tenantMembers } from '@/db/schema';
import { authErrorResponse, hashPassword, requireTenantAuth } from '@/lib/auth';
import { buildFutureDateFromDuration, parseBoundedDuration } from '@/lib/duration';
import {
  canActOnTarget,
  hasPermission,
  type PermissionActor,
  type PermissionKey,
} from '@/lib/permissions';
import {
  checkTenantRoomCapacity,
  getPlatformRolesMap,
  getRouteParams,
  mapMemberToDTO,
  releaseMemberMics,
  resolveDefaultRoomId,
  resolveMemberEffectiveRank,
  setSessionStealth,
} from '@/components/chat/server/chat-helpers';

async function loadTargetActor(
  tenantId: number,
  targetMember: typeof tenantMembers.$inferSelect,
  ranksMap: Map<number, typeof import('@/db/schema').tenantRanks.$inferSelect>
): Promise<PermissionActor> {
  const pMap = targetMember.platformUserId
    ? await getPlatformRolesMap([targetMember.platformUserId])
    : new Map();
  const pRole = targetMember.platformUserId
    ? pMap.get(targetMember.platformUserId) ?? null
    : null;
  const effectivePlatform =
    pRole === 'super_admin' || pRole === 'support' ? pRole : null;
  const eff = resolveMemberEffectiveRank(targetMember, ranksMap, effectivePlatform);
  return {
    memberId: targetMember.id,
    rankWeight: eff.rankWeight,
    permissionsMask: eff.permissionsMask,
    platformRole: effectivePlatform,
  };
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const targetMemberId =
      typeof body.targetMemberId === 'number' && body.targetMemberId > 0
        ? body.targetMemberId
        : null;
    const reason =
      typeof body.reason === 'string' ? body.reason.trim().slice(0, 255) : null;

    const requirePerm = (perm: PermissionKey) => {
      if (!hasPermission(authCtx, perm)) {
        return NextResponse.json(
          { error: 'لا تملك الصلاحية المطلوبة لتنفيذ هذا الإجراء', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      return null;
    };

    const ranksList = await scope.listRanks();
    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));

    const resolveTarget = async (requireHigherRank: boolean) => {
      if (!targetMemberId) {
        return {
          error: NextResponse.json(
            { error: 'يجب تحديد العضو المستهدف', code: 'MISSING_TARGET' },
            { status: 400 }
          ),
          target: null,
          targetActor: null,
        };
      }
      const target = await scope.getMemberById(targetMemberId);
      if (!target) {
        return {
          error: NextResponse.json(
            { error: 'العضو المستهدف غير موجود', code: 'TARGET_NOT_FOUND' },
            { status: 404 }
          ),
          target: null,
          targetActor: null,
        };
      }
      const targetActor = await loadTargetActor(tenant.id, target, ranksMap);
      if (requireHigherRank && !canActOnTarget(authCtx, targetActor)) {
        return {
          error: NextResponse.json(
            { error: 'لا يمكنك تنفيذ هذا الإجراء على هذه الرتبة', code: 'RANK_FORBIDDEN' },
            { status: 403 }
          ),
          target: null,
          targetActor: null,
        };
      }
      return { error: null, target, targetActor };
    };

    switch (action) {
      case 'kick_room': {
        const denied = requirePerm('KICK_ROOM');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const roomId =
          typeof body.roomId === 'number' && body.roomId > 0
            ? body.roomId
            : target.currentRoomId;
        if (!roomId) {
          return NextResponse.json(
            { error: 'العضو غير متواجد في غرفة حالياً', code: 'NO_ACTIVE_ROOM' },
            { status: 400 }
          );
        }

        const parsedKickMins = parseBoundedDuration(body.durationMinutes, {
          min: 1,
          max: 1440,
          allowNull: true,
          defaultValue: 5,
          labelAr: 'مدة الطرد بالدقائق',
        });
        if (!parsedKickMins.ok) {
          return NextResponse.json(
            { error: parsedKickMins.error, code: parsedKickMins.code },
            { status: 400 }
          );
        }
        const durationMinutes = parsedKickMins.value ?? 5;
        const expiresAt = buildFutureDateFromDuration(durationMinutes, 60_000)!;

        await scope.createBan({
          targetMemberId: target.id,
          targetUsername: target.username,
          targetNickname: target.nickname,
          banType: 'room_kick',
          roomId,
          reason: reason || 'طرد من الغرفة',
          issuedByMemberId: authCtx.memberId,
          issuedByPlatformUserId: authCtx.platformUserId,
          expiresAt,
        });

        await releaseMemberMics(tenant.id, target.id, roomId);
        const defaultRoomId = await resolveDefaultRoomId(scope);
        const fallbackRoomId =
          defaultRoomId && defaultRoomId !== roomId ? defaultRoomId : null;
        if (target.currentRoomId === roomId) {
          await scope.updateMember(target.id, { currentRoomId: fallbackRoomId });
        }

        await scope.createAlert({
          fromMemberId: authCtx.memberId,
          toMemberId: target.id,
          isOfficialWarning: true,
          message: `تم طردك من الغرفة (${reason || 'مخالفة القوانين'})`,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'kick_room',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
          metadataJson: { roomId, durationMinutes },
        });

        return NextResponse.json({ ok: true, action, targetMemberId: target.id, roomId });
      }

      case 'kick_global': {
        const denied = requirePerm('KICK_GLOBAL');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const revokedCount = await scope.revokeAllMemberSessions(target.id);
        await releaseMemberMics(tenant.id, target.id);
        await scope.updateMember(target.id, { currentRoomId: null, isStealth: false });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'kick_global',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
          metadataJson: { revokedCount },
        });

        return NextResponse.json({ ok: true, action, targetMemberId: target.id, revokedCount });
      }

      case 'ban_user': {
        const denied = requirePerm('BAN_USER');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const rawBanType = typeof body.banType === 'string' ? body.banType : 'combined';
        const banType =
          rawBanType === 'account' ||
          rawBanType === 'ip' ||
          rawBanType === 'device' ||
          rawBanType === 'combined'
            ? rawBanType
            : 'combined';

        const parsedBanMins = parseBoundedDuration(body.durationMinutes, {
          min: 1,
          max: 525600,
          allowNull: true,
          defaultValue: null,
          labelAr: 'مدة الحظر بالدقائق',
        });
        if (!parsedBanMins.ok) {
          return NextResponse.json(
            { error: parsedBanMins.error, code: parsedBanMins.code },
            { status: 400 }
          );
        }
        const durationMinutes = parsedBanMins.value;
        const expiresAt = buildFutureDateFromDuration(durationMinutes, 60_000);

        const includeIp = banType === 'ip' || banType === 'combined';
        const includeDevice = banType === 'device' || banType === 'combined';

        const createdBan = await scope.createBan({
          targetMemberId: target.id,
          targetUsername: target.username,
          targetNickname: target.nickname,
          banIpHash: includeIp ? target.lastIpHash : null,
          banFingerprint: includeDevice ? target.deviceFingerprint : null,
          banType,
          reason: reason || 'مخالفة قوانين الشات',
          issuedByMemberId: authCtx.memberId,
          issuedByPlatformUserId: authCtx.platformUserId,
          expiresAt,
        });

        await scope.revokeAllMemberSessions(target.id);
        await releaseMemberMics(tenant.id, target.id);
        await scope.updateMember(target.id, { currentRoomId: null, isStealth: false });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'ban_user',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
          metadataJson: { banId: createdBan.id, banType, durationMinutes },
        });

        return NextResponse.json({ ok: true, action, ban: createdBan });
      }

      case 'unban_user': {
        const denied = requirePerm('BAN_USER');
        if (denied) return denied;
        const banId = Number(body.banId || 0);
        if (!Number.isSafeInteger(banId) || banId <= 0) {
          return NextResponse.json(
            { error: 'معرف الحظر غير صالح', code: 'INVALID_BAN_ID' },
            { status: 400 }
          );
        }
        const lifted = await scope.revokeBan(banId, authCtx.memberId);
        if (!lifted) {
          return NextResponse.json(
            { error: 'سجل الحظر غير موجود', code: 'BAN_NOT_FOUND' },
            { status: 404 }
          );
        }
        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'unban_user',
          targetType: 'ban',
          targetId: String(banId),
          reason,
        });
        return NextResponse.json({ ok: true, action, banId });
      }

      case 'delete_messages': {
        const denied = requirePerm('DELETE_MESSAGES');
        if (denied) return denied;
        const messageId =
          typeof body.messageId === 'number' && body.messageId > 0
            ? body.messageId
            : null;
        const roomId =
          typeof body.roomId === 'number' && body.roomId > 0 ? body.roomId : undefined;

        if (messageId) {
          const [msg] = await db
            .select()
            .from(messages)
            .where(
              and(
                eq(messages.tenantId, tenant.id),
                eq(messages.id, messageId),
                eq(messages.isDeleted, false)
              )
            )
            .limit(1);

          if (!msg) {
            return NextResponse.json(
              { error: 'الرسالة غير موجودة', code: 'MESSAGE_NOT_FOUND' },
              { status: 404 }
            );
          }

          if (msg.senderMemberId !== authCtx.memberId) {
            const senderMember = await scope.getMemberById(msg.senderMemberId);
            if (senderMember) {
              const senderActor = await loadTargetActor(tenant.id, senderMember, ranksMap);
              if (!canActOnTarget(authCtx, senderActor)) {
                return NextResponse.json(
                  { error: 'لا يمكنك حذف رسائل رتبة أعلى أو مساوية لك', code: 'RANK_FORBIDDEN' },
                  { status: 403 }
                );
              }
            }
          }

          const ok = await scope.softDeleteMessage(messageId, authCtx.memberId);
          await scope.writeAuditLog({
            actorPlatformUserId: authCtx.platformUserId,
            actorMemberId: authCtx.memberId,
            actorLabel: authCtx.decoratedNick,
            action: 'delete_messages',
            targetType: 'message',
            targetId: String(messageId),
            targetLabel: msg.senderNickSnapshot,
            reason,
          });
          return NextResponse.json({ ok, action, deletedCount: ok ? 1 : 0 });
        }

        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;
        const deletedCount = await scope.deleteMemberMessages(
          target.id,
          authCtx.memberId,
          roomId
        );
        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'delete_messages',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
          metadataJson: { deletedCount, roomId: roomId ?? null },
        });
        return NextResponse.json({ ok: true, action, deletedCount });
      }

      case 'mute_user': {
        const denied = requirePerm('MUTE_USER');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const parsedMuteMins = parseBoundedDuration(body.durationMinutes, {
          min: 1,
          max: 525600,
          allowZero: true,
          defaultValue: 15,
          labelAr: 'مدة الكتم بالدقائق',
        });
        if (!parsedMuteMins.ok) {
          return NextResponse.json(
            { error: parsedMuteMins.error, code: parsedMuteMins.code },
            { status: 400 }
          );
        }
        const durationMinutes = parsedMuteMins.value ?? 0;
        const isMutedUntil = buildFutureDateFromDuration(durationMinutes, 60_000);

        await scope.updateMember(target.id, { isMutedUntil });
        await scope.createAlert({
          fromMemberId: authCtx.memberId,
          toMemberId: target.id,
          isOfficialWarning: true,
          message: isMutedUntil
            ? `تم كتمك كتابياً لمدة ${durationMinutes} دقيقة`
            : 'تم فك الكتم الكتابي عنك',
        });
        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'mute_user',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
          metadataJson: { durationMinutes: isMutedUntil ? durationMinutes : 0 },
        });

        return NextResponse.json({
          ok: true,
          action,
          isMutedUntil: isMutedUntil ? isMutedUntil.toISOString() : null,
        });
      }

      case 'mic_control': {
        const denied = requirePerm('MIC_CONTROL');
        if (denied) return denied;
        const roomId = Number(body.roomId || 0);
        const slotIndex = Number(body.slotIndex ?? -1);
        const op = typeof body.operation === 'string' ? body.operation : 'pull';

        if (roomId <= 0 || slotIndex < 0 || slotIndex > 4) {
          return NextResponse.json(
            { error: 'بيانات خانة المايك غير صالحة', code: 'INVALID_MIC_SLOT' },
            { status: 400 }
          );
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

        if ((op === 'mute' || op === 'unmute' || op === 'allow') && !mic.holderMemberId) {
          return NextResponse.json(
            { error: 'خانة المايك فارغة حالياً', code: 'MIC_SLOT_EMPTY' },
            { status: 400 }
          );
        }

        if (mic.holderMemberId) {
          const holder = await scope.getMemberById(mic.holderMemberId);
          if (holder) {
            const holderActor = await loadTargetActor(tenant.id, holder, ranksMap);
            if (!canActOnTarget(authCtx, holderActor)) {
              return NextResponse.json(
                { error: 'لا يمكنك التحكم بمايك هذه الرتبة', code: 'RANK_FORBIDDEN' },
                { status: 403 }
              );
            }
          }
        }

        if (op === 'mute') {
          await scope.setRoomMic(roomId, slotIndex, { isMutedByMod: true, isSpeaking: false });
        } else if (op === 'unmute' || op === 'allow') {
          await scope.setRoomMic(roomId, slotIndex, { isMutedByMod: false });
        } else {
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
          action: 'mic_control',
          targetType: 'room_mic',
          targetId: `${roomId}:${slotIndex}`,
          reason,
          metadataJson: { operation: op, holderMemberId: mic.holderMemberId },
        });

        return NextResponse.json({ ok: true, action, roomId, slotIndex, operation: op });
      }

      case 'delete_avatar': {
        const denied = requirePerm('DELETE_AVATAR');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        await scope.updateMember(target.id, {
          avatarMediaId: null,
          ...(body.includeCover ? { coverMediaId: null } : {}),
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'delete_avatar',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
        });

        return NextResponse.json({ ok: true, action, targetMemberId: target.id });
      }

      case 'reveal_nicks': {
        const denied = requirePerm('REVEAL_NICKS');
        if (denied) return denied;
        const { error, target } = await resolveTarget(false);
        if (error || !target) return error!;

        const aliases = await scope.revealAliases({
          memberId: target.id,
          ipHash: target.lastIpHash,
          deviceFingerprint: target.deviceFingerprint,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'reveal_nicks',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          metadataJson: { aliasCount: aliases.length },
        });

        return NextResponse.json({ ok: true, action, aliases });
      }

      case 'change_nick': {
        const denied = requirePerm('CHANGE_NICK');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const newNick =
          typeof body.newNickname === 'string' ? body.newNickname.trim() : '';
        if (newNick.length < 2 || newNick.length > 40) {
          return NextResponse.json(
            { error: 'الاسم الجديد يجب أن يكون بين حرفين و40 حرفاً', code: 'INVALID_NICKNAME' },
            { status: 400 }
          );
        }
        const newDecorated =
          typeof body.newDecoratedNick === 'string' && body.newDecoratedNick.trim()
            ? body.newDecoratedNick.trim().slice(0, 120)
            : newNick;

        const prev = Array.isArray(target.previousNicksJson)
          ? [...target.previousNicksJson]
          : [];
        if (!prev.includes(target.nickname)) prev.push(target.nickname);
        if (!prev.includes(newNick)) prev.push(newNick);

        const nickPatch: Record<string, unknown> = {
          nickname: newNick,
          decoratedNick: newDecorated,
          previousNicksJson: prev.slice(-20),
        };
        if (body.nameBannerMediaId !== undefined) {
          if (body.nameBannerMediaId === null || body.nameBannerMediaId === '') {
            nickPatch.nameBannerMediaId = null;
          } else if (typeof body.nameBannerMediaId === 'string') {
            const mediaRow = await scope.getMediaById(body.nameBannerMediaId.trim());
            if (!mediaRow) {
              return NextResponse.json(
                { error: 'صورة البنر غير موجودة في هذا الشات', code: 'MEDIA_NOT_FOUND' },
                { status: 404 }
              );
            }
            nickPatch.nameBannerMediaId = mediaRow.id;
          }
        }

        await scope.updateMember(target.id, nickPatch);

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'change_nick',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: `${target.nickname} -> ${newNick}`,
          reason,
        });

        return NextResponse.json({
          ok: true,
          action,
          nickname: newNick,
          decoratedNick: newDecorated,
        });
      }

      case 'inspect_history': {
        const denied = requirePerm('INSPECT_HISTORY');
        if (denied) return denied;
        const { error, target } = await resolveTarget(false);
        if (error || !target) return error!;

        const [targetBans, targetWatchLogs, targetAuditLogs] = await Promise.all([
          db
            .select()
            .from(bans)
            .where(and(eq(bans.tenantId, tenant.id), eq(bans.targetMemberId, target.id)))
            .orderBy(desc(bans.id))
            .limit(20),
          scope.listWatchLogs(target.id, 20),
          db
            .select()
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.tenantId, tenant.id),
                eq(auditLogs.targetType, 'member'),
                eq(auditLogs.targetId, String(target.id))
              )
            )
            .orderBy(desc(auditLogs.id))
            .limit(20),
        ]);

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'inspect_history',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
        });

        const pMap = target.platformUserId
          ? await getPlatformRolesMap([target.platformUserId])
          : new Map();
        const pRole = target.platformUserId
          ? pMap.get(target.platformUserId) ?? null
          : null;

        return NextResponse.json({
          ok: true,
          action,
          member: mapMemberToDTO(
            target,
            ranksMap,
            pRole === 'super_admin' || pRole === 'support' ? pRole : null
          ),
          previousNicks: target.previousNicksJson ?? [],
          bans: targetBans,
          watchLogs: targetWatchLogs,
          auditLogs: targetAuditLogs,
        });
      }

      case 'watch_user': {
        const denied = requirePerm('WATCH_USER');
        if (denied) return denied;
        const { error, target } = await resolveTarget(false);
        if (error || !target) return error!;

        const nextWatched =
          typeof body.enabled === 'boolean' ? body.enabled : !target.isWatched;
        await scope.updateMember(target.id, { isWatched: nextWatched });

        await scope.writeWatchLog({
          targetMemberId: target.id,
          watcherMemberId: authCtx.memberId,
          eventType: nextWatched ? 'watch_enabled' : 'watch_disabled',
          summary: nextWatched
            ? `بدأ ${authCtx.decoratedNick} مراقبة العضو ${target.nickname}`
            : `أوقف ${authCtx.decoratedNick} مراقبة العضو ${target.nickname}`,
          roomId: target.currentRoomId,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'watch_user',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          metadataJson: { isWatched: nextWatched },
        });

        return NextResponse.json({ ok: true, action, isWatched: nextWatched });
      }

      case 'change_rank': {
        const denied = requirePerm('CHANGE_RANK');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const rankId = Number(body.rankId || 0);
        const newRank = await scope.getRankById(rankId);
        if (!newRank) {
          return NextResponse.json(
            { error: 'الرتبة المطلوبة غير موجودة', code: 'RANK_NOT_FOUND' },
            { status: 404 }
          );
        }

        if (
          authCtx.platformRole !== 'super_admin' &&
          newRank.weight >= authCtx.rankWeight
        ) {
          return NextResponse.json(
            { error: 'لا يمكنك منح رتبة أعلى من رتبتك أو مساوية لها', code: 'RANK_FORBIDDEN' },
            { status: 403 }
          );
        }

        const parsedDays = parseBoundedDuration(body.durationDays, {
          min: 1,
          max: 3650,
          allowNull: true,
          defaultValue: null,
          labelAr: 'مدة الرتبة بالأيام',
        });
        if (!parsedDays.ok) {
          return NextResponse.json(
            { error: parsedDays.error, code: parsedDays.code },
            { status: 400 }
          );
        }
        const durationDays = parsedDays.value;
        const rankExpiresAt = buildFutureDateFromDuration(durationDays, 86_400_000);

        await scope.updateMember(target.id, {
          rankId: newRank.id,
          rankExpiresAt,
          nickColor: newRank.color,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'change_rank',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
          metadataJson: { rankId: newRank.id, rankKey: newRank.keyName, durationDays },
        });

        return NextResponse.json({
          ok: true,
          action,
          rankId: newRank.id,
          rankNameAr: newRank.nameAr,
          rankExpiresAt: rankExpiresAt ? rankExpiresAt.toISOString() : null,
        });
      }

      case 'adjust_points': {
        const denied = requirePerm('ADJUST_POINTS');
        if (denied) return denied;

        const isSelfOwner =
          targetMemberId === authCtx.memberId &&
          (authCtx.rankWeight >= 100 || authCtx.platformRole === 'super_admin');

        const { error, target } = await resolveTarget(!isSelfOwner);
        if (error || !target) return error!;

        const likesDelta = Number(body.likesDelta ?? 0) || 0;
        const pointsDelta = Number(body.pointsDelta ?? 0) || 0;
        const hasSetLikes =
          body.setLikes !== undefined &&
          body.setLikes !== null &&
          body.setLikes !== '' &&
          Number.isFinite(Number(body.setLikes));
        const hasSetPoints =
          body.setPoints !== undefined &&
          body.setPoints !== null &&
          body.setPoints !== '' &&
          Number.isFinite(Number(body.setPoints));

        const nextLikes = hasSetLikes
          ? Math.max(0, Math.min(10_000_000, Math.trunc(Number(body.setLikes))))
          : Math.max(0, target.likesCount + Math.trunc(likesDelta));
        const nextPoints = hasSetPoints
          ? Math.max(0, Math.min(10_000_000, Math.trunc(Number(body.setPoints))))
          : Math.max(0, target.points + Math.trunc(pointsDelta));

        await scope.updateMember(target.id, {
          likesCount: nextLikes,
          points: nextPoints,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'adjust_points',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
          metadataJson: {
            likesDelta,
            pointsDelta,
            setLikes: hasSetLikes ? nextLikes : null,
            setPoints: hasSetPoints ? nextPoints : null,
            nextLikes,
            nextPoints,
          },
        });

        return NextResponse.json({ ok: true, action, likesCount: nextLikes, points: nextPoints });
      }

      case 'force_pm': {
        const denied = requirePerm('FORCE_PM');
        if (denied) return denied;
        const { error, target } = await resolveTarget(false);
        if (error || !target) return error!;

        const content = typeof body.content === 'string' ? body.content.trim() : '';
        if (!content || content.length > 4000) {
          return NextResponse.json(
            { error: 'نص الرسالة الخاصة غير صالح', code: 'INVALID_CONTENT' },
            { status: 400 }
          );
        }

        const pm = await scope.insertPrivateMessage({
          fromMemberId: authCtx.memberId,
          toMemberId: target.id,
          kind: 'text',
          content,
          isForcedOverride: true,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'force_pm',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason,
        });

        return NextResponse.json({ ok: true, action, privateMessage: pm });
      }

      case 'send_announcement': {
        const denied = requirePerm('SEND_ANNOUNCEMENT');
        if (denied) return denied;
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!message || message.length > 1000) {
          return NextResponse.json(
            { error: 'نص الإعلان غير صالح', code: 'INVALID_ANNOUNCEMENT' },
            { status: 400 }
          );
        }
        const supersOnly = Boolean(body.supersOnly);
        const parsedAnnMins = parseBoundedDuration(body.durationMinutes, {
          min: 1,
          max: 525600,
          defaultValue: 60,
          labelAr: 'مدة الإعلان بالدقائق',
        });
        if (!parsedAnnMins.ok) {
          return NextResponse.json(
            { error: parsedAnnMins.error, code: parsedAnnMins.code },
            { status: 400 }
          );
        }
        const durationMinutes = parsedAnnMins.value ?? 60;
        const expiresAt = buildFutureDateFromDuration(durationMinutes, 60_000)!;

        const announcementId = await scope.createAnnouncement({
          senderMemberId: authCtx.memberId,
          senderLabel: authCtx.decoratedNick,
          message,
          supersOnly,
          expiresAt,
        });

        if (!supersOnly) {
          const roomId =
            typeof body.roomId === 'number' && body.roomId > 0
              ? body.roomId
              : await resolveDefaultRoomId(scope);
          if (roomId) {
            await scope.insertMessage({
              roomId,
              senderMemberId: authCtx.memberId,
              senderNickSnapshot: authCtx.decoratedNick,
              kind: 'announcement',
              content: message,
            });
          }
        }

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'send_announcement',
          targetType: 'announcement',
          targetId: String(announcementId),
          metadataJson: { supersOnly },
        });

        return NextResponse.json({ ok: true, action, announcementId });
      }

      case 'send_gift': {
        const denied = requirePerm('SEND_GIFT');
        if (denied) return denied;
        const { error, target } = await resolveTarget(false);
        if (error || !target) return error!;

        const giftId = Number(body.giftId || 0);
        if (!Number.isSafeInteger(giftId) || giftId <= 0) {
          return NextResponse.json(
            { error: 'يرجى اختيار الهدية', code: 'INVALID_GIFT' },
            { status: 400 }
          );
        }

        const roomId =
          typeof body.roomId === 'number' && body.roomId > 0
            ? body.roomId
            : target.currentRoomId ?? (await resolveDefaultRoomId(scope));
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 255) : null;

        const tx = await scope.sendGiftTransaction({
          giftId,
          senderMemberId: authCtx.memberId,
          receiverMemberId: target.id,
          roomId,
          note,
        });

        if (roomId) {
          await scope.insertMessage({
            roomId,
            senderMemberId: authCtx.memberId,
            senderNickSnapshot: authCtx.decoratedNick,
            kind: 'gift',
            content: `${tx.gift.iconEmoji} أهدى ${authCtx.decoratedNick} هدية (${tx.gift.name}) إلى ${target.decoratedNick ?? target.nickname}${note ? ` — "${note}"` : ''}`,
          });
        }

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'send_gift',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          metadataJson: { giftId: tx.gift.id, giftName: tx.gift.name, points: tx.gift.pointsValue },
        });

        return NextResponse.json({ ok: true, action, transactionId: tx.transactionId, gift: tx.gift });
      }

      case 'award_name_gift': {
        const denied = requirePerm('SEND_GIFT');
        if (denied) return denied;
        const { error, target } = await resolveTarget(false);
        if (error || !target) return error!;

        const rawNameGiftId = body.nameGiftId;
        const silent = Boolean(body.silent);

        if (rawNameGiftId === null || rawNameGiftId === '' || rawNameGiftId === 0) {
          await scope.updateMember(target.id, { activeNameGiftId: null });
          await scope.writeAuditLog({
            actorPlatformUserId: authCtx.platformUserId,
            actorMemberId: authCtx.memberId,
            actorLabel: authCtx.decoratedNick,
            action: 'clear_name_gift',
            targetType: 'member',
            targetId: String(target.id),
            targetLabel: target.nickname,
          });
          return NextResponse.json({ ok: true, action, activeNameGiftId: null });
        }

        const nameGiftId = Number(rawNameGiftId);
        if (!Number.isSafeInteger(nameGiftId) || nameGiftId <= 0) {
          return NextResponse.json(
            { error: 'يرجى اختيار هدية اسم صالحة', code: 'INVALID_NAME_GIFT' },
            { status: 400 }
          );
        }

        const nameGift = await scope.getNameGiftById(nameGiftId);
        if (!nameGift || !nameGift.isActive) {
          return NextResponse.json(
            { error: 'هدية الاسم غير موجودة أو غير مفعّلة', code: 'NAME_GIFT_NOT_FOUND' },
            { status: 404 }
          );
        }

        await scope.updateMember(target.id, { activeNameGiftId: nameGift.id });

        const roomId =
          typeof body.roomId === 'number' && body.roomId > 0
            ? body.roomId
            : target.currentRoomId ?? (await resolveDefaultRoomId(scope));

        if (!silent && roomId) {
          const giftSrc = nameGift.mediaId
            ? `/api/t/${encodeURIComponent(tenant.slug)}/media/${nameGift.mediaId}`
            : nameGift.imageUrl || '';
          await scope.insertMessage({
            roomId,
            senderMemberId: authCtx.memberId,
            senderNickSnapshot: authCtx.decoratedNick,
            kind: 'gift',
            content: `🎁 منح ${authCtx.decoratedNick} هدية اسم مميزة (${nameGift.name}) إلى ${target.decoratedNick ?? target.nickname}`,
            metadataJson: {
              nameGiftAward: true,
              nameGiftId: nameGift.id,
              nameGiftName: nameGift.name,
              nameGiftSrc: giftSrc,
              targetMemberId: target.id,
            },
          });
        }

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'award_name_gift',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          metadataJson: { nameGiftId: nameGift.id, nameGiftName: nameGift.name, silent },
        });

        return NextResponse.json({
          ok: true,
          action,
          activeNameGiftId: nameGift.id,
          nameGiftName: nameGift.name,
        });
      }

      case 'official_warn': {
        const denied = requirePerm('OFFICIAL_WARN');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!message || message.length > 255) {
          return NextResponse.json(
            { error: 'نص التحذير الرسمي يجب أن يكون بين حرف و255 حرفاً', code: 'INVALID_WARNING' },
            { status: 400 }
          );
        }

        const alertId = await scope.createAlert({
          fromMemberId: authCtx.memberId,
          toMemberId: target.id,
          isOfficialWarning: true,
          message,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'official_warn',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          reason: message,
        });

        return NextResponse.json({ ok: true, action, alertId });
      }

      case 'stealth_mode': {
        const denied = requirePerm('STEALTH_MODE');
        if (denied) return denied;
        const nextStealth =
          typeof body.enabled === 'boolean' ? body.enabled : !authCtx.isStealth;

        await setSessionStealth(
          tenant.id,
          authCtx.memberId,
          authCtx.sessionId,
          nextStealth
        );

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'stealth_mode',
          targetType: 'member',
          targetId: String(authCtx.memberId),
          targetLabel: authCtx.nickname,
          metadataJson: { isStealth: nextStealth },
        });

        return NextResponse.json({ ok: true, action, isStealth: nextStealth });
      }

      case 'create_temp_room': {
        const denied = requirePerm('CREATE_TEMP_ROOM');
        if (denied) return denied;

        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (name.length < 2 || name.length > 80) {
          return NextResponse.json(
            { error: 'اسم الغرفة يجب أن يكون بين حرفين و80 حرفاً', code: 'INVALID_ROOM_NAME' },
            { status: 400 }
          );
        }

        await scope.cleanupEmptyTempRooms();
        const roomCount = await checkTenantRoomCapacity(tenant.id);
        if (roomCount >= tenant.maxRooms) {
          return NextResponse.json(
            { error: 'تم الوصول للحد الأقصى للغرف', code: 'MAX_ROOMS_REACHED' },
            { status: 403 }
          );
        }

        const rawPwd = typeof body.password === 'string' ? body.password.trim() : '';
        const passwordHash = rawPwd ? await hashPassword(rawPwd) : null;
        const room = await scope.createRoom({
          name,
          passwordHash,
          isPasswordProtected: Boolean(passwordHash),
          voiceEnabled: body.voiceEnabled !== false,
          isTemporary: true,
          isDefault: false,
          createdByMemberId: authCtx.memberId,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'create_temp_room',
          targetType: 'room',
          targetId: String(room?.id ?? ''),
          targetLabel: name,
        });

        return NextResponse.json({ ok: true, action, room });
      }

      case 'move_user': {
        const denied = requirePerm('MOVE_USER');
        if (denied) return denied;
        const { error, target } = await resolveTarget(true);
        if (error || !target) return error!;

        const targetRoomId = Number(body.targetRoomId || 0);
        const targetRoom = await scope.getRoomById(targetRoomId);
        if (!targetRoom) {
          return NextResponse.json(
            { error: 'الغرفة المستهدفة غير موجودة', code: 'ROOM_NOT_FOUND' },
            { status: 404 }
          );
        }

        if (target.currentRoomId && target.currentRoomId !== targetRoom.id) {
          await releaseMemberMics(tenant.id, target.id, target.currentRoomId);
        }
        await scope.updateMember(target.id, { currentRoomId: targetRoom.id });
        await scope.updateRoom(targetRoom.id, { lastActivityAt: new Date() });

        await scope.createAlert({
          fromMemberId: authCtx.memberId,
          toMemberId: target.id,
          isOfficialWarning: false,
          message: `تم نقلك إلى غرفة: ${targetRoom.name}`,
        });

        await scope.writeAuditLog({
          actorPlatformUserId: authCtx.platformUserId,
          actorMemberId: authCtx.memberId,
          actorLabel: authCtx.decoratedNick,
          action: 'move_user',
          targetType: 'member',
          targetId: String(target.id),
          targetLabel: target.nickname,
          metadataJson: { targetRoomId: targetRoom.id, targetRoomName: targetRoom.name },
        });

        return NextResponse.json({ ok: true, action, targetRoomId: targetRoom.id });
      }

      case 'freeze_room': {
        const denied = requirePerm('FREEZE_ROOM');
        if (denied) return denied;
        const roomId = Number(body.roomId || 0) || (await resolveDefaultRoomId(scope));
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

        return NextResponse.json({ ok: true, action, roomId, isFrozen: nextFrozen });
      }

      default:
        return NextResponse.json(
          { error: 'إجراء غير معروف', code: 'UNKNOWN_ACTION' },
          { status: 400 }
        );
    }
  } catch (err) {
    return authErrorResponse(err);
  }
}
