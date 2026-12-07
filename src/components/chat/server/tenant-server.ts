import { cookies } from 'next/headers';
import type { tenantSettings } from '@/db/schema';
import { APP_BUILD_VERSION } from '@/lib/app-version';
import {
  AuthError,
  requireTenantAuth,
  tenantCookieName,
  type TenantAuthContext,
} from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { hasStoreUnlockForFeature, normalizeLikeRequirements } from '@/lib/like-gates';
import { normalizePointsEconomy } from '@/lib/points-economy';
import { normalizeWallSettings } from '@/lib/wall-settings';
import { normalizeLoginDesign } from '@/lib/login-design';
import { normalizeProfileMomentsConfig } from '@/lib/profile-moments-config';
import { normalizeCharLimitsConfig } from '@/lib/char-limits';
import {
  createTenantScope,
  DalError,
  resolveTenantBySlug,
  type ResolvedTenant,
} from '@/lib/tenant-dal';
import type {
  ActiveEventDTO,
  AnnouncementDTO,
  BanNotice,
  BannerDTO,
  ChatMemberDTO,
  ChatMessageDTO,
  ChatRoomDTO,
  GiftDTO,
  LobbyPreviewMember,
  NameGiftDTO,
  RoomMicDTO,
  SerializableViewer,
  SmileyDTO,
  TenantPublicInfo,
  TenantRankDTO,
  WatchSessionDTO,
} from '../types';
import {
  deleteTempRoomIfEmpty,
  emitRoomPresenceMessage,
  getActiveBannersForTenant,
  getEnrichedOnlineMembers,
  getEnrichedRoomMics,
  getLatestActiveEvent,
  getPlatformRolesMap,
  getSanitizedRoomsWithCounts,
  mapMessageToDTO,
  mapRanksToDTO,
  releaseMemberMics,
  resolveDefaultRoomId,
  resolveMemberEffectiveRank,
  serializeNameGiftRow,
  serializeSelfContext,
  serializeSmileyRow,
  serializeWatchSessionRow,
  toPlatformBadge,
} from './chat-helpers';

const CHAT_DISCONNECT_STALE_MS = 25_000;

export interface TenantLayoutData {
  tenant: ResolvedTenant | null;
  settings: typeof tenantSettings.$inferSelect | null;
}

export async function loadTenantForLayout(slug: string): Promise<TenantLayoutData> {
  const tenant = await resolveTenantBySlug(slug, { includeSuspended: true });
  if (!tenant) {
    return { tenant: null, settings: null };
  }
  const scope = createTenantScope(tenant.id);
  const settings = await scope.getSettings();
  return { tenant, settings };
}

export function toTenantPublicInfo(
  tenant: ResolvedTenant,
  settings: TenantLayoutData['settings']
): TenantPublicInfo {
  return {
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    status: tenant.status,
    logoMediaId: tenant.logoMediaId,
    maxRooms: tenant.maxRooms,
    maxOnline: tenant.maxOnline,
    maxStorageMb: tenant.maxStorageMb,
    settings: {
      chatTitle: settings?.chatTitle || tenant.name,
      welcomeMessage: settings?.welcomeMessage ?? null,
      themePreset: settings?.themePreset ?? 'royal-dark',
      primaryColor: settings?.primaryColor ?? '#d97706',
      accentColor: settings?.accentColor ?? '#6366f1',
      bgColor: settings?.bgColor ?? '#0f172a',
      loginBgMediaId: settings?.loginBgMediaId ?? null,
      allowGuests: settings?.allowGuests ?? true,
      allowRegistration: settings?.allowRegistration ?? true,
      defaultRoomId: settings?.defaultRoomId ?? null,
      staffLoginTitle: settings?.staffLoginTitle ?? null,
      staffLoginSubtitle: settings?.staffLoginSubtitle ?? null,
      staffLoginShowRoster: settings?.staffLoginShowRoster ?? true,
      staffLoginLogoMediaId: settings?.staffLoginLogoMediaId ?? null,
      likeCooldownHours: settings?.likeCooldownHours ?? 24,
      likeRequirements: normalizeLikeRequirements(settings?.likeRequirementsJson),
      wallSettings: normalizeWallSettings(settings?.wallSettingsJson),
      pointsEconomy: normalizePointsEconomy(settings?.pointsEconomyJson),
      loginDesign: normalizeLoginDesign(settings?.loginDesignJson),
      profileMomentsConfig: normalizeProfileMomentsConfig(settings?.profileMomentsConfigJson),
      charLimits: normalizeCharLimitsConfig(settings?.charLimitsJson),
    },
  };
}

