import { and, eq, inArray } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { tenantMembers } from '@/db/schema';
import { APP_BUILD_VERSION } from '@/lib/app-version';
import { authErrorResponse, clearTenantCookie, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import {
  buildSanitizedRoomsWithCounts,
  checkRoomKickBan,
  cleanupStaleWebrtcAndMics,
  deleteTempRoomIfEmpty,
  emitRoomPresenceMessage,
  getActiveBannersForTenant,
  getEnrichedOnlineMembers,
  getEnrichedRoomMics,
  getLatestActiveEvent,
  getRouteParams,
  listSignalsAfter,
  mapMessageToDTO,
  releaseMemberMics,
  resolveDefaultRoomId,
  serializeNameGiftRow,
  serializeSelfContext,
  serializeSmileyRow,
  serializeWatchSessionRow,
} from '@/components/chat/server/chat-helpers';

const SYNC_CLEANUP_TTL_MS = 12_000;
const CHAT_DISCONNECT_STALE_MS = 25_000;
const lastTenantCleanupAt = new Map<number, number>();

function shouldRunPeriodicCleanup(tenantId: number, nowMs = Date.now()): boolean {
  const prev = lastTenantCleanupAt.get(tenantId);
  if (prev !== undefined && nowMs - prev < SYNC_CLEANUP_TTL_MS) {
    return false;
  }
  if (lastTenantCleanupAt.size > 5000) {
    lastTenantCleanupAt.clear();
  }
  lastTenantCleanupAt.set(tenantId, nowMs);
  return true;
}

function parseCursor(raw: string | null): number {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    // Auto-logout if the caller's session went offline/disconnected for > 25s
    if (Date.now() - authCtx.sessionLastActiveAt.getTime() > CHAT_DISCONNECT_STALE_MS) {
      const staleMember = await scope.getMemberById(authCtx.memberId);
      const prevRoomId = staleMember?.currentRoomId ?? null;
      await scope.revokeSession(authCtx.sessionId);
      await scope.markAllPrivateMessagesRead(authCtx.memberId);
      const remaining = await scope.hasActiveMemberSessions(authCtx.memberId);
      if (!remaining.anyActive) {
        if (prevRoomId && staleMember && !staleMember.isStealth) {
          await emitRoomPresenceMessage(scope, {
            roomId: prevRoomId,
            member: staleMember,
            kind: 'leave_chat',
          });
        }
        await releaseMemberMics(tenant.id, authCtx.memberId);
        await scope.updateMember(authCtx.memberId, {
          currentRoomId: null,
          isStealth: false,
          lastSeenAt: new Date(Date.now() - 120_000),
        });
        if (prevRoomId) {
          await deleteTempRoomIfEmpty(scope, prevRoomId);
        }
      }
      const res = NextResponse.json(
        { error: 'تم تسجيل خروجك لانقطاع الاتصال بالشات', code: 'SESSION_REVOKED' },
        { status: 401 }
      );
      res.cookies.set(clearTenantCookie(tenant.slug));
      return res;
    }

    const url = new URL(req.url);
    const queryRoomId = parseCursor(url.searchParams.get('roomId'));
    const afterMessageId = parseCursor(url.searchParams.get('afterMessageId'));
    const afterPmId = parseCursor(url.searchParams.get('afterPmId'));
    const afterSignalId = parseCursor(url.searchParams.get('afterSignalId'));
    const afterAlertId = parseCursor(url.searchParams.get('afterAlertId'));
    const afterWallPostId = parseCursor(url.searchParams.get('afterWallPostId'));

    // Update caller presence first so cleanupEmptyTempRooms never sees stale lastSeenAt
    await scope.touchPresence(authCtx.memberId, authCtx.sessionId);

    const runCleanup = shouldRunPeriodicCleanup(tenant.id);
    if (runCleanup) {
      const staleOccupants = await scope.listStaleRoomOccupants(CHAT_DISCONNECT_STALE_MS);
      for (const stale of staleOccupants) {
        if (stale.id === authCtx.memberId) continue;
        const staleRoomId = stale.currentRoomId;
        await scope.updateMember(stale.id, { currentRoomId: null });
        await releaseMemberMics(tenant.id, stale.id);
        if (staleRoomId && !stale.isStealth) {
          await emitRoomPresenceMessage(scope, {
            roomId: staleRoomId,
            member: stale,
            kind: 'leave_chat',
          });
        }
      }
    }
    const [, , , member, defaultRoomId] = await Promise.all([
      runCleanup ? scope.cleanupEmptyTempRooms() : Promise.resolve(0),
      runCleanup ? cleanupStaleWebrtcAndMics(tenant.id) : Promise.resolve(),
      runCleanup
        ? scope.dispatchDueScheduledAnnouncements(tenant.logoMediaId ?? null)
        : Promise.resolve(0),
      scope.getMemberById(authCtx.memberId),
      resolveDefaultRoomId(scope),
    ]);

    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    let effectiveRoomId: number | null = member.isRoomless
      ? null
      : (member.currentRoomId ?? defaultRoomId);

    if (effectiveRoomId !== null) {
      const roomExists = await scope.getRoomById(effectiveRoomId);
      if (!roomExists) {
        effectiveRoomId = defaultRoomId;
      }

      if (effectiveRoomId !== null && authCtx.platformRole !== 'super_admin') {
        const roomKick = await checkRoomKickBan(tenant.id, authCtx.memberId, effectiveRoomId);
        if (roomKick) {
          const fallbackRoomId =
            defaultRoomId !== null && defaultRoomId !== effectiveRoomId
              ? defaultRoomId
              : null;
          if (fallbackRoomId !== null) {
            const fallbackKick = await checkRoomKickBan(
              tenant.id,
              authCtx.memberId,
              fallbackRoomId
            );
            effectiveRoomId = fallbackKick ? null : fallbackRoomId;
          } else {
            effectiveRoomId = null;
          }
        }
      }

      if (member.currentRoomId !== effectiveRoomId) {
        await scope.updateMember(member.id, { currentRoomId: effectiveRoomId });
        member.currentRoomId = effectiveRoomId;
      }
    }

    // If the client was polling for a different room (e.g. before move_user, kick_room,
    // or temp-room deletion), reset the message cursor so the new room's messages load cleanly.
    const effectiveAfterMessageId =
      queryRoomId > 0 && queryRoomId !== effectiveRoomId ? 0 : afterMessageId;

    const canSeeStealth =
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 100 ||
      hasPermission(authCtx, 'REVEAL_NICKS');

    const includeStaffAnnouncements =
      authCtx.rankWeight >= 50 ||
      authCtx.platformRole === 'super_admin' ||
      authCtx.platformRole === 'support';

    const canWatchLogs =
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 80 ||
      hasPermission(authCtx, 'WATCH_USER');

    const canManageEvents =
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 50 ||
      hasPermission(authCtx, 'MANAGE_EVENTS');

    const nameGiftsRows = await scope.listNameGifts(true);
    const nameGiftsDtos = nameGiftsRows.map((g) => serializeNameGiftRow(g, tenant.slug));
    const nameGiftsMap = new Map(nameGiftsDtos.map((g) => [g.id, g]));

    const [
      ranksList,
      onlineMembers,
      ignoredIds,
      allRooms,
      rawMessages,
      rawPms,
      signals,
      rawAlerts,
      announcementRow,
      bannersList,
      watchLogsList,
      activeEvent,
      activeRoomRow,
      activeRoomMics,
      wallUnreadStats,
      smileysRows,
      watchSessionsRows,
      hasGradientPurchase,
    ] = await Promise.all([
      scope.listRanks(),
      getEnrichedOnlineMembers(scope, {
        includeStealth: canSeeStealth,
        selfMemberId: authCtx.memberId,
        limit: 500,
        slug: tenant.slug,
        nameGiftsMap,
      }),
      scope.listIgnoredIds(authCtx.memberId),
      scope.listRooms(),
      effectiveRoomId
        ? scope.listMessagesAfter(effectiveRoomId, effectiveAfterMessageId, 50, {
            minCreatedAt: authCtx.sessionCreatedAt,
            viewerMemberId: authCtx.memberId,
          })
        : Promise.resolve([]),
      scope.listPrivateMessagesAfter(authCtx.memberId, afterPmId, 60, {
        minCreatedAt: authCtx.sessionCreatedAt,
      }),
      listSignalsAfter(tenant.id, authCtx.memberId, afterSignalId, 150),
      scope.listAlertsAfter(authCtx.memberId, afterAlertId, 30, { onlyUnread: true }),
      scope.getLatestAnnouncement(includeStaffAnnouncements),
      getActiveBannersForTenant(scope),
      canWatchLogs ? scope.listWatchLogs(undefined, 30) : Promise.resolve([]),
      getLatestActiveEvent(tenant.id, effectiveRoomId, canManageEvents),
      effectiveRoomId ? scope.getRoomById(effectiveRoomId) : Promise.resolve(null),
      effectiveRoomId
        ? getEnrichedRoomMics(tenant.id, scope, effectiveRoomId)
        : Promise.resolve([]),
      scope.getWallUnreadStats(afterWallPostId, authCtx.memberId),
      scope.listSmileys(true),
      scope.listActiveWatchSessionsForViewer(effectiveRoomId, authCtx.memberId),
      scope.hasActivePurchaseEffect(member.id, 'animated_gradient'),
    ]);

    const roomsList = buildSanitizedRoomsWithCounts(allRooms, onlineMembers);

    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
    const ignoredSet = new Set(ignoredIds);

    // Enrich PM peers & alert senders even if they are currently offline
    const memberMiniMap = new Map<
      number,
      { nickname: string; avatarMediaId: string | null }
    >();
    for (const m of onlineMembers) {
      memberMiniMap.set(m.id, {
        nickname: m.decoratedNick || m.nickname,
        avatarMediaId: m.avatarMediaId,
      });
    }
    const missingMemberIds = new Set<number>();
    for (const pm of rawPms) {
      const otherId = pm.fromMemberId === authCtx.memberId ? pm.toMemberId : pm.fromMemberId;
      if (!memberMiniMap.has(otherId)) missingMemberIds.add(otherId);
    }
    for (const a of rawAlerts) {
      if (a.fromMemberId && !memberMiniMap.has(a.fromMemberId)) {
        missingMemberIds.add(a.fromMemberId);
      }
    }
    if (missingMemberIds.size > 0) {
      const extraRows = await db
        .select({
          id: tenantMembers.id,
          nickname: tenantMembers.nickname,
          decoratedNick: tenantMembers.decoratedNick,
          avatarMediaId: tenantMembers.avatarMediaId,
        })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tenant.id),
            inArray(tenantMembers.id, Array.from(missingMemberIds))
          )
        );
      for (const r of extraRows) {
        memberMiniMap.set(r.id, {
          nickname: r.decoratedNick || r.nickname,
          avatarMediaId: r.avatarMediaId,
        });
      }
    }

    const sanitizedActiveRoom = activeRoomRow
      ? {
          id: activeRoomRow.id,
          name: activeRoomRow.name,
          description: activeRoomRow.description,
          welcomeMessage: activeRoomRow.welcomeMessage,
          isPasswordProtected: activeRoomRow.isPasswordProtected,
          minLikes: activeRoomRow.minLikes,
          maxUsers: activeRoomRow.maxUsers,
          voiceEnabled: activeRoomRow.voiceEnabled,
          maxMics: Math.max(0, Math.min(10, Number(activeRoomRow.maxMics ?? 5))),
          micMinLikes: activeRoomRow.micMinLikes,
          isTemporary: activeRoomRow.isTemporary,
          isFrozen: activeRoomRow.isFrozen,
          isDefault: activeRoomRow.isDefault,
          iconMediaId: activeRoomRow.iconMediaId,
          color: activeRoomRow.color,
          createdByMemberId: activeRoomRow.createdByMemberId,
          onlineCount:
            roomsList.find((r) => r.id === activeRoomRow.id)?.onlineCount ?? 0,
          lastActivityAt: activeRoomRow.lastActivityAt.toISOString(),
        }
      : null;

    const canUseAnimatedGradient =
      hasPermission(authCtx, 'ANIMATED_GRADIENT_NAME') || hasGradientPurchase;
    const selfNameGift = member.activeNameGiftId
      ? nameGiftsMap.get(member.activeNameGiftId) ?? null
      : null;

    return NextResponse.json({
      appVersion: APP_BUILD_VERSION,
      serverTime: new Date().toISOString(),
      self: serializeSelfContext(authCtx, member, ranksMap, {
        canUseAnimatedGradient,
        nameGift: selfNameGift,
      }),
      onlineMembers,
      ignoredIds,
      rooms: roomsList,
      activeRoomState: {
        room: sanitizedActiveRoom,
        mics: activeRoomMics,
      },
      messages: rawMessages
        .filter((m) => !ignoredSet.has(m.senderMemberId))
        .map(mapMessageToDTO),
      privateMessages: rawPms
        .filter((pm) => {
          if (pm.fromMemberId === authCtx.memberId) return true;
          if (pm.isForcedOverride) return true;
          return !ignoredSet.has(pm.fromMemberId);
        })
        .map((pm) => {
          const otherId =
            pm.fromMemberId === authCtx.memberId ? pm.toMemberId : pm.fromMemberId;
          const peerInfo = memberMiniMap.get(otherId);
          return {
            id: pm.id,
            fromMemberId: pm.fromMemberId,
            toMemberId: pm.toMemberId,
            kind: pm.kind,
            content: pm.content,
            mediaId: pm.mediaId,
            isForcedOverride: pm.isForcedOverride,
            isRead: pm.isRead,
            createdAt: pm.createdAt.toISOString(),
            peerNickname: peerInfo?.nickname,
            peerAvatarMediaId: peerInfo?.avatarMediaId ?? null,
          };
        }),
      signals,
      alerts: rawAlerts
        .filter((a) => {
          if (a.isOfficialWarning || a.fromMemberId === null) return true;
          return !ignoredSet.has(a.fromMemberId);
        })
        .map((a) => {
          const senderInfo = a.fromMemberId ? memberMiniMap.get(a.fromMemberId) : undefined;
          return {
            id: a.id,
            fromMemberId: a.fromMemberId,
            fromNickname: senderInfo?.nickname ?? null,
            fromAvatarMediaId: senderInfo?.avatarMediaId ?? null,
            toMemberId: a.toMemberId,
            isOfficialWarning: a.isOfficialWarning,
            message: a.message,
            isRead: a.isRead,
            createdAt: a.createdAt.toISOString(),
          };
        }),
      announcement: announcementRow
        ? {
            id: announcementRow.id,
            senderMemberId: announcementRow.senderMemberId,
            senderLabel: announcementRow.senderLabel,
            message: announcementRow.message,
            supersOnly: announcementRow.supersOnly,
            expiresAt: announcementRow.expiresAt
              ? announcementRow.expiresAt.toISOString()
              : null,
            createdAt: announcementRow.createdAt.toISOString(),
          }
        : null,
      banners: bannersList,
      watchLogs: watchLogsList.map((w) => ({
        id: w.id,
        targetMemberId: w.targetMemberId,
        watcherMemberId: w.watcherMemberId,
        eventType: w.eventType,
        summary: w.summary,
        roomId: w.roomId,
        createdAt: w.createdAt.toISOString(),
      })),
      activeEvent,
      wallUnreadCount: wallUnreadStats.unreadCount,
      latestWallPostId: wallUnreadStats.latestWallPostId,
      smileys: smileysRows.map((s) => serializeSmileyRow(s, tenant.slug)),
      nameGifts: nameGiftsDtos,
      activeWatchSessions: watchSessionsRows.map(serializeWatchSessionRow),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
