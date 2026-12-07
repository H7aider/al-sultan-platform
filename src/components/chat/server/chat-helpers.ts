import crypto from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { db } from '@/db';
import {
  bans,
  events,
  platformUsers,
  roomMics,
  rooms,
  tenantMedia,
  tenantMembers,
  tenantNameGifts,
  tenantRanks,
  tenantSessions,
  tenantSmileys,
  watchSessions,
  webrtcSignals,
  messages,
} from '@/db/schema';
import type { SmileyDTO } from '@/lib/default-smileys';
import type { TenantAuthContext } from '@/lib/auth';
import {
  ALL_PERMISSIONS_MASK,
  decodePermissions,
  hasPermission,
  parsePermissionsMask,
  serializePermissionsMask,
  SUPPORT_DEFAULT_MASK,
} from '@/lib/permissions';
import { DalError, type TenantScope } from '@/lib/tenant-dal';
import type {
  ActiveEventDTO,
  BannerDTO,
  ChatMemberDTO,
  ChatMessageDTO,
  ChatRoomDTO,
  MemberPresenceStatus,
  NameGiftDTO,
  PlatformBadgeType,
  PlatformRoleType,
  RoomMicDTO,
  SerializableViewer,
  TenantRankDTO,
  WatchSessionDTO,
  WebRtcSignalDTO,
} from '../types';

export async function getRouteParams<T>(context: { params: Promise<T> }): Promise<T> {
  return context.params;
}

export async function resolveDefaultRoomId(scope: TenantScope): Promise<number | null> {
  const settings = await scope.getSettings();
  if (settings?.defaultRoomId) {
    const existing = await scope.getRoomById(settings.defaultRoomId);
    if (existing) return existing.id;
  }
  const allRooms = await scope.listRooms();
  const def = allRooms.find((r) => r.isDefault) ?? allRooms[0];
  return def ? def.id : null;
}

export interface EffectiveRankInfo {
  roleKey: string;
  rankNameAr: string;
  rankColor: string;
  rankBadgeIcon: string;
  rankBannerMediaId: string | null;
  rankWeight: number;
  permissionsMask: bigint;
}

export function resolveMemberEffectiveRank(
  member: typeof tenantMembers.$inferSelect,
  ranksMap: Map<number, typeof tenantRanks.$inferSelect>,
  platformRole?: PlatformRoleType | null
): EffectiveRankInfo {
  if (platformRole === 'super_admin') {
    const rankBanner = member.rankId ? ranksMap.get(member.rankId)?.bannerMediaId ?? null : null;
    return {
      roleKey: 'super_admin',
      rankNameAr: 'إدارة المنصة',
      rankColor: '#f59e0b',
      rankBadgeIcon: 'crown',
      rankBannerMediaId: rankBanner,
      rankWeight: 999_999,
      permissionsMask: ALL_PERMISSIONS_MASK,
    };
  }
  if (platformRole === 'support') {
    const rankBanner = member.rankId ? ranksMap.get(member.rankId)?.bannerMediaId ?? null : null;
    return {
      roleKey: 'support',
      rankNameAr: 'دعم فني المنصة',
      rankColor: '#06b6d4',
      rankBadgeIcon: 'shield-alert',
      rankBannerMediaId: rankBanner,
      rankWeight: 999_990,
      permissionsMask: SUPPORT_DEFAULT_MASK,
    };
  }

  if (member.rankId) {
    const rank = ranksMap.get(member.rankId);
    const notExpired =
      member.rankExpiresAt === null || member.rankExpiresAt > new Date();
    if (rank && notExpired) {
      return {
        roleKey: rank.keyName,
        rankNameAr: rank.nameAr,
        rankColor: rank.color,
        rankBadgeIcon: rank.badgeIcon,
        rankBannerMediaId: rank.bannerMediaId ?? null,
        rankWeight: rank.weight,
        permissionsMask: parsePermissionsMask(rank.permissionsMask),
      };
    }
  }

  if (member.isGuest) {
    return {
      roleKey: 'visitor',
      rankNameAr: 'زائر',
      rankColor: '#94a3b8',
      rankBadgeIcon: 'ghost',
      rankBannerMediaId: null,
      rankWeight: 0,
      permissionsMask: 0n,
    };
  }

  return {
    roleKey: 'member',
    rankNameAr: 'عضو مسجل',
    rankColor: '#38bdf8',
    rankBadgeIcon: 'user',
    rankBannerMediaId: null,
    rankWeight: 10,
    permissionsMask: 0n,
  };
}

export async function getPlatformRolesMap(
  platformUserIds: number[]
): Promise<Map<number, PlatformRoleType>> {
  const uniqueIds = Array.from(
    new Set(platformUserIds.filter((id) => Number.isSafeInteger(id) && id > 0))
  );
  const map = new Map<number, PlatformRoleType>();
  if (uniqueIds.length === 0) return map;

  const rows = await db
    .select({ id: platformUsers.id, role: platformUsers.role, isActive: platformUsers.isActive })
    .from(platformUsers)
    .where(inArray(platformUsers.id, uniqueIds));

  for (const r of rows) {
    if (r.isActive) {
      map.set(r.id, r.role);
    }
  }
  return map;
}

