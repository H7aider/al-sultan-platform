import type React from 'react';
import type { PermissionKey } from '@/lib/permissions';
import type { LikeRequirementsConfig } from '@/lib/like-gates';
import type { SmileyDTO } from '@/lib/default-smileys';

export type { SmileyDTO };

export type PlatformRoleType = 'super_admin' | 'support' | 'owner';
export type PlatformBadgeType = 'super_admin' | 'support' | null;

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
  fontFamily: string;
  fontSize: number;
  statusBio: string | null;
  country: string;
  pmDisabled: boolean;
  alertsDisabled: boolean;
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
  createdAt: string;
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
  callMode: 'audio' | 'video' | 'mic';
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
  rankNameAr: string;
  rankColor: string;
  avatarMediaId: string | null;
  isFeaturedVip: boolean;
  platformBadge: PlatformBadgeType;
}

export interface M5WorkspaceSlots {
  wallTabSlot?: React.ReactNode;
  eventsTabSlot?: React.ReactNode;
  memberCardRatingSlot?: (member: ChatMemberDTO) => React.ReactNode;
  onOpenGiftModal?: (targetMember: ChatMemberDTO) => void;
}
