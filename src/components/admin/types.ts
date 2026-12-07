import type { PermissionKey } from '@/lib/permissions';
import type { LikeRequirementsConfig } from '@/lib/like-gates';

export type ThemePresetKey =
  | 'royal-dark'
  | 'classic-banoota'
  | 'khaleej-classic'
  | 'light-classic'
  | 'rose-banoota'
  | 'tech-blue'
  | 'emerald-night';

export interface ThemePresetDefinition {
  key: ThemePresetKey;
  labelAr: string;
  descriptionAr: string;
  primaryColor: string;
  accentColor: string;
  bgColor: string;
  isLight: boolean;
}

export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    key: 'classic-banoota',
    labelAr: 'كلاسيك بنوتة (أبيض وأسود)',
    descriptionAr: 'واجهة بيضاء نقية بخطوط واضحة وشريط أسود كلاسيكي مثل الشاتات العربية الشهيرة',
    primaryColor: '#111827',
    accentColor: '#e11d48',
    bgColor: '#ffffff',
    isLight: true,
  },
  {
    key: 'khaleej-classic',
    labelAr: 'خليج كلاسيك أنيق (بصمة خليجية)',
    descriptionAr: 'واجهة ناصعة مريحة مع شريط كحلي رمادي هادئ وبطاقات واضحة ومثالية للجوال',
    primaryColor: '#2d3b4e',
    accentColor: '#3b82f6',
    bgColor: '#f4f6f9',
    isLight: true,
  },
  {
    key: 'royal-dark',
    labelAr: 'السلطان الملكي (داكن)',
    descriptionAr: 'فخامة ذهبية على خلفية ليلية داكنة',
    primaryColor: '#d97706',
    accentColor: '#6366f1',
    bgColor: '#0f172a',
    isLight: false,
  },
  {
    key: 'light-classic',
    labelAr: 'الكلاسيكي المضيء (فاتح)',
    descriptionAr: 'واجهة مشرقة وأنيقة بألوان كلاسيكية مريحة',
    primaryColor: '#b45309',
    accentColor: '#4f46e5',
    bgColor: '#f8fafc',
    isLight: true,
  },
  {
    key: 'rose-banoota',
    labelAr: 'وردي بنوتة (رومانسي)',
    descriptionAr: 'طابع بناتي وردي بنفسجي جذاب',
    primaryColor: '#e11d48',
    accentColor: '#8b5cf6',
    bgColor: '#1e1b2e',
    isLight: false,
  },
  {
    key: 'tech-blue',
    labelAr: 'الأزرق التقني (عصري)',
    descriptionAr: 'تصميم عصري بألوان الأزرق السماوي والداكن',
    primaryColor: '#0284c7',
    accentColor: '#38bdf8',
    bgColor: '#0b1120',
    isLight: false,
  },
  {
    key: 'emerald-night',
    labelAr: 'الليل الزمردي (هادئ)',
    descriptionAr: 'إطلالة خضراء زمردية فاخرة مريحة للعين',
    primaryColor: '#10b981',
    accentColor: '#14b8a6',
    bgColor: '#071713',
    isLight: false,
  },
] as const;

export interface PermissionMetaItem {
  key: PermissionKey;
  bit: number;
  labelAr: string;
  categoryAr: string;
}