export function toPlatformBadge(role: PlatformRoleType | null): PlatformBadgeType {
  if (role === 'super_admin') return 'super_admin';
  if (role === 'support') return 'support';
  return null;
}

export function serializeNameGiftRow(
  row: typeof tenantNameGifts.$inferSelect,
  slug: string
): NameGiftDTO {
  const src = row.mediaId
    ? `/api/t/${encodeURIComponent(slug)}/media/${row.mediaId}`
    : row.imageUrl || '';
  return {
    id: row.id,
    name: row.name,
    src,
    mediaId: row.mediaId ?? null,
    imageUrl: row.imageUrl ?? null,
    category:
      row.category === 'royal' || row.category === 'vip' ? row.category : 'classic',
    pricePoints: Number(row.pricePoints ?? 0),
    builtInKey: row.builtInKey ?? null,
    sortOrder: row.sortOrder ?? 0,
    isActive: row.isActive,
  };
}

export function computeMemberPresenceStatus(
  member: typeof tenantMembers.$inferSelect,
  nowMs = Date.now()
): {
  presenceStatus: MemberPresenceStatus;
  isAway: boolean;
  awaySinceAt: Date | null;
} {
  const lastSeenMs = member.lastSeenAt ? member.lastSeenAt.getTime() : 0;
  const lastActMs = member.lastActivityAt
    ? member.lastActivityAt.getTime()
    : lastSeenMs;
  const isDisconnected = lastSeenMs > 0 && nowMs - lastSeenMs > 15_000;
  const autoAway =
    !member.isAway && lastActMs > 0 && nowMs - lastActMs > 5 * 60_000;
  const isAway = Boolean(member.isAway || autoAway);
  const awaySinceAt = member.isAway
    ? (member.awaySinceAt ?? (lastActMs > 0 ? new Date(lastActMs) : null))
    : autoAway
      ? new Date(lastActMs + 5 * 60_000)
      : null;

  let presenceStatus: MemberPresenceStatus = 'online';
  if (isDisconnected) {
    presenceStatus = 'disconnected';
  } else if (member.pmDisabled) {
    presenceStatus = 'pm_closed';
  } else if (isAway) {
    presenceStatus = 'away';
  }

  return { presenceStatus, isAway, awaySinceAt };
}

export function mapMemberToDTO(
  member: typeof tenantMembers.$inferSelect,
  ranksMap: Map<number, typeof tenantRanks.$inferSelect>,
  platformRole: PlatformRoleType | null,
  joinedAtDate?: Date | null,
  nameGiftsMap?: Map<number, NameGiftDTO>
): ChatMemberDTO {
  const eff = resolveMemberEffectiveRank(member, ranksMap, platformRole);
  const resolvedBanner = member.nameBannerMediaId ?? eff.rankBannerMediaId ?? null;
  const effectiveJoinedAt = joinedAtDate ?? member.createdAt;
  const nameGift = member.activeNameGiftId && nameGiftsMap
    ? nameGiftsMap.get(member.activeNameGiftId) ?? null
    : null;
  const presence = computeMemberPresenceStatus(member);
  return {
    id: member.id,
    username: member.username,
    nickname: member.nickname,
    decoratedNick: member.decoratedNick ?? member.nickname,
    memberNumber: member.memberNumber ?? null,
    isGuest: member.isGuest,
    rankId: member.rankId,
    rankKey: eff.roleKey,
    rankNameAr: eff.rankNameAr,
    rankColor: eff.rankColor,
    rankBadgeIcon: eff.rankBadgeIcon,
    rankWeight: eff.rankWeight,
    bannerMediaId: resolvedBanner,
    rankBannerMediaId: eff.rankBannerMediaId,
    nameBannerMediaId: member.nameBannerMediaId ?? null,
    joinedAt: effectiveJoinedAt ? effectiveJoinedAt.toISOString() : null,
    permissionsMask: serializePermissionsMask(eff.permissionsMask),
    platformRole,
    platformBadge: toPlatformBadge(platformRole),
    nickColor: member.nickColor,
    msgColor: member.msgColor,
    msgBg: member.msgBg,
    rowBgColor: member.rowBgColor ?? null,
    nickGradient: member.nickGradient ?? null,
    activeNameGiftId: nameGift?.id ?? member.activeNameGiftId ?? null,
    activeNameGiftSrc: nameGift?.src ?? null,
    activeNameGiftName: nameGift?.name ?? null,
    fontFamily: member.fontFamily || 'cairo',
    vipStyleJson: member.vipStyleJson ?? null,
    isFeaturedVip: member.isFeaturedVip,
    avatarMediaId: member.avatarMediaId,
    coverMediaId: member.coverMediaId,
    statusBio: member.statusBio,
    country: member.country,
    likesCount: member.likesCount,
    points: member.points,
    ratingSum: member.ratingSum,
    ratingCount: member.ratingCount,
    pmDisabled: member.pmDisabled,
    alertsDisabled: member.alertsDisabled,
    isAway: presence.isAway,
    awaySinceAt: presence.awaySinceAt ? presence.awaySinceAt.toISOString() : null,
    isRoomless: Boolean(member.isRoomless),
    presenceStatus: presence.presenceStatus,
    isMutedUntil: member.isMutedUntil ? member.isMutedUntil.toISOString() : null,
    isWatched: member.isWatched,
    isStealth: member.isStealth,
    currentRoomId: member.currentRoomId,
    badgesJson: member.badgesJson ?? null,
    lastSeenAt: member.lastSeenAt ? member.lastSeenAt.toISOString() : null,
  };
}

