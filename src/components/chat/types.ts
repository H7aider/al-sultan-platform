import type React from 'react';
import type { PermissionKey } from '@/lib/permissions';
import type { LikeRequirementsConfig } from '@/lib/like-gates';
import type { SmileyDTO } from '@/lib/default-smileys';
import type { WallSettingsConfig } from '@/lib/wall-settings';
import type { PointsEconomyConfig, DailyMissionStatus, StoreEffectType } from '@/lib/points-economy';
import type { LoginDesignConfig } from '@/lib/login-design';
import type { ProfileMomentsConfig } from '@/lib/profile-moments-config';
import type { CharLimitsConfig } from '@/lib/char-limits';
import type { NameGiftCategory } from '@/lib/default-name-gifts';

export type { SmileyDTO };

export type PlatformRoleType = 'super_admin' | 'support' | 'owner';
export type PlatformBadgeType = 'super_admin' | 'support' | null;
export type MemberPresenceStatus = 'online' | 'away' | 'pm_closed' | 'disconnected';

export interface NameGiftDTO {
  id: number;
  name: string;
  src: string;
  mediaId: string | null;
  imageUrl: string | null;
  category?: NameGiftCategory;
  pricePoints?: number;
  builtInKey?: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface TenantPublicInfo {
  id: number;
  slug: string;
  name: string;
  status: 'active' | 'suspended' | 'archived';
  logoMediaId: string | null;
  maxRooms: number;
  maxOnline: number;
  maxStorageMb: number;
  settings: {
    chatTitle: string;
    welcomeMessage: string | null;
    themePreset: string;
    primaryColor: string;
    accentColor: string;
    bgColor: string;
    loginBgMediaId: string | null;
    allowGuests: boolean;
    allowRegistration: boolean;
    defaultRoomId: number | null;
    staffLoginTitle: string | null;
    staffLoginSubtitle: string | null;
    staffLoginShowRoster: boolean;
    staffLoginLogoMediaId: string | null;
    likeCooldownHours: number;
    likeRequirements?: LikeRequirementsConfig;
    wallSettings?: WallSettingsConfig;
    pointsEconomy?: PointsEconomyConfig;
    loginDesign?: LoginDesignConfig;
    profileMomentsConfig?: ProfileMomentsConfig;
    charLimits?: CharLimitsConfig;
  };
}

export interface SerializableViewer {
  tenantId: number;
  slug: string;
  sessionId: string;
  memberId: number;
  username: string;
  nickname: string;
  decoratedNick: string;
  roleKey: string;
  rankNameAr: string;
  rankColor: string;
  rankBadgeIcon: string;
  rankWeight: number;
  permissionsMask: string;
  permissions: PermissionKey[];
  isStealth: boolean;
  isGuest: boolean;
  isMutedUntil: string | null;
  isPlatformOverride: boolean;
  platformUserId: number | null;
  platformRole: PlatformRoleType | null;
  avatarMediaId: string | null;
  coverMediaId: string | null;
  nickColor: string;
  msgColor: string;
  msgBg: string | null;
  rowBgColor?: string | null;
  nickGradient?: string | null;
  canUseAnimatedGradient?: boolean;
  activeNameGiftId?: number | null;
  activeNameGiftSrc?: string | null;
  activeNameGiftName?: string | null;
  memberNumber?: number | null;
  fontFamily: string;
  fontSize: number;
  statusBio: string | null;
  country: string;
  pmDisabled: boolean;
  alertsDisabled: boolean;
  isAway?: boolean;
  awaySinceAt?: string | null;
  isRoomless?: boolean;
  likesCount: number;
  points: number;
  currentRoomId: number | null;
}

export interface TenantRankDTO {
  id: number;
  keyName: string;
  nameAr: string;
  weight: number;
  color: string;
  badgeIcon: string;
  bannerMediaId?: string | null;
  permissionsMask: string;
  isSystem: boolean;
}

export interface ChatMemberDTO {
  id: number;
  username: string;
  nickname: string;
  decoratedNick: string;
  isGuest: boolean;
  rankId: number | null;
  rankKey: string;
  rankNameAr: string;
  rankColor: string;
  rankBadgeIcon: string;
  rankWeight: number;
  bannerMediaId?: string | null;
  rankBannerMediaId?: string | null;
  nameBannerMediaId?: string | null;
  joinedAt?: string | null;
  permissionsMask: string;
  platformRole: PlatformRoleType | null;
  platformBadge: PlatformBadgeType;
  nickColor: string;
  msgColor: string;
  msgBg: string | null;
  rowBgColor?: string | null;
  nickGradient?: string | null;
  activeNameGiftId?: number | null;
  activeNameGiftSrc?: string | null;
  activeNameGiftName?: string | null;
  memberNumber?: number | null;
  fontFamily?: string;
  vipStyleJson: Record<string, unknown> | null;
  isFeaturedVip: boolean;
  avatarMediaId: string | null;
  coverMediaId: string | null;
  statusBio: string | null;
  country: string;
  likesCount: number;
  points: number;
  ratingSum: number;
  ratingCount: number;
  pmDisabled: boolean;
  alertsDisabled: boolean;
  isAway?: boolean;
  awaySinceAt?: string | null;
  isRoomless?: boolean;
  presenceStatus?: MemberPresenceStatus;
  isMutedUntil: string | null;
  isWatched: boolean;
  isStealth: boolean;
  currentRoomId: number | null;
  badgesJson: string[] | null;
  lastSeenAt: string | null;
}

export interface ChatRoomDTO {
  id: number;
  name: string;
  description: string | null;
  welcomeMessage: string | null;
  isPasswordProtected: boolean;
  minLikes: number;
  maxUsers: number;
  voiceEnabled: boolean;
  maxMics: number;
  micMinLikes: number;
  isTemporary: boolean;
  isFrozen: boolean;
  slowModeSeconds?: number;
  clearedBeforeMessageId?: number;
  isDefault: boolean;
  iconMediaId: string | null;
  color: string;
  ambianceEffect?: string | null;
  spotlightText?: string | null;
  createdByMemberId: number | null;
  onlineCount: number;
  lastActivityAt: string;
}

export interface StoryDTO {
  id: number;
  memberId: number;
  memberNick: string;
  memberAvatarMediaId: string | null;
  memberBannerMediaId?: string | null;
  memberRankNameAr: string;
  memberRankColor: string;
  caption: string;
  mediaId: string | null;
  bgGradient: string;
  viewsCount: number;
  viewedByMe: boolean;
  canDelete: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface MemberMomentCommentDTO {
  id: number;
  momentId: number;
  authorMemberId: number;
  authorNickname: string;
  authorAvatarMediaId: string | null;
  authorNickColor: string;
  authorRankNameAr: string;
  content: string;
  canDelete: boolean;
  createdAt: string;
}

export interface MemberMomentDTO {
  id: number;
  authorMemberId: number;
  caption: string | null;
  mediaId: string | null;
  mediaType: 'image' | 'video' | null;
  likesCount: number;
  commentsCount: number;
  likedByMe: boolean;
  canDelete: boolean;
  comments: MemberMomentCommentDTO[];
  createdAt: string;
}

export interface MemberGalleryItemDTO {
  id: string;
  source: 'moment' | 'wall';
  mediaId: string;
  mediaType: 'image' | 'video';
  caption: string | null;
  createdAt: string;
}

export interface BlockedMomentViewerDTO {
  memberId: number;
  nickname: string;
  avatarMediaId: string | null;
  blockedAt: string;
}

export interface RoomMicDTO {
  id: number;
  roomId: number;
  slotIndex: number;
  holderMemberId: number | null;
  holderNickname: string | null;
  holderDecoratedNick: string | null;
  holderAvatarMediaId: string | null;
  holderNickColor: string | null;
  isMutedByMod: boolean;
  isSpeaking: boolean;
  updatedAt: string;
}

export interface ChatMessageDTO {
  id: number;
  roomId: number;
  senderMemberId: number;
  senderNickSnapshot: string;
  senderRankSnapshot: string | null;
  senderColorSnapshot: string | null;
  senderFontSnapshot?: string | null;
  platformBadge: PlatformBadgeType;
  kind: 'text' | 'image' | 'system' | 'gift' | 'quiz' | 'poll' | 'announcement';
  content: string;
  mediaId: string | null;
  replyToMessageId: number | null;
  whisperTargetMemberId?: number | null;
  mentionsJson: string[] | null;
  metadataJson?: Record<string, unknown> | null;
  reactionsJson: Record<string, number[]> | null;
  editedAt?: string | null;
  createdAt: string;
}

export interface DailyHonorEntryDTO {
  rank: 1 | 2 | 3;
  memberId: number;
  nickname: string;
  decoratedNick: string;
  avatarMediaId: string | null;
  nickColor: string;
  score: number;
  likesToday: number;
  messagesToday: number;
}

export interface PrivateMessageDTO {
  id: number;
  fromMemberId: number;
  toMemberId: number;
  kind: 'text' | 'image' | 'gift' | 'warning';
  content: string;
  mediaId: string | null;
  isForcedOverride: boolean;
  isRead: boolean;
  createdAt: string;
  peerNickname?: string;
  peerAvatarMediaId?: string | null;
}

export interface WebRtcSignalDTO {
  id: number;
  callId: string;
  roomId: number | null;
  fromMemberId: number;
  toMemberId: number;
  callMode: 'audio' | 'video' | 'mic' | 'watch';
  signalType: 'ring' | 'offer' | 'answer' | 'ice' | 'accept' | 'reject' | 'hangup';
  payloadJson: Record<string, unknown>;
  createdAt: string;
  fromNickname?: string;
  fromAvatarMediaId?: string | null;
}

export interface AlertDTO {
  id: number;
  fromMemberId: number | null;
  fromNickname?: string | null;
  fromAvatarMediaId?: string | null;
  toMemberId: number;
  isOfficialWarning: boolean;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface AnnouncementDTO {
  id: number;
  senderMemberId: number | null;
  senderLabel: string;
  message: string;
  supersOnly: boolean;
  expiresAt: string | null;
  createdAt: string;
}

export interface BannerDTO {
  id: number;
  title: string;
  placement: 'login_top' | 'chat_top' | 'sidebar';
  mediaId: string | null;
  linkUrl: string | null;
  sortOrder: number;
  startsAt: string | null;
  endsAt: string | null;
}

export interface GiftDTO {
  id: number;
  name: string;
  iconEmoji: string;
  mediaId: string | null;
  pointsValue: number;
  animationStyle: string;
}

export interface ActiveEventDTO {
  id: number;
  roomId: number | null;
  kind: 'quiz' | 'poll' | 'wheel' | 'kick_rival';
  title: string;
  payloadJson: Record<string, unknown>;
  status: 'active' | 'ended';
  winnerMemberId: number | null;
  endsAt: string | null;
  createdAt: string;
}

export interface WatchLogDTO {
  id: number;
  targetMemberId: number;
  watcherMemberId: number | null;
  eventType: string;
  summary: string;
  roomId: number | null;
  createdAt: string;
}

export interface BanNotice {
  reason: string;
  expiresAt: string | null;
  matchedBy?: string;
}

export interface LobbyPreviewMember {
  id: number;
  nickname: string;
  decoratedNick: string;
  nickColor: string;
  nickGradient?: string | null;
  rankNameAr: string;
  rankColor: string;
  avatarMediaId: string | null;
  country?: string;
  memberNumber?: number | null;
  activeNameGiftSrc?: string | null;
  activeNameGiftName?: string | null;
  isFeaturedVip: boolean;
  platformBadge: PlatformBadgeType;
}

export interface WatchReactionEvent {
  id: string;
  emoji: string;
  nick: string;
  ts: number;
}

export interface WatchSessionDTO {
  id: number;
  scopeType: 'room' | 'pm';
  roomId: number | null;
  peerMemberId: number | null;
  hostMemberId: number;
  hostNickSnapshot: string;
  coHostMemberId: number | null;
  coHostNickSnapshot: string | null;
  mode: 'url' | 'webrtc_tab' | 'local_file' | 'cloud_relay' | 'livekit';
  embedType: 'youtube' | 'video' | 'embed' | 'live_tab' | 'live_file' | 'cloud_relay' | 'livekit';
  mediaUrl: string | null;
  mediaTitle: string;
  mediaSummary: string | null;
  hasAccessCode: boolean;
  relayMimeType: string | null;
  relayDelaySec: number;
  relayQuality: string;
  relayLatestSeq: number;
  isPlaying: boolean;
  playbackSec: number;
  playbackUpdatedAt: string;
  reactions: WatchReactionEvent[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoreItemDTO {
  id: number;
  keyName: string;
  nameAr: string;
  descriptionAr: string;
  iconEmoji: string;
  effectType: StoreEffectType;
  effectValue: string;
  pricePoints: number;
  durationHours: number;
  isActive: boolean;
  sortOrder: number;
}

export interface MemberPurchaseDTO {
  id: number;
  itemId: number;
  itemNameSnapshot: string;
  effectType: StoreEffectType;
  effectValue: string;
  pricePaid: number;
  expiresAt: string | null;
  createdAt: string;
}

export interface MemberStreakDTO {
  currentStreak: number;
  longestStreak: number;
  checkedInToday: boolean;
  todayDate: string;
  dailyMessagesCount: number;
  dailyLikesGiven: number;
  dailyWallPosts: number;
  missions: DailyMissionStatus[];
}

export interface M5WorkspaceSlots {
  wallTabSlot?: React.ReactNode;
  eventsTabSlot?: React.ReactNode;
  memberCardRatingSlot?: (member: ChatMemberDTO) => React.ReactNode;
  onOpenGiftModal?: (targetMember: ChatMemberDTO) => void;
}