export const PERMISSION_META: readonly PermissionMetaItem[] = [
  { key: 'KICK_ROOM', bit: 0, labelAr: 'طرد من الغرفة', categoryAr: 'الإشراف والرقابة' },
  { key: 'KICK_GLOBAL', bit: 1, labelAr: 'طرد من الشات بالكامل', categoryAr: 'الإشراف والرقابة' },
  { key: 'BAN_USER', bit: 2, labelAr: 'حظر الأعضاء (باند)', categoryAr: 'الإشراف والرقابة' },
  { key: 'DELETE_MESSAGES', bit: 3, labelAr: 'مسح الرسائل المخالفة', categoryAr: 'الإشراف والرقابة' },
  { key: 'MUTE_USER', bit: 4, labelAr: 'كتم الأعضاء كتابياً', categoryAr: 'الإشراف والرقابة' },
  { key: 'MIC_CONTROL', bit: 5, labelAr: 'التحكم بالمايكات الصوتية', categoryAr: 'الإشراف والرقابة' },
  { key: 'DELETE_AVATAR', bit: 6, labelAr: 'حذف الصور الرمزية المخالفة', categoryAr: 'الإشراف والرقابة' },
  { key: 'REVEAL_NICKS', bit: 7, labelAr: 'كشف النكات المستعارة', categoryAr: 'الرؤية والتحكم' },
  { key: 'CHANGE_NICK', bit: 8, labelAr: 'تغيير نكات الأعضاء', categoryAr: 'الرؤية والتحكم' },
  { key: 'INSPECT_HISTORY', bit: 9, labelAr: 'فحص سجل المخالفات والأجهزة', categoryAr: 'الرؤية والتحكم' },
  { key: 'WATCH_USER', bit: 10, labelAr: 'مراقبة نشاط الأعضاء', categoryAr: 'الرؤية والتحكم' },
  { key: 'CHANGE_RANK', bit: 11, labelAr: 'تغيير الدرجات والرتب', categoryAr: 'الصلاحيات والنقاط' },
  { key: 'ADJUST_POINTS', bit: 12, labelAr: 'تعديل اللايكات والنقاط', categoryAr: 'الصلاحيات والنقاط' },
  { key: 'FORCE_PM', bit: 13, labelAr: 'إلزام فتح الخاص', categoryAr: 'التواصل والإدارة' },
  { key: 'SEND_ANNOUNCEMENT', bit: 14, labelAr: 'إرسال إعلانات عامة', categoryAr: 'التواصل والإدارة' },
  { key: 'SEND_GIFT', bit: 15, labelAr: 'إرسال الهدايا', categoryAr: 'التواصل والإدارة' },
  { key: 'OFFICIAL_WARN', bit: 16, labelAr: 'إرسال تنبيهات رسمية', categoryAr: 'التواصل والإدارة' },
  { key: 'STEALTH_MODE', bit: 17, labelAr: 'الدخول بالوضع المخفي', categoryAr: 'الخصوصية والغرف' },
  { key: 'CREATE_TEMP_ROOM', bit: 18, labelAr: 'إنشاء غرف مؤقتة', categoryAr: 'الخصوصية والغرف' },
  { key: 'FREEZE_ROOM', bit: 19, labelAr: 'قفل وتجميد الغرف', categoryAr: 'الخصوصية والغرف' },
  { key: 'MOVE_USER', bit: 20, labelAr: 'نقل الأعضاء بين الغرف', categoryAr: 'الخصوصية والغرف' },
  { key: 'MANAGE_ROOMS', bit: 21, labelAr: 'إدارة الغرف الدائمة', categoryAr: 'إدارة الشات' },
  { key: 'ADMIN_PANEL', bit: 22, labelAr: 'دخول لوحة الإدارة الداخلية', categoryAr: 'إدارة الشات' },
  { key: 'MANAGE_WALL', bit: 23, labelAr: 'إدارة منشورات الحائط', categoryAr: 'المجتمع والفعاليات' },
  { key: 'MANAGE_EVENTS', bit: 24, labelAr: 'إدارة الهدايا والفعاليات', categoryAr: 'المجتمع والفعاليات' },
  { key: 'POST_STORY', bit: 25, labelAr: 'نشر ستوري / قصة (24 ساعة)', categoryAr: 'المميزات المبتكرة' },
  { key: 'ROYAL_ENTRANCE', bit: 26, labelAr: 'دخول ملكي بتأثير سينمائي', categoryAr: 'المميزات المبتكرة' },
  { key: 'GHOST_WHISPER', bit: 27, labelAr: 'الهمس السري داخل الشات العام', categoryAr: 'المميزات المبتكرة' },
  { key: 'ROOM_AMBIANCE', bit: 28, labelAr: 'مؤثرات جو الغرفة (ثلج/ورد/نجوم)', categoryAr: 'المميزات المبتكرة' },
  { key: 'PIN_ROOM_SPOTLIGHT', bit: 29, labelAr: 'أضواء الغرفة والتصفيق الجماعي', categoryAr: 'المميزات المبتكرة' },
  { key: 'HOST_WATCH_PARTY', bit: 30, labelAr: 'البث المباشر وسينما الغرفة', categoryAr: 'المميزات المبتكرة' },
  { key: 'SEND_PUBLIC_IMAGE', bit: 31, labelAr: 'إرسال الصور في الشات العام', categoryAr: 'التواصل والإدارة' },
  { key: 'ANIMATED_GRADIENT_NAME', bit: 32, labelAr: 'تدرّج لوني متحرك للاسم (جريدنت فخم)', categoryAr: 'المميزات المبتكرة' },
] as const;