export async function getEnrichedOnlineMembers(
  scope: TenantScope,
  opts: {
    includeStealth: boolean;
    selfMemberId?: number;
    roomId?: number;
    search?: string;
    limit?: number;
    slug?: string;
    nameGiftsMap?: Map<number, NameGiftDTO>;
  }
): Promise<ChatMemberDTO[]> {
  const [membersList, ranksList, rawNameGifts] = await Promise.all([
    scope.listOnlineMembers({
      includeStealth: opts.includeStealth,
      roomId: opts.roomId,
      search: opts.search,
      limit: opts.limit ?? 200,
    }),
    scope.listRanks(),
    opts.nameGiftsMap
      ? Promise.resolve(null)
      : opts.slug
        ? scope.listNameGifts(true)
        : Promise.resolve(null),
  ]);

  const resolvedNameGiftsMap =
    opts.nameGiftsMap ??
    (rawNameGifts && opts.slug
      ? new Map(
          rawNameGifts.map((g) => {
            const dto = serializeNameGiftRow(g, opts.slug!);
            return [dto.id, dto] as const;
          })
        )
      : undefined);

  const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
  const platformIds = membersList
    .map((m) => m.platformUserId)
    .filter((id): id is number => id !== null && id > 0);
  const [platformRolesMap, joinedAtMap] = await Promise.all([
    getPlatformRolesMap(platformIds),
    scope.getEarliestActiveSessionCreatedAtMap(membersList.map((m) => m.id)),
  ]);

  const mapped = membersList.map((m) => {
    const pRole = m.platformUserId ? platformRolesMap.get(m.platformUserId) ?? null : null;
    // Only super_admin / support get platformBadge override; owner uses tenant rank
    const effectivePlatformRole =
      pRole === 'super_admin' || pRole === 'support' ? pRole : null;
    return mapMemberToDTO(
      m,
      ranksMap,
      effectivePlatformRole,
      joinedAtMap.get(m.id) ?? m.createdAt,
      resolvedNameGiftsMap
    );
  });

  // Sort strictly by rankWeight DESC, then seniority / join precedence (earlier joinedAt ASC), then id ASC
  mapped.sort((a, b) => {
    if (b.rankWeight !== a.rankWeight) return b.rankWeight - a.rankWeight;
    const ta = a.joinedAt ? new Date(a.joinedAt).getTime() : Number.MAX_SAFE_INTEGER;
    const tb = b.joinedAt ? new Date(b.joinedAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return a.id - b.id;
  });

  return mapped;
}

export function buildSanitizedRoomsWithCounts(
  allRooms: Array<typeof rooms.$inferSelect>,
  onlineMembers: Array<{ currentRoomId: number | null; isStealth?: boolean }>
): ChatRoomDTO[] {
  const counts = new Map<number, number>();
  for (const m of onlineMembers) {
    if (!m.isStealth && m.currentRoomId) {
      counts.set(m.currentRoomId, (counts.get(m.currentRoomId) ?? 0) + 1);
    }
  }

  return allRooms.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    welcomeMessage: r.welcomeMessage,
    isPasswordProtected: r.isPasswordProtected,
    minLikes: r.minLikes,
    maxUsers: r.maxUsers,
    voiceEnabled: r.voiceEnabled,
    maxMics: Math.max(0, Math.min(10, Number(r.maxMics ?? 5))),
    micMinLikes: r.micMinLikes,
    isTemporary: r.isTemporary,
    isFrozen: r.isFrozen,
    slowModeSeconds: Number(r.slowModeSeconds ?? 0),
    clearedBeforeMessageId: Number(r.clearedBeforeMessageId ?? 0),
    isDefault: r.isDefault,
    iconMediaId: r.iconMediaId,
    color: r.color,
    ambianceEffect: r.ambianceEffect ?? null,
    spotlightText: r.spotlightText ?? null,
    createdByMemberId: r.createdByMemberId,
    onlineCount: counts.get(r.id) ?? 0,
    lastActivityAt: r.lastActivityAt.toISOString(),
  }));
}

export async function getSanitizedRoomsWithCounts(
  scope: TenantScope,
  prefetchedOnlineMembers?: Array<{ currentRoomId: number | null; isStealth?: boolean }>
): Promise<ChatRoomDTO[]> {
  const [allRooms, onlineMembers] = await Promise.all([
    scope.listRooms(),
    prefetchedOnlineMembers
      ? Promise.resolve(prefetchedOnlineMembers)
      : scope.listOnlineMembers({ includeStealth: false, limit: 500 }),
  ]);

  return buildSanitizedRoomsWithCounts(allRooms, onlineMembers);
}