export async function loadLobbyPreview(slug: string): Promise<{
  onlineCount: number;
  onlinePreview: LobbyPreviewMember[];
  loginBanners: BannerDTO[];
  roomCount: number;
} | null> {
  const tenant = await resolveTenantBySlug(slug, { includeSuspended: false });
  if (!tenant) return null;
  const scope = createTenantScope(tenant.id);
  const [onlineMembers, ranksList, loginBanners, roomsList, nameGiftsRows] = await Promise.all([
    scope.listOnlineMembers({ includeStealth: false, limit: 30 }),
    scope.listRanks(),
    getActiveBannersForTenant(scope, 'login_top'),
    scope.listRooms(),
    scope.listNameGifts(true),
  ]);

  const nameGiftsMap = new Map(
    nameGiftsRows.map((g) => {
      const dto = serializeNameGiftRow(g, tenant.slug);
      return [dto.id, dto] as const;
    })
  );
  const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
  const platformIds = onlineMembers
    .map((m) => m.platformUserId)
    .filter((id): id is number => id !== null && id > 0);
  const platformRolesMap = await getPlatformRolesMap(platformIds);

  const onlinePreview: LobbyPreviewMember[] = onlineMembers.map((m) => {
    const pRole = m.platformUserId ? platformRolesMap.get(m.platformUserId) ?? null : null;
    const effectivePlatform =
      pRole === 'super_admin' || pRole === 'support' ? pRole : null;
    const eff = resolveMemberEffectiveRank(m, ranksMap, effectivePlatform);
    const ng = m.activeNameGiftId ? nameGiftsMap.get(m.activeNameGiftId) ?? null : null;
    return {
      id: m.id,
      nickname: m.nickname,
      decoratedNick: m.decoratedNick ?? m.nickname,
      nickColor: m.nickColor,
      nickGradient: m.nickGradient ?? null,
      rankNameAr: eff.rankNameAr,
      rankColor: eff.rankColor,
      avatarMediaId: m.avatarMediaId,
      country: m.country,
      memberNumber: m.memberNumber ?? null,
      activeNameGiftSrc: ng?.src ?? null,
      activeNameGiftName: ng?.name ?? null,
      isFeaturedVip: m.isFeaturedVip,
      platformBadge: toPlatformBadge(effectivePlatform),
    };
  });

  return {
    onlineCount: onlinePreview.length,
    onlinePreview,
    loginBanners,
    roomCount: roomsList.length,
  };
}

export interface TenantBootstrapData {
  appVersion: string;
  sessionId: string;
  sessionCreatedAt: string;
  viewer: SerializableViewer;
  ranks: TenantRankDTO[];
  rooms: ChatRoomDTO[];
  activeRoomId: number | null;
  activeRoomMics: RoomMicDTO[];
  onlineMembers: ChatMemberDTO[];
  initialMessages: ChatMessageDTO[];
  initialMessageCursor: number;
  latestWallPostId: number;
  smileys: SmileyDTO[];
  nameGifts: NameGiftDTO[];
  activeWatchSessions: WatchSessionDTO[];
  ignoredIds: number[];
  gifts: GiftDTO[];
  banners: BannerDTO[];
  announcement: AnnouncementDTO | null;
  activeEvent: ActiveEventDTO | null;
}