export type AdminTabKey =
  | 'analytics'
  | 'members'
  | 'moderators'
  | 'ranks'
  | 'banners'
  | 'vip-names'
  | 'word-filters'
  | 'rules'
  | 'staff-login'
  | 'theme'
  | 'rooms'
  | 'wall-manager'
  | 'profile-moments'
  | 'char-limits'
  | 'store-economy'
  | 'announcements'
  | 'smileys'
  | 'name-gifts'
  | 'bans'
  | 'gifts-events'
  | 'audit-logs';

export interface AdminActorSummary {
  memberId: number | null;
  platformUserId: number | null;
  label: string;
  roleKey: string;
  rankWeight: number;
  platformRole: 'super_admin' | 'support' | 'owner' | null;
  permissions: PermissionKey[];
  isFullOwner: boolean;
}

export interface AdminTenantSummary {
  id: number;
  slug: string;
  name: string;
  plan: string;
  maxRooms: number;
  maxOnline: number;
  maxStorageMb: number;
  logoMediaId: string | null;
}

export interface AdminRankItem {
  id: number;
  keyName: string;
  nameAr: string;
  weight: number;
  color: string;
  badgeIcon: string;
  bannerMediaId: string | null;
  bannerUrl: string | null;
  bannerPreviewUrl: string | null;
  permissionsMask: string;
  permissionsJson: PermissionKey[];
  isSystem: boolean;
  createdAt: string;
}

export interface VipStyleConfig {
  preset?: string;
  gradientFrom?: string;
  gradientTo?: string;
  glowColor?: string;
  glowIntensity?: number;
  vipBadgeText?: string;
  vipBadgeIcon?: string;
  frameStyle?: 'none' | 'gold' | 'neon' | 'royal' | 'rose';
  pinToTop?: boolean;
  decorationPrefix?: string;
  decorationSuffix?: string;
}

export interface AdminMemberItem {
  id: number;
  platformUserId: number | null;
  username: string;
  nickname: string;
  decoratedNick: string | null;
  memberNumber?: number | null;
  isGuest: boolean;
  isActive: boolean;
  rankId: number | null;
  rank: AdminRankItem | null;
  rankExpiresAt: string | null;
  nickColor: string;
  msgColor: string;
  msgBg: string | null;
  vipStyleJson: VipStyleConfig | null;
  isFeaturedVip: boolean;
  avatarMediaId: string | null;
  nameBannerMediaId: string | null;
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
  ipPrefix: string | null;
  deviceFingerprint: string | null;
  previousNicksJson: string[];
  badgesJson: string[];
  lastSeenAt: string | null;
  createdAt: string;
}

export interface AdminModeratorItem {
  memberId: number;
  username: string;
  nickname: string;
  decoratedNick: string | null;
  isActive: boolean;
  rankId: number | null;
  rank: AdminRankItem | null;
  rankExpiresAt: string | null;
  remainingDays: number | null;
  promotedAt: string;
  lastSeenAt: string | null;
  actionCounts: {
    totalActions: number;
    kicksCount: number;
    bansCount: number;
    deletesCount: number;
    mutesCount: number;
    lastActionAt: string | null;
  };
}

export interface AdminBannerItem {
  id: number;
  title: string;
  placement: 'login_top' | 'chat_top' | 'sidebar';
  mediaId: string | null;
  mediaUrl: string | null;
  adminPreviewUrl: string | null;
  linkUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}