export async function getEnrichedRoomMics(
  tenantId: number,
  scope: TenantScope,
  roomId: number
): Promise<RoomMicDTO[]> {
  const mics = await scope.listRoomMics(roomId);
  const holderIds = Array.from(
    new Set(
      mics
        .map((m) => m.holderMemberId)
        .filter((id): id is number => id !== null && id > 0)
    )
  );

  const holdersMap = new Map<number, typeof tenantMembers.$inferSelect>();
  if (holderIds.length > 0) {
    const rows = await db
      .select()
      .from(tenantMembers)
      .where(
        and(
          eq(tenantMembers.tenantId, tenantId),
          inArray(tenantMembers.id, holderIds)
        )
      );
    for (const h of rows) {
      holdersMap.set(h.id, h);
    }
  }

  return mics.map((mic) => {
    const holder = mic.holderMemberId ? holdersMap.get(mic.holderMemberId) : undefined;
    return {
      id: mic.id,
      roomId: mic.roomId,
      slotIndex: mic.slotIndex,
      holderMemberId: mic.holderMemberId,
      holderNickname: holder?.nickname ?? null,
      holderDecoratedNick: holder ? holder.decoratedNick ?? holder.nickname : null,
      holderAvatarMediaId: holder?.avatarMediaId ?? null,
      holderNickColor: holder?.nickColor ?? null,
      isMutedByMod: mic.isMutedByMod,
      isSpeaking: mic.isSpeaking,
      updatedAt: mic.updatedAt.toISOString(),
    };
  });
}

export async function checkRoomKickBan(
  tenantId: number,
  memberId: number,
  roomId: number
) {
  const now = new Date();
  const [row] = await db
    .select()
    .from(bans)
    .where(
      and(
        eq(bans.tenantId, tenantId),
        eq(bans.targetMemberId, memberId),
        eq(bans.banType, 'room_kick'),
        eq(bans.roomId, roomId),
        eq(bans.isActive, true),
        or(isNull(bans.expiresAt), gt(bans.expiresAt, now))
      )
    )
    .orderBy(desc(bans.id))
    .limit(1);

  return row ?? null;
}

export async function deleteTempRoomIfEmpty(
  scope: TenantScope,
  roomId: number
): Promise<boolean> {
  const room = await scope.getRoomById(roomId);
  if (!room || !room.isTemporary || room.isDefault) {
    return false;
  }

  const onlineCutoff = new Date(Date.now() - 45_000);
  const [row] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(tenantMembers)
    .where(
      and(
        eq(tenantMembers.tenantId, scope.tenantId),
        eq(tenantMembers.currentRoomId, roomId),
        eq(tenantMembers.isActive, true),
        gte(tenantMembers.lastSeenAt, onlineCutoff)
      )
    );

  const occupantCount = Number(row?.count ?? 0);
  if (occupantCount === 0) {
    return scope.deleteRoom(roomId);
  }
  return false;
}

export async function releaseMemberMics(
  tenantId: number,
  memberId: number,
  roomId?: number
): Promise<void> {
  const conds = [
    eq(roomMics.tenantId, tenantId),
    eq(roomMics.holderMemberId, memberId),
  ];
  if (roomId !== undefined) {
    conds.push(eq(roomMics.roomId, roomId));
  }
  await db
    .update(roomMics)
    .set({
      holderMemberId: null,
      isMutedByMod: false,
      isSpeaking: false,
      updatedAt: new Date(),
    })
    .where(and(...conds));
}

export async function cleanupStaleWebrtcAndMics(tenantId: number): Promise<void> {
  const signalCutoff = new Date(Date.now() - 120_000);
  await db
    .delete(webrtcSignals)
    .where(
      and(
        eq(webrtcSignals.tenantId, tenantId),
        lt(webrtcSignals.createdAt, signalCutoff)
      )
    );

  // Release mics swiftly (25s) if holder drops off so nobody hogs a dead mic
  const micOnlineCutoff = new Date(Date.now() - 25_000);
  const occupiedMics = await db
    .select({ id: roomMics.id, holderMemberId: roomMics.holderMemberId })
    .from(roomMics)
    .where(
      and(eq(roomMics.tenantId, tenantId), isNotNull(roomMics.holderMemberId))
    );

  if (occupiedMics.length === 0) return;

  const holderIds = Array.from(
    new Set(
      occupiedMics
        .map((m) => m.holderMemberId)
        .filter((id): id is number => id !== null && id > 0)
    )
  );
  if (holderIds.length === 0) return;

  const activeHolders = await db
    .select({ id: tenantMembers.id })
    .from(tenantMembers)
    .where(
      and(
        eq(tenantMembers.tenantId, tenantId),
        inArray(tenantMembers.id, holderIds),
        eq(tenantMembers.isActive, true),
        gte(tenantMembers.lastSeenAt, micOnlineCutoff)
      )
    );
  const activeSet = new Set(activeHolders.map((h) => h.id));
  const staleMicIds = occupiedMics
    .filter((m) => m.holderMemberId !== null && !activeSet.has(m.holderMemberId))
    .map((m) => m.id);

  if (staleMicIds.length > 0) {
    await db
      .update(roomMics)
      .set({
        holderMemberId: null,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: new Date(),
      })
      .where(
        and(eq(roomMics.tenantId, tenantId), inArray(roomMics.id, staleMicIds))
      );
  }
}