export async function verifyTenantServerSession(slug: string): Promise<{
  authCtx: TenantAuthContext | null;
  banNotice: BanNotice | null;
}> {
  const cookieStore = await cookies();
  const cookieName = tenantCookieName(slug);
  const token = cookieStore.get(cookieName)?.value;
  if (!token) {
    return { authCtx: null, banNotice: null };
  }

  const fakeReq = new Request('http://localhost/internal', {
    headers: {
      cookie: `${cookieName}=${encodeURIComponent(token)}`,
    },
  });

  try {
    const authCtx = await requireTenantAuth(fakeReq, slug);

    // If the chat session lost connection/heartbeat for > 25s, auto-logout and require fresh login
    if (Date.now() - authCtx.sessionLastActiveAt.getTime() > CHAT_DISCONNECT_STALE_MS) {
      const { scope, tenant } = authCtx;
      const member = await scope.getMemberById(authCtx.memberId);
      const prevRoomId = member?.currentRoomId ?? null;
      await scope.revokeSession(authCtx.sessionId);
      await scope.markAllPrivateMessagesRead(authCtx.memberId);
      const remaining = await scope.hasActiveMemberSessions(authCtx.memberId);
      if (!remaining.anyActive) {
        if (prevRoomId && member && !member.isStealth) {
          await emitRoomPresenceMessage(scope, {
            roomId: prevRoomId,
            member,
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
      return { authCtx: null, banNotice: null };
    }

    return { authCtx, banNotice: null };
  } catch (err) {
    if (err instanceof AuthError && err.code === 'TENANT_BANNED') {
      const details = (err.details ?? {}) as { expiresAt?: Date | string | null; matchedBy?: string };
      return {
        authCtx: null,
        banNotice: {
          reason: err.message,
          expiresAt: details.expiresAt
            ? new Date(details.expiresAt).toISOString()
            : null,
          matchedBy: details.matchedBy,
        },
      };
    }
    if (err instanceof AuthError || err instanceof DalError) {
      return { authCtx: null, banNotice: null };
    }
    return { authCtx: null, banNotice: null };
  }
}

export async function loadChatBootstrap(
  authCtx: TenantAuthContext
): Promise<TenantBootstrapData | null> {
  const { scope, tenant } = authCtx;
  const member = await scope.getMemberById(authCtx.memberId);
  if (!member) return null;

  const defaultRoomId = await resolveDefaultRoomId(scope);
  const activeRoomId = member.isRoomless ? null : (member.currentRoomId ?? defaultRoomId);
  if (!member.isRoomless && member.currentRoomId === null && activeRoomId !== null) {
    await scope.touchPresence(member.id, authCtx.sessionId, activeRoomId);
    member.currentRoomId = activeRoomId;
  } else {
    await scope.touchPresence(member.id, authCtx.sessionId);
  }

  const canSeeStealth =
    authCtx.platformRole === 'super_admin' ||
    authCtx.rankWeight >= 100 ||
    hasPermission(authCtx, 'REVEAL_NICKS');

  const includeStaffAnnouncements =
    authCtx.rankWeight >= 50 ||
    authCtx.platformRole === 'super_admin' ||
    authCtx.platformRole === 'support';

  const canManageEvents =
    authCtx.platformRole === 'super_admin' ||
    authCtx.rankWeight >= 50 ||
    hasPermission(authCtx, 'MANAGE_EVENTS');

  const nameGiftsRows = await scope.listNameGifts(true);
  const nameGiftsList = nameGiftsRows.map((g) => serializeNameGiftRow(g, tenant.slug));
  const nameGiftsMap = new Map(nameGiftsList.map((g) => [g.id, g]));

  const [
    ranksList,
    roomsList,
    onlineMembers,
    ignoredIds,
    giftsList,
    bannersList,
    announcementRow,
    activeEvent,
    activeRoomMics,
    rawMessages,
    latestRoomMessageId,
    latestWallPostId,
    smileysRows,
    watchSessionsRows,
    activePurchases,
    tenantSettingsRow,
  ] = await Promise.all([
    scope.listRanks(),
    getSanitizedRoomsWithCounts(scope),
    getEnrichedOnlineMembers(scope, {
      includeStealth: canSeeStealth,
      selfMemberId: authCtx.memberId,
      slug: tenant.slug,
      nameGiftsMap,
    }),
    scope.listIgnoredIds(authCtx.memberId),
    scope.listGifts(),
    getActiveBannersForTenant(scope),
    scope.getLatestAnnouncement(includeStaffAnnouncements),
    getLatestActiveEvent(tenant.id, activeRoomId, canManageEvents),
    activeRoomId ? getEnrichedRoomMics(tenant.id, scope, activeRoomId) : Promise.resolve([]),
    activeRoomId
      ? scope.listMessagesAfter(activeRoomId, 0, 50, {
          minCreatedAt: authCtx.sessionCreatedAt,
          viewerMemberId: authCtx.memberId,
        })
      : Promise.resolve([]),
    activeRoomId ? scope.getLatestMessageId(activeRoomId) : Promise.resolve(0),
    scope.getLatestWallPostId(),
    scope.listSmileys(true),
    scope.listActiveWatchSessionsForViewer(activeRoomId, authCtx.memberId),
    scope.listActivePurchasesForMember(member.id),
    scope.getSettings(),
  ]);

  const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
  const ignoredSet = new Set(ignoredIds);
  const initialMessageCursor =
    rawMessages.length > 0
      ? Math.max(rawMessages[rawMessages.length - 1].id, latestRoomMessageId)
      : latestRoomMessageId;
  const likeReqs = normalizeLikeRequirements(tenantSettingsRow?.likeRequirementsJson);
  const canUseAnimatedGradient =
    hasPermission(authCtx, 'ANIMATED_GRADIENT_NAME') ||
    hasStoreUnlockForFeature(activePurchases, 'animatedGradient') ||
    (likeReqs.animatedGradient > 0 && member.likesCount >= likeReqs.animatedGradient);
  const selfNameGift = member.activeNameGiftId
    ? nameGiftsMap.get(member.activeNameGiftId) ?? null
    : null;

  return {
    appVersion: APP_BUILD_VERSION,
    sessionId: authCtx.sessionId,
    sessionCreatedAt: authCtx.sessionCreatedAt.toISOString(),
    viewer: serializeSelfContext(authCtx, member, ranksMap, {
      canUseAnimatedGradient,
      nameGift: selfNameGift,
    }),
    ranks: mapRanksToDTO(ranksList),
    rooms: roomsList,
    activeRoomId,
    activeRoomMics,
    onlineMembers,
    initialMessages: rawMessages
      .filter((m) => !ignoredSet.has(m.senderMemberId))
      .map(mapMessageToDTO),
    initialMessageCursor,
    latestWallPostId,
    smileys: smileysRows.map((s) => serializeSmileyRow(s, tenant.slug)),
    nameGifts: nameGiftsList,
    activeWatchSessions: watchSessionsRows.map(serializeWatchSessionRow),
    ignoredIds,
    gifts: giftsList.map((g) => ({
      id: g.id,
      name: g.name,
      iconEmoji: g.iconEmoji,
      mediaId: g.mediaId,
      pointsValue: g.pointsValue,
      animationStyle: g.animationStyle,
    })),
    banners: bannersList,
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
    activeEvent,
  };
}