export interface AdminWordFilterItem {
  id: number;
  pattern: string;
  normalizedPattern: string;
  matchType: 'exact' | 'substring' | 'regex';
  action: 'replace' | 'block' | 'warn' | 'mute' | 'ban';
  replacement: string;
  muteDurationMinutes: number | null;
  isActive: boolean;
  createdAt: string;
}

export interface RulesSection {
  id?: string;
  title: string;
  items: string[];
}

export interface TenantRulesDocument {
  intro: string;
  updatedNote: string;
  sections: RulesSection[];
}

export interface StaffLoginConfig {
  staffLoginTitle: string;
  staffLoginSubtitle: string;
  staffLoginShowRoster: boolean;
  staffLoginLogoMediaId: string | null;
  staffLoginLogoUrl: string | null;
  staffLoginLogoPreviewUrl: string | null;
}

export interface ThemeConfig {
  tenantName: string;
  logoMediaId: string | null;
  logoUrl: string | null;
  logoPreviewUrl: string | null;
  chatTitle: string;
  welcomeMessage: string;
  themePreset: ThemePresetKey;
  primaryColor: string;
  accentColor: string;
  bgColor: string;
  loginBgMediaId: string | null;
  loginBgUrl: string | null;
  loginBgPreviewUrl: string | null;
  allowGuests: boolean;
  allowRegistration: boolean;
  defaultRoomId: number | null;
  likeCooldownHours: number;
  likeRequirements: LikeRequirementsConfig;
}

export interface AdminRoomItem {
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
  iconPreviewUrl: string | null;
  color: string;
  onlineCount: number;
  lastActivityAt: string;
  createdAt: string;
}

export interface AdminBanItem {
  id: number;
  targetMemberId: number | null;
  targetUsernameNormalized: string | null;
  targetNicknameNormalized: string | null;
  ipPrefix: string | null;
  banFingerprint: string | null;
  banType: 'account' | 'ip' | 'device' | 'combined' | 'room_kick';
  roomId: number | null;
  reason: string | null;
  issuedByMemberId: number | null;
  issuedByPlatformUserId: number | null;
  expiresAt: string | null;
  isActive: boolean;
  liftedAt: string | null;
  liftedByMemberId: number | null;
  createdAt: string;
}

export interface AdminGiftItem {
  id: number;
  name: string;
  iconEmoji: string;
  mediaId: string | null;
  mediaUrl: string | null;
  adminPreviewUrl: string | null;
  pointsValue: number;
  animationStyle: string;
  isActive: boolean;
  createdAt: string;
}

export interface AdminEventItem {
  id: number;
  roomId: number | null;
  kind: 'quiz' | 'poll' | 'wheel' | 'kick_rival';
  title: string;
  payloadJson: Record<string, unknown>;
  status: 'active' | 'ended';
  winnerMemberId: number | null;
  createdByMemberId: number | null;
  entriesCount: number;
  endsAt: string | null;
  createdAt: string;
}

export interface AdminAuditLogItem {
  id: number;
  actorPlatformUserId: number | null;
  actorMemberId: number | null;
  actorLabel: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  reason: string | null;
  metadataJson: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminAnalyticsSummary {
  onlineMembers: number;
  stealthOnlineCount: number;
  registeredCount: number;
  guestCount: number;
  totalMembers: number;
  totalRooms: number;
  permanentRooms: number;
  tempRooms: number;
  messagesToday: number;
  messagesTotal: number;
  activeBans: number;
  activeFilters: number;
  activeBanners: number;
  storageUsedBytes: number;
  maxStorageBytes: number;
  storageByKind: Array<{ kind: string; bytes: number; count: number }>;
  topRooms: Array<{ id: number; name: string; color: string; messageCount: number; onlineCount: number }>;
  topMembers: Array<{ id: number; nickname: string; decoratedNick: string | null; likesCount: number; points: number }>;
  recentAuditLogs: AdminAuditLogItem[];
  quotas: {
    maxRooms: number;
    maxOnline: number;
    maxStorageMb: number;
  };
}