export async function getTenantStorageUsageBytes(tenantId: number): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(${tenantMedia.sizeBytes}), 0)` })
    .from(tenantMedia)
    .where(eq(tenantMedia.tenantId, tenantId));
  return Number(row?.total ?? 0);
}

export async function listSignalsAfter(
  tenantId: number,
  toMemberId: number,
  afterId: number,
  limit = 50
): Promise<WebRtcSignalDTO[]> {
  const rows = await db
    .select()
    .from(webrtcSignals)
    .where(
      and(
        eq(webrtcSignals.tenantId, tenantId),
        eq(webrtcSignals.toMemberId, toMemberId),
        gt(webrtcSignals.id, afterId)
      )
    )
    .orderBy(asc(webrtcSignals.id))
    .limit(limit);

  if (rows.length === 0) return [];

  const fromIds = Array.from(new Set(rows.map((r) => r.fromMemberId)));
  const senders = await db
    .select({
      id: tenantMembers.id,
      nickname: tenantMembers.nickname,
      decoratedNick: tenantMembers.decoratedNick,
      avatarMediaId: tenantMembers.avatarMediaId,
    })
    .from(tenantMembers)
    .where(
      and(eq(tenantMembers.tenantId, tenantId), inArray(tenantMembers.id, fromIds))
    );
  const senderMap = new Map(senders.map((s) => [s.id, s]));

  return rows.map((r) => {
    const sender = senderMap.get(r.fromMemberId);
    return {
      id: r.id,
      callId: r.callId,
      roomId: r.roomId,
      fromMemberId: r.fromMemberId,
      toMemberId: r.toMemberId,
      callMode: r.callMode,
      signalType: r.signalType,
      payloadJson: r.payloadJson,
      createdAt: r.createdAt.toISOString(),
      fromNickname: sender ? sender.decoratedNick ?? sender.nickname : undefined,
      fromAvatarMediaId: sender?.avatarMediaId ?? null,
    };
  });
}

export async function insertWebrtcSignal(
  tenantId: number,
  input: {
    callId?: string;
    roomId?: number | null;
    fromMemberId: number;
    toMemberId: number;
    callMode: 'audio' | 'video' | 'mic' | 'watch';
    signalType: 'ring' | 'offer' | 'answer' | 'ice' | 'accept' | 'reject' | 'hangup';
    payloadJson: Record<string, unknown>;
  }
): Promise<{ id: number; callId: string; createdAt: Date }> {
  const callId = input.callId?.trim() || crypto.randomUUID();
  const now = new Date();
  const [res] = await db.insert(webrtcSignals).values({
    tenantId,
    callId,
    roomId: input.roomId ?? null,
    fromMemberId: input.fromMemberId,
    toMemberId: input.toMemberId,
    callMode: input.callMode,
    signalType: input.signalType,
    payloadJson: input.payloadJson,
    createdAt: now,
  });

  return {
    id: Number(res.insertId),
    callId,
    createdAt: now,
  };
}

export async function claimRoomMicSlot(
  tenantId: number,
  roomId: number,
  slotIndex: number,
  memberId: number
): Promise<void> {
  // Release any other slot currently held by this member in the same room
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
        eq(roomMics.tenantId, tenantId),
        eq(roomMics.roomId, roomId),
        eq(roomMics.holderMemberId, memberId),
        sql`${roomMics.slotIndex} <> ${slotIndex}`
      )
    );

  // Ensure the slot row exists (supports dynamic maxMics up to 10 on pre-existing rooms)
  const [slotRow] = await db
    .select({ id: roomMics.id })
    .from(roomMics)
    .where(
      and(
        eq(roomMics.tenantId, tenantId),
        eq(roomMics.roomId, roomId),
        eq(roomMics.slotIndex, slotIndex)
      )
    )
    .limit(1);
  if (!slotRow) {
    try {
      await db.insert(roomMics).values({
        tenantId,
        roomId,
        slotIndex,
        holderMemberId: null,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: new Date(),
      });
    } catch {
      // ignore concurrent insert
    }
  }

  // Atomically claim the requested slot if empty, resetting any stale mod mute
  const [res] = await db
    .update(roomMics)
    .set({
      holderMemberId: memberId,
      isMutedByMod: false,
      isSpeaking: false,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(roomMics.tenantId, tenantId),
        eq(roomMics.roomId, roomId),
        eq(roomMics.slotIndex, slotIndex),
        isNull(roomMics.holderMemberId)
      )
    );

  if (res.affectedRows === 0) {
    // Allow idempotent re-claim by the current holder without clearing an active mod mute
    const [existing] = await db
      .select({ holderMemberId: roomMics.holderMemberId })
      .from(roomMics)
      .where(
        and(
          eq(roomMics.tenantId, tenantId),
          eq(roomMics.roomId, roomId),
          eq(roomMics.slotIndex, slotIndex)
        )
      )
      .limit(1);
    if (!existing || existing.holderMemberId !== memberId) {
      throw new DalError('CONFLICT', 409, 'خانة المايك مشغولة حالياً');
    }
  }
}

export async function toggleMessageReaction(
  tenantId: number,
  messageId: number,
  memberId: number,
  emoji: string
): Promise<Record<string, number[]>> {
  return db.transaction(async (tx) => {
    const [msg] = await tx
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.tenantId, tenantId),
          eq(messages.id, messageId),
          eq(messages.isDeleted, false)
        )
      )
      .limit(1);

    if (!msg) {
      throw new DalError('NOT_FOUND', 404, 'الرسالة غير موجودة');
    }

    const current: Record<string, number[]> = { ...(msg.reactionsJson ?? {}) };
    const list = Array.isArray(current[emoji]) ? [...current[emoji]] : [];
    const idx = list.indexOf(memberId);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(memberId);
    }
    if (list.length === 0) {
      delete current[emoji];
    } else {
      current[emoji] = list;
    }

    await tx
      .update(messages)
      .set({ reactionsJson: current })
      .where(and(eq(messages.tenantId, tenantId), eq(messages.id, messageId)));

    return current;
  });
}

export async function getActiveBannersForTenant(
  scope: TenantScope,
  placement?: 'login_top' | 'chat_top' | 'sidebar'
): Promise<BannerDTO[]> {
  const all = await scope.listBanners(placement);
  const now = new Date();
  return all
    .filter(
      (b) =>
        (b.startsAt === null || b.startsAt <= now) &&
        (b.endsAt === null || b.endsAt >= now)
    )
    .map((b) => ({
      id: b.id,
      title: b.title,
      placement: b.placement,
      mediaId: b.mediaId,
      linkUrl: b.linkUrl,
      sortOrder: b.sortOrder,
      startsAt: b.startsAt ? b.startsAt.toISOString() : null,
      endsAt: b.endsAt ? b.endsAt.toISOString() : null,
    }));
}

export async function getLatestActiveEvent(
  tenantId: number,
  roomId?: number | null,
  canManageEvents = false
): Promise<ActiveEventDTO | null> {
  const conds = [
    eq(events.tenantId, tenantId),
    eq(events.status, 'active'),
  ];
  if (roomId !== undefined && roomId !== null) {
    conds.push(or(eq(events.roomId, roomId), isNull(events.roomId))!);
  }
  const [row] = await db
    .select()
    .from(events)
    .where(and(...conds))
    .orderBy(desc(events.id))
    .limit(1);

  if (!row) return null;
  if (row.endsAt && row.endsAt <= new Date()) return null;

  let payloadJson = row.payloadJson ?? {};
  if (
    (row.kind === 'quiz' || row.kind === 'kick_rival') &&
    row.status === 'active' &&
    !canManageEvents
  ) {
    const redacted: Record<string, unknown> = { ...payloadJson };
    delete redacted.correctIndex;
    delete redacted.answer;
    payloadJson = redacted;
  }

  return {
    id: row.id,
    roomId: row.roomId,
    kind: row.kind,
    title: row.title,
    payloadJson,
    status: row.status,
    winnerMemberId: row.winnerMemberId,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function emitRoomPresenceMessage(
  scope: TenantScope,
  input: {
    roomId: number;
    member: {
      id: number;
      nickname: string;
      decoratedNick: string | null;
      nickColor: string | null;
      rankId?: number | null;
      isStealth?: boolean;
    };
    kind: 'join' | 'move' | 'leave_room' | 'leave_chat';
    roomName?: string | null;
    targetRoomId?: number | null;
    targetRoomName?: string | null;
  }
) {
  if (input.member.isStealth) return null;
  const nick = input.member.decoratedNick ?? input.member.nickname;
  let content: string;
  let metadataJson: Record<string, unknown> | null = { presenceKind: input.kind };
  if (input.kind === 'join') {
    const resolvedRoomName =
      input.roomName || (await scope.getRoomById(input.roomId))?.name || 'الغرفة العامة';
    let hasRoyalEntrance = false;
    if (input.member.rankId) {
      const rank = await scope.getRankById(input.member.rankId);
      if (
        rank &&
        hasPermission(
          { rankWeight: rank.weight, permissionsMask: rank.permissionsMask },
          'ROYAL_ENTRANCE'
        )
      ) {
        hasRoyalEntrance = true;
      }
    }
    let hasRoyalSound = false;
    if (!hasRoyalEntrance) {
      hasRoyalEntrance = await scope.hasActivePurchaseEffect(
        input.member.id,
        'royal_entrance'
      );
    }
    hasRoyalSound = await scope.hasActivePurchaseEffect(
      input.member.id,
      'royal_entrance_sound'
    );
    if (hasRoyalSound) hasRoyalEntrance = true;
    content = hasRoyalEntrance
      ? `👑✨ دخول ملكي — هذا المستخدم قد دخل ${resolvedRoomName}`
      : `هذا المستخدم قد دخل ${resolvedRoomName}`;
    metadataJson = {
      presenceKind: 'join',
      targetRoomId: input.roomId,
      targetRoomName: resolvedRoomName,
      royalEntrance: hasRoyalEntrance,
      royalEntranceSound: hasRoyalSound,
    };
  } else if (input.kind === 'move') {
    const targetName = input.targetRoomName || 'غرفة أخرى';
    content = `هذا المستخدم انتقل إلى ${targetName}`;
    metadataJson = {
      presenceKind: 'move',
      targetRoomId: input.targetRoomId ?? null,
      targetRoomName: targetName,
    };
  } else if (input.kind === 'leave_room') {
    content = '( هذا المستخدم غادر الغرفة )';
  } else {
    content = '( هذا المستخدم قد غادر الدردشة )';
  }
  return scope.insertMessage({
    roomId: input.roomId,
    senderMemberId: input.member.id,
    senderNickSnapshot: nick,
    senderColorSnapshot: input.member.nickColor ?? '#38bdf8',
    kind: 'system',
    content,
    metadataJson,
  });
}

export function mapMessageToDTO(m: typeof messages.$inferSelect): ChatMessageDTO {
  return {
    id: m.id,
    roomId: m.roomId,
    senderMemberId: m.senderMemberId,
    senderNickSnapshot: m.senderNickSnapshot,
    senderRankSnapshot: m.senderRankSnapshot,
    senderColorSnapshot: m.senderColorSnapshot,
    senderFontSnapshot: m.senderFontSnapshot ?? null,
    platformBadge:
      m.platformBadge === 'super_admin' || m.platformBadge === 'support'
        ? m.platformBadge
        : null,
    kind: m.kind,
    content: m.content,
    mediaId: m.mediaId,
    replyToMessageId: m.replyToMessageId,
    whisperTargetMemberId: m.whisperTargetMemberId ?? null,
    mentionsJson: m.mentionsJson ?? null,
    metadataJson: m.metadataJson ?? null,
    reactionsJson: m.reactionsJson ?? null,
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
  };
}

export function mapRanksToDTO(
  ranksList: Array<typeof tenantRanks.$inferSelect>
): TenantRankDTO[] {
  return ranksList.map((r) => ({
    id: r.id,
    keyName: r.keyName,
    nameAr: r.nameAr,
    weight: r.weight,
    color: r.color,
    badgeIcon: r.badgeIcon,
    bannerMediaId: r.bannerMediaId ?? null,
    permissionsMask: r.permissionsMask,
    isSystem: r.isSystem,
  }));
}

export function serializeSelfContext(
  authCtx: TenantAuthContext,
  member: typeof tenantMembers.$inferSelect,
  ranksMap: Map<number, typeof tenantRanks.$inferSelect>,
  opts?: {
    canUseAnimatedGradient?: boolean;
    nameGift?: NameGiftDTO | null;
  }
): SerializableViewer {
  const eff = resolveMemberEffectiveRank(member, ranksMap, authCtx.platformRole);
  const presence = computeMemberPresenceStatus(member);
  const canUseGrad =
    opts?.canUseAnimatedGradient ??
    hasPermission(authCtx, 'ANIMATED_GRADIENT_NAME');
  return {
    tenantId: authCtx.tenant.id,
    slug: authCtx.tenant.slug,
    sessionId: authCtx.sessionId,
    memberId: authCtx.memberId,
    username: member?.username ?? authCtx.username,
    nickname: member?.nickname ?? authCtx.nickname,
    decoratedNick: member ? member.decoratedNick ?? member.nickname : authCtx.decoratedNick,
    memberNumber: member.memberNumber ?? null,
    roleKey: eff.roleKey,
    rankNameAr: eff.rankNameAr,
    rankColor: eff.rankColor,
    rankBadgeIcon: eff.rankBadgeIcon,
    rankWeight: authCtx.rankWeight,
    permissionsMask: serializePermissionsMask(authCtx.permissionsMask),
    permissions: decodePermissions(authCtx.permissionsMask),
    isStealth: authCtx.isStealth,
    isGuest: authCtx.isGuest,
    isMutedUntil: authCtx.isMutedUntil ? authCtx.isMutedUntil.toISOString() : null,
    isPlatformOverride: authCtx.isPlatformOverride,
    platformUserId: authCtx.platformUserId,
    platformRole: authCtx.platformRole,
    avatarMediaId: member.avatarMediaId,
    coverMediaId: member.coverMediaId,
    nickColor: member.nickColor,
    msgColor: member.msgColor,
    msgBg: member.msgBg,
    rowBgColor: member.rowBgColor ?? null,
    nickGradient: member.nickGradient ?? null,
    canUseAnimatedGradient: canUseGrad,
    activeNameGiftId: opts?.nameGift?.id ?? member.activeNameGiftId ?? null,
    activeNameGiftSrc: opts?.nameGift?.src ?? null,
    activeNameGiftName: opts?.nameGift?.name ?? null,
    fontFamily: member.fontFamily || 'cairo',
    fontSize: Math.max(11, Math.min(22, Number(member.fontSize ?? 14))),
    statusBio: member.statusBio,
    country: member.country,
    pmDisabled: member.pmDisabled,
    alertsDisabled: member.alertsDisabled,
    isAway: presence.isAway,
    awaySinceAt: presence.awaySinceAt ? presence.awaySinceAt.toISOString() : null,
    isRoomless: Boolean(member.isRoomless),
    likesCount: member.likesCount,
    points: member.points,
    currentRoomId: member.currentRoomId,
  };
}

export async function ensurePlatformMemberInTenant(
  scope: TenantScope,
  platformUser: {
    id: number;
    username: string;
    displayName: string;
    role: PlatformRoleType;
  },
  defaultRoomId: number | null
): Promise<typeof tenantMembers.$inferSelect> {
  const byPlatform = await scope.getMemberByPlatformUserId(platformUser.id);
  if (byPlatform) return byPlatform;

  const byUsername = await scope.getMemberByUsername(platformUser.username);
  if (byUsername) {
    const updated = await scope.updateMember(byUsername.id, {
      platformUserId: platformUser.id,
      isActive: true,
    });
    if (updated) return updated;
  }

  const ownerRank =
    platformUser.role === 'owner' ? await scope.getRankByKey('owner') : null;
  const superRank =
    platformUser.role !== 'owner' ? await scope.getRankByKey('super') : null;

  const badgePrefix =
    platformUser.role === 'super_admin'
      ? '👑 '
      : platformUser.role === 'support'
      ? '🛡️ '
      : '👑 ';

  const created = await scope.createMember({
    platformUserId: platformUser.id,
    username: platformUser.username,
    nickname: platformUser.displayName,
    decoratedNick: `${badgePrefix}${platformUser.displayName}`,
    isGuest: false,
    rankId: ownerRank?.id ?? superRank?.id ?? null,
    nickColor:
      platformUser.role === 'super_admin'
        ? '#f59e0b'
        : platformUser.role === 'support'
        ? '#06b6d4'
        : '#f59e0b',
    currentRoomId: defaultRoomId,
  });

  if (!created) {
    throw new DalError('NOT_FOUND', 404, 'تعذر إنشاء عضوية طاقم المنصة');
  }
  return created;
}

export async function setSessionStealth(
  tenantId: number,
  memberId: number,
  sessionId: string,
  isStealth: boolean
): Promise<void> {
  await Promise.all([
    db
      .update(tenantMembers)
      .set({ isStealth })
      .where(and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.id, memberId))),
    db
      .update(tenantSessions)
      .set({ isStealth })
      .where(
        isStealth
          ? and(eq(tenantSessions.tenantId, tenantId), eq(tenantSessions.id, sessionId))
          : and(eq(tenantSessions.tenantId, tenantId), eq(tenantSessions.memberId, memberId))
      ),
  ]);
}

export async function countRoomOnlineMembers(
  tenantId: number,
  roomId: number
): Promise<number> {
  const cutoff = new Date(Date.now() - 45_000);
  const [row] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(tenantMembers)
    .where(
      and(
        eq(tenantMembers.tenantId, tenantId),
        eq(tenantMembers.currentRoomId, roomId),
        eq(tenantMembers.isActive, true),
        gte(tenantMembers.lastSeenAt, cutoff)
      )
    );
  return Number(row?.count ?? 0);
}

export async function checkTenantRoomCapacity(
  tenantId: number
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(rooms)
    .where(eq(rooms.tenantId, tenantId));
  return Number(row?.count ?? 0);
}

export function serializeSmileyRow(
  row: typeof tenantSmileys.$inferSelect,
  slug: string
): SmileyDTO {
  const src = row.mediaId
    ? `/api/t/${encodeURIComponent(slug)}/media/${row.mediaId}`
    : row.imageUrl || '';
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    src,
    mediaId: row.mediaId ?? null,
    imageUrl: row.imageUrl ?? null,
    category: row.category || 'custom',
    sortOrder: row.sortOrder ?? 0,
    isActive: row.isActive,
  };
}

export function serializeWatchSessionRow(
  row: typeof watchSessions.$inferSelect
): WatchSessionDTO {
  const cutoff = Date.now() - 35_000;
  const reactions = Array.isArray(row.reactionsJson)
    ? row.reactionsJson.filter((r) => r && typeof r.ts === 'number' && r.ts >= cutoff).slice(-25)
    : [];
  return {
    id: row.id,
    scopeType: row.scopeType,
    roomId: row.roomId ?? null,
    peerMemberId: row.peerMemberId ?? null,
    hostMemberId: row.hostMemberId,
    hostNickSnapshot: row.hostNickSnapshot,
    coHostMemberId: row.coHostMemberId ?? null,
    coHostNickSnapshot: row.coHostNickSnapshot ?? null,
    mode: row.mode,
    embedType: row.embedType,
    mediaUrl: row.mediaUrl ?? null,
    mediaTitle: row.mediaTitle,
    mediaSummary: row.mediaSummary ?? null,
    hasAccessCode: Boolean(row.accessCode && row.accessCode.trim().length > 0),
    relayMimeType: row.relayMimeType ?? null,
    relayDelaySec: Number(row.relayDelaySec ?? 20),
    relayQuality: row.relayQuality || '480p',
    relayLatestSeq: Number(row.relayLatestSeq ?? -1),
    isPlaying: row.isPlaying,
    playbackSec: row.playbackSec,
    playbackUpdatedAt: row.playbackUpdatedAt.toISOString(),
    reactions,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
