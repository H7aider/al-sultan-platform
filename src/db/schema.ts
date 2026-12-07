import {
  bigint,
  boolean,
  char,
  customType,
  datetime,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  tinyint,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

const mediumblob = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'mediumblob';
  },
  toDriver(value: Buffer): Buffer {
    return value;
  },
  fromDriver(value: Buffer | Uint8Array): Buffer {
    return Buffer.isBuffer(value) ? value : Buffer.from(value);
  },
});

// 1. platform_users
export const platformUsers = mysqlTable(
  'platform_users',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    username: varchar('username', { length: 64 }).notNull(),
    displayName: varchar('display_name', { length: 120 }).notNull(),
    email: varchar('email', { length: 191 }),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    role: mysqlEnum('role', ['super_admin', 'support', 'owner']).notNull().default('owner'),
    profileJson: json('profile_json').$type<Record<string, unknown> | null>(),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: datetime('last_login_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_platform_users_username').on(t.username),
    uniqueIndex('uq_platform_users_email').on(t.email),
  ]
);

// 2. tenants
export const tenants = mysqlTable(
  'tenants',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    slug: varchar('slug', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    ownerUserId: bigint('owner_user_id', { mode: 'number', unsigned: true }).notNull(),
    status: mysqlEnum('status', ['active', 'suspended', 'archived']).notNull().default('active'),
    plan: varchar('plan', { length: 32 }).notNull().default('royal'),
    maxRooms: int('max_rooms').notNull().default(25),
    maxOnline: int('max_online').notNull().default(500),
    maxStorageMb: int('max_storage_mb').notNull().default(512),
    logoMediaId: char('logo_media_id', { length: 36 }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_tenants_slug').on(t.slug),
    index('idx_tenants_owner').on(t.ownerUserId, t.status),
  ]
);

// 3. tenant_settings
export const tenantSettings = mysqlTable(
  'tenant_settings',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    chatTitle: varchar('chat_title', { length: 120 }).notNull(),
    welcomeMessage: text('welcome_message'),
    themePreset: varchar('theme_preset', { length: 32 }).notNull().default('royal-dark'),
    primaryColor: varchar('primary_color', { length: 32 }).notNull().default('#d97706'),
    accentColor: varchar('accent_color', { length: 32 }).notNull().default('#6366f1'),
    bgColor: varchar('bg_color', { length: 32 }).notNull().default('#0f172a'),
    loginBgMediaId: char('login_bg_media_id', { length: 36 }),
    allowGuests: boolean('allow_guests').notNull().default(true),
    allowRegistration: boolean('allow_registration').notNull().default(true),
    defaultRoomId: bigint('default_room_id', { mode: 'number', unsigned: true }),
    rulesJson: json('rules_json').$type<Record<string, unknown> | null>(),
    staffLoginTitle: varchar('staff_login_title', { length: 120 }),
    staffLoginSubtitle: text('staff_login_subtitle'),
    staffLoginShowRoster: boolean('staff_login_show_roster').notNull().default(true),
    staffLoginLogoMediaId: char('staff_login_logo_media_id', { length: 36 }),
    likeCooldownHours: int('like_cooldown_hours').notNull().default(24),
    likeRequirementsJson: json('like_requirements_json').$type<Record<string, number> | null>(),
    wallSettingsJson: json('wall_settings_json').$type<Record<string, unknown> | null>(),
    pointsEconomyJson: json('points_economy_json').$type<Record<string, unknown> | null>(),
    loginDesignJson: json('login_design_json').$type<Record<string, unknown> | null>(),
    profileMomentsConfigJson: json('profile_moments_config_json').$type<Record<string, unknown> | null>(),
    charLimitsJson: json('char_limits_json').$type<Record<string, unknown> | null>(),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [uniqueIndex('uq_tenant_settings_tenant').on(t.tenantId)]
);

// 4. tenant_ranks
export const tenantRanks = mysqlTable(
  'tenant_ranks',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    keyName: varchar('key_name', { length: 64 }).notNull(),
    nameAr: varchar('name_ar', { length: 80 }).notNull(),
    weight: int('weight').notNull().default(10),
    color: varchar('color', { length: 32 }).notNull().default('#38bdf8'),
    badgeIcon: varchar('badge_icon', { length: 32 }).notNull().default('user'),
    bannerMediaId: char('banner_media_id', { length: 36 }),
    permissionsMask: varchar('permissions_mask', { length: 32 }).notNull().default('0'),
    permissionsJson: json('permissions_json').$type<string[] | null>(),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_tenant_ranks_key').on(t.tenantId, t.keyName),
    index('idx_tenant_ranks_weight').on(t.tenantId, t.weight),
  ]
);

// 5. tenant_members
export const tenantMembers = mysqlTable(
  'tenant_members',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    platformUserId: bigint('platform_user_id', { mode: 'number', unsigned: true }),
    username: varchar('username', { length: 64 }).notNull(),
    usernameNormalized: varchar('username_normalized', { length: 64 }).notNull(),
    nickname: varchar('nickname', { length: 120 }).notNull(),
    nicknameNormalized: varchar('nickname_normalized', { length: 120 }).notNull(),
    decoratedNick: varchar('decorated_nick', { length: 255 }),
    passwordHash: varchar('password_hash', { length: 255 }),
    isGuest: boolean('is_guest').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    rankId: bigint('rank_id', { mode: 'number', unsigned: true }),
    rankExpiresAt: datetime('rank_expires_at', { fsp: 3, mode: 'date' }),
    nickColor: varchar('nick_color', { length: 32 }).notNull().default('#ffffff'),
    msgColor: varchar('msg_color', { length: 32 }).notNull().default('#e2e8f0'),
    msgBg: varchar('msg_bg', { length: 32 }),
    rowBgColor: varchar('row_bg_color', { length: 32 }),
    nickGradient: varchar('nick_gradient', { length: 32 }),
    fontFamily: varchar('font_family', { length: 40 }).notNull().default('cairo'),
    fontSize: tinyint('font_size', { unsigned: true }).notNull().default(14),
    vipStyleJson: json('vip_style_json').$type<Record<string, unknown> | null>(),
    isFeaturedVip: boolean('is_featured_vip').notNull().default(false),
    avatarMediaId: char('avatar_media_id', { length: 36 }),
    coverMediaId: char('cover_media_id', { length: 36 }),
    nameBannerMediaId: char('name_banner_media_id', { length: 36 }),
    activeNameGiftId: bigint('active_name_gift_id', { mode: 'number', unsigned: true }),
    memberNumber: int('member_number', { unsigned: true }),
    statusBio: varchar('status_bio', { length: 255 }),
    country: varchar('country', { length: 64 }).notNull().default('SA'),
    likesCount: int('likes_count').notNull().default(0),
    points: int('points').notNull().default(0),
    ratingSum: int('rating_sum').notNull().default(0),
    ratingCount: int('rating_count').notNull().default(0),
    pmDisabled: boolean('pm_disabled').notNull().default(false),
    alertsDisabled: boolean('alerts_disabled').notNull().default(false),
    isAway: boolean('is_away').notNull().default(false),
    awaySinceAt: datetime('away_since_at', { fsp: 3, mode: 'date' }),
    isRoomless: boolean('is_roomless').notNull().default(false),
    isMutedUntil: datetime('is_muted_until', { fsp: 3, mode: 'date' }),
    isWatched: boolean('is_watched').notNull().default(false),
    isStealth: boolean('is_stealth').notNull().default(false),
    currentRoomId: bigint('current_room_id', { mode: 'number', unsigned: true }),
    lastIpHash: varchar('last_ip_hash', { length: 64 }),
    deviceFingerprint: varchar('device_fingerprint', { length: 128 }),
    previousNicksJson: json('previous_nicks_json').$type<string[] | null>(),
    badgesJson: json('badges_json').$type<string[] | null>(),
    lastDailyRewardAt: datetime('last_daily_reward_at', { fsp: 3, mode: 'date' }),
    lastActivityAt: datetime('last_activity_at', { fsp: 3, mode: 'date' }),
    lastSeenAt: datetime('last_seen_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_tenant_members_user').on(t.tenantId, t.usernameNormalized),
    index('idx_tenant_members_nick').on(t.tenantId, t.nicknameNormalized),
    index('idx_tenant_members_number').on(t.tenantId, t.memberNumber),
    index('idx_tenant_members_platform').on(t.tenantId, t.platformUserId),
    index('idx_tenant_members_online').on(t.tenantId, t.lastSeenAt),
    index('idx_tenant_members_room').on(t.tenantId, t.currentRoomId),
    index('idx_tenant_members_fp').on(t.tenantId, t.deviceFingerprint),
    index('idx_tenant_members_ip').on(t.tenantId, t.lastIpHash),
  ]
);

// 6. tenant_sessions
export const tenantSessions = mysqlTable(
  'tenant_sessions',
  {
    id: char('id', { length: 36 }).primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    memberId: bigint('member_id', { mode: 'number', unsigned: true }).notNull(),
    platformUserId: bigint('platform_user_id', { mode: 'number', unsigned: true }),
    nicknameSnapshot: varchar('nickname_snapshot', { length: 120 }).notNull(),
    ipHash: varchar('ip_hash', { length: 64 }),
    deviceFingerprint: varchar('device_fingerprint', { length: 128 }),
    userAgent: varchar('user_agent', { length: 255 }),
    isStealth: boolean('is_stealth').notNull().default(false),
    isRevoked: boolean('is_revoked').notNull().default(false),
    expiresAt: datetime('expires_at', { fsp: 3, mode: 'date' }).notNull(),
    lastActiveAt: datetime('last_active_at', { fsp: 3, mode: 'date' }).notNull(),
    closingAt: datetime('closing_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_tenant_sessions_member').on(t.tenantId, t.memberId, t.isRevoked),
    index('idx_tenant_sessions_fp').on(t.tenantId, t.deviceFingerprint),
    index('idx_tenant_sessions_ip').on(t.tenantId, t.ipHash),
    index('idx_tenant_sessions_exp').on(t.tenantId, t.expiresAt),
  ]
);

// 7. rooms
export const rooms = mysqlTable(
  'rooms',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    description: varchar('description', { length: 255 }),
    welcomeMessage: text('welcome_message'),
    passwordHash: varchar('password_hash', { length: 255 }),
    isPasswordProtected: boolean('is_password_protected').notNull().default(false),
    minLikes: int('min_likes').notNull().default(0),
    maxUsers: int('max_users').notNull().default(50),
    voiceEnabled: boolean('voice_enabled').notNull().default(true),
    maxMics: tinyint('max_mics', { unsigned: true }).notNull().default(5),
    micMinLikes: int('mic_min_likes').notNull().default(0),
    isTemporary: boolean('is_temporary').notNull().default(false),
    isFrozen: boolean('is_frozen').notNull().default(false),
    slowModeSeconds: int('slow_mode_seconds').notNull().default(0),
    clearedBeforeMessageId: bigint('cleared_before_message_id', { mode: 'number', unsigned: true }).notNull().default(0),
    isDefault: boolean('is_default').notNull().default(false),
    iconMediaId: char('icon_media_id', { length: 36 }),
    color: varchar('color', { length: 32 }).notNull().default('#d97706'),
    ambianceEffect: varchar('ambiance_effect', { length: 32 }),
    spotlightText: varchar('spotlight_text', { length: 255 }),
    createdByMemberId: bigint('created_by_member_id', { mode: 'number', unsigned: true }),
    lastActivityAt: datetime('last_activity_at', { fsp: 3, mode: 'date' }).notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_rooms_tenant').on(t.tenantId, t.isTemporary, t.isDefault),
    index('idx_rooms_activity').on(t.tenantId, t.lastActivityAt),
  ]
);

// 8. messages
export const messages = mysqlTable(
  'messages',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }).notNull(),
    senderMemberId: bigint('sender_member_id', { mode: 'number', unsigned: true }).notNull(),
    senderNickSnapshot: varchar('sender_nick_snapshot', { length: 120 }).notNull(),
    senderRankSnapshot: varchar('sender_rank_snapshot', { length: 80 }),
    senderColorSnapshot: varchar('sender_color_snapshot', { length: 32 }),
    senderFontSnapshot: varchar('sender_font_snapshot', { length: 40 }),
    platformBadge: varchar('platform_badge', { length: 32 }),
    kind: mysqlEnum('kind', [
      'text',
      'image',
      'system',
      'gift',
      'quiz',
      'poll',
      'announcement',
    ])
      .notNull()
      .default('text'),
    content: text('content').notNull(),
    mediaId: char('media_id', { length: 36 }),
    replyToMessageId: bigint('reply_to_message_id', { mode: 'number', unsigned: true }),
    whisperTargetMemberId: bigint('whisper_target_member_id', { mode: 'number', unsigned: true }),
    mentionsJson: json('mentions_json').$type<string[] | null>(),
    metadataJson: json('metadata_json').$type<Record<string, unknown> | null>(),
    reactionsJson: json('reactions_json').$type<Record<string, number[]> | null>(),
    isDeleted: boolean('is_deleted').notNull().default(false),
    deletedByMemberId: bigint('deleted_by_member_id', { mode: 'number', unsigned: true }),
    editedAt: datetime('edited_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_messages_sync').on(t.tenantId, t.roomId, t.id),
    index('idx_messages_sender').on(t.tenantId, t.senderMemberId, t.id),
  ]
);

// 9. private_messages
export const privateMessages = mysqlTable(
  'private_messages',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    fromMemberId: bigint('from_member_id', { mode: 'number', unsigned: true }).notNull(),
    toMemberId: bigint('to_member_id', { mode: 'number', unsigned: true }).notNull(),
    kind: mysqlEnum('kind', ['text', 'image', 'gift', 'warning']).notNull().default('text'),
    content: text('content').notNull(),
    mediaId: char('media_id', { length: 36 }),
    isForcedOverride: boolean('is_forced_override').notNull().default(false),
    isRead: boolean('is_read').notNull().default(false),
    isDeleted: boolean('is_deleted').notNull().default(false),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_pm_to_sync').on(t.tenantId, t.toMemberId, t.id),
    index('idx_pm_from_sync').on(t.tenantId, t.fromMemberId, t.id),
    index('idx_pm_pair').on(t.tenantId, t.fromMemberId, t.toMemberId, t.id),
  ]
);

// 10. webrtc_signals
export const webrtcSignals = mysqlTable(
  'webrtc_signals',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    callId: char('call_id', { length: 36 }).notNull(),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }),
    fromMemberId: bigint('from_member_id', { mode: 'number', unsigned: true }).notNull(),
    toMemberId: bigint('to_member_id', { mode: 'number', unsigned: true }).notNull(),
    callMode: mysqlEnum('call_mode', ['audio', 'video', 'mic', 'watch']).notNull().default('audio'),
    signalType: mysqlEnum('signal_type', [
      'ring',
      'offer',
      'answer',
      'ice',
      'accept',
      'reject',
      'hangup',
    ]).notNull(),
    payloadJson: json('payload_json').$type<Record<string, unknown>>().notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_webrtc_to_sync').on(t.tenantId, t.toMemberId, t.id),
    index('idx_webrtc_created').on(t.tenantId, t.createdAt),
  ]
);

// 11. wall_posts
export const wallPosts = mysqlTable(
  'wall_posts',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    authorMemberId: bigint('author_member_id', { mode: 'number', unsigned: true }).notNull(),
    content: text('content').notNull(),
    mediaId: char('media_id', { length: 36 }),
    youtubeUrl: varchar('youtube_url', { length: 255 }),
    likesCount: int('likes_count').notNull().default(0),
    likedByJson: json('liked_by_json').$type<number[] | null>(),
    commentsCount: int('comments_count').notNull().default(0),
    isPinned: boolean('is_pinned').notNull().default(false),
    isDeleted: boolean('is_deleted').notNull().default(false),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_wall_posts_feed').on(t.tenantId, t.isDeleted, t.id),
    index('idx_wall_posts_author').on(t.tenantId, t.authorMemberId, t.createdAt),
  ]
);

// 12. wall_comments
export const wallComments = mysqlTable(
  'wall_comments',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    postId: bigint('post_id', { mode: 'number', unsigned: true }).notNull(),
    authorMemberId: bigint('author_member_id', { mode: 'number', unsigned: true }).notNull(),
    content: text('content').notNull(),
    isDeleted: boolean('is_deleted').notNull().default(false),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_wall_comments_post').on(t.tenantId, t.postId, t.id)]
);

// 13. bans
export const bans = mysqlTable(
  'bans',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    targetMemberId: bigint('target_member_id', { mode: 'number', unsigned: true }),
    targetUsernameNormalized: varchar('target_username_normalized', { length: 64 }),
    targetNicknameNormalized: varchar('target_nickname_normalized', { length: 120 }),
    banIpHash: varchar('ban_ip_hash', { length: 64 }),
    banFingerprint: varchar('ban_fingerprint', { length: 128 }),
    banType: mysqlEnum('ban_type', ['account', 'ip', 'device', 'combined', 'room_kick'])
      .notNull()
      .default('account'),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }),
    reason: varchar('reason', { length: 255 }),
    issuedByMemberId: bigint('issued_by_member_id', { mode: 'number', unsigned: true }),
    issuedByPlatformUserId: bigint('issued_by_platform_user_id', { mode: 'number', unsigned: true }),
    expiresAt: datetime('expires_at', { fsp: 3, mode: 'date' }),
    isActive: boolean('is_active').notNull().default(true),
    liftedAt: datetime('lifted_at', { fsp: 3, mode: 'date' }),
    liftedByMemberId: bigint('lifted_by_member_id', { mode: 'number', unsigned: true }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_bans_member').on(t.tenantId, t.targetMemberId, t.isActive),
    index('idx_bans_ip').on(t.tenantId, t.banIpHash, t.isActive),
    index('idx_bans_fp').on(t.tenantId, t.banFingerprint, t.isActive),
    index('idx_bans_nick').on(t.tenantId, t.targetNicknameNormalized, t.isActive),
    index('idx_bans_user').on(t.tenantId, t.targetUsernameNormalized, t.isActive),
  ]
);

// 14. word_filters
export const wordFilters = mysqlTable(
  'word_filters',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    pattern: varchar('pattern', { length: 191 }).notNull(),
    normalizedPattern: varchar('normalized_pattern', { length: 191 }).notNull(),
    matchType: mysqlEnum('match_type', ['exact', 'substring', 'regex'])
      .notNull()
      .default('substring'),
    action: mysqlEnum('action', ['replace', 'block', 'warn', 'mute', 'ban'])
      .notNull()
      .default('replace'),
    replacement: varchar('replacement', { length: 64 }).notNull().default('***'),
    muteDurationMinutes: int('mute_duration_minutes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_word_filters_tenant').on(t.tenantId, t.isActive)]
);

// 15. banners
export const banners = mysqlTable(
  'banners',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    title: varchar('title', { length: 120 }).notNull(),
    placement: mysqlEnum('placement', ['login_top', 'chat_top', 'sidebar'])
      .notNull()
      .default('login_top'),
    mediaId: char('media_id', { length: 36 }),
    linkUrl: varchar('link_url', { length: 255 }),
    sortOrder: int('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    startsAt: datetime('starts_at', { fsp: 3, mode: 'date' }),
    endsAt: datetime('ends_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_banners_tenant').on(t.tenantId, t.placement, t.isActive, t.sortOrder)]
);

// 16. gifts
export const gifts = mysqlTable(
  'gifts',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    iconEmoji: varchar('icon_emoji', { length: 32 }).notNull().default('🎁'),
    mediaId: char('media_id', { length: 36 }),
    pointsValue: int('points_value').notNull().default(10),
    animationStyle: varchar('animation_style', { length: 32 }).notNull().default('sparkle'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_gifts_tenant').on(t.tenantId, t.isActive)]
);

// 17. gift_transactions
export const giftTransactions = mysqlTable(
  'gift_transactions',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    giftId: bigint('gift_id', { mode: 'number', unsigned: true }).notNull(),
    senderMemberId: bigint('sender_member_id', { mode: 'number', unsigned: true }).notNull(),
    receiverMemberId: bigint('receiver_member_id', { mode: 'number', unsigned: true }).notNull(),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }),
    note: varchar('note', { length: 255 }),
    pointsAwarded: int('points_awarded').notNull().default(0),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_gift_tx_receiver').on(t.tenantId, t.receiverMemberId, t.createdAt),
    index('idx_gift_tx_tenant').on(t.tenantId, t.createdAt),
  ]
);

// 18. user_ratings
export const userRatings = mysqlTable(
  'user_ratings',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    raterMemberId: bigint('rater_member_id', { mode: 'number', unsigned: true }).notNull(),
    targetMemberId: bigint('target_member_id', { mode: 'number', unsigned: true }).notNull(),
    stars: tinyint('stars', { unsigned: true }).notNull(),
    reviewText: varchar('review_text', { length: 255 }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_user_ratings_pair').on(t.tenantId, t.raterMemberId, t.targetMemberId),
    index('idx_user_ratings_target').on(t.tenantId, t.targetMemberId),
  ]
);

// 19. events
export const events = mysqlTable(
  'events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }),
    kind: mysqlEnum('kind', ['quiz', 'poll', 'wheel', 'kick_rival']).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    payloadJson: json('payload_json').$type<Record<string, unknown>>().notNull(),
    status: mysqlEnum('status', ['active', 'ended']).notNull().default('active'),
    winnerMemberId: bigint('winner_member_id', { mode: 'number', unsigned: true }),
    createdByMemberId: bigint('created_by_member_id', { mode: 'number', unsigned: true }),
    endsAt: datetime('ends_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_events_active').on(t.tenantId, t.roomId, t.status, t.id)]
);

// 20. event_entries
export const eventEntries = mysqlTable(
  'event_entries',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    eventId: bigint('event_id', { mode: 'number', unsigned: true }).notNull(),
    memberId: bigint('member_id', { mode: 'number', unsigned: true }).notNull(),
    answerValue: varchar('answer_value', { length: 255 }).notNull(),
    isCorrect: boolean('is_correct').notNull().default(false),
    pointsEarned: int('points_earned').notNull().default(0),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_event_entries_member').on(t.tenantId, t.eventId, t.memberId),
    index('idx_event_entries_event').on(t.tenantId, t.eventId, t.id),
  ]
);

// 21. tenant_media
export const tenantMedia = mysqlTable(
  'tenant_media',
  {
    id: char('id', { length: 36 }).primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    uploaderMemberId: bigint('uploader_member_id', { mode: 'number', unsigned: true }),
    kind: mysqlEnum('kind', [
      'avatar',
      'cover',
      'banner',
      'chat',
      'wall',
      'room',
      'logo',
      'gift',
      'smiley',
      'announcement',
      'moment',
    ]).notNull(),
    mimeType: varchar('mime_type', { length: 64 }).notNull(),
    sizeBytes: int('size_bytes').notNull(),
    data: mediumblob('data').notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_tenant_media_tenant').on(t.tenantId, t.kind, t.createdAt)]
);

// 22. audit_logs (tenant_id nullable for platform-wide audit events)
export const auditLogs = mysqlTable(
  'audit_logs',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }),
    actorPlatformUserId: bigint('actor_platform_user_id', { mode: 'number', unsigned: true }),
    actorMemberId: bigint('actor_member_id', { mode: 'number', unsigned: true }),
    actorLabel: varchar('actor_label', { length: 120 }).notNull(),
    action: varchar('action', { length: 64 }).notNull(),
    targetType: varchar('target_type', { length: 64 }),
    targetId: varchar('target_id', { length: 64 }),
    targetLabel: varchar('target_label', { length: 120 }),
    reason: varchar('reason', { length: 255 }),
    metadataJson: json('metadata_json').$type<Record<string, unknown> | null>(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_audit_tenant').on(t.tenantId, t.id),
    index('idx_audit_actor').on(t.tenantId, t.actorMemberId, t.id),
  ]
);

// 23. watch_logs
export const watchLogs = mysqlTable(
  'watch_logs',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    targetMemberId: bigint('target_member_id', { mode: 'number', unsigned: true }).notNull(),
    watcherMemberId: bigint('watcher_member_id', { mode: 'number', unsigned: true }),
    eventType: varchar('event_type', { length: 64 }).notNull(),
    summary: varchar('summary', { length: 255 }).notNull(),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_watch_logs_target').on(t.tenantId, t.targetMemberId, t.id),
    index('idx_watch_logs_tenant').on(t.tenantId, t.id),
  ]
);

// 24. room_mics
export const roomMics = mysqlTable(
  'room_mics',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }).notNull(),
    slotIndex: tinyint('slot_index', { unsigned: true }).notNull(),
    holderMemberId: bigint('holder_member_id', { mode: 'number', unsigned: true }),
    isMutedByMod: boolean('is_muted_by_mod').notNull().default(false),
    isSpeaking: boolean('is_speaking').notNull().default(false),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [uniqueIndex('uq_room_mics_slot').on(t.tenantId, t.roomId, t.slotIndex)]
);

// 25. member_ignores
export const memberIgnores = mysqlTable(
  'member_ignores',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    memberId: bigint('member_id', { mode: 'number', unsigned: true }).notNull(),
    ignoredMemberId: bigint('ignored_member_id', { mode: 'number', unsigned: true }).notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [uniqueIndex('uq_member_ignores_pair').on(t.tenantId, t.memberId, t.ignoredMemberId)]
);

// 26. member_likes
export const memberLikes = mysqlTable(
  'member_likes',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    likerMemberId: bigint('liker_member_id', { mode: 'number', unsigned: true }).notNull(),
    targetMemberId: bigint('target_member_id', { mode: 'number', unsigned: true }).notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_member_likes_pair').on(
      t.tenantId,
      t.likerMemberId,
      t.targetMemberId,
      t.createdAt
    ),
  ]
);

// 27. member_alerts
export const memberAlerts = mysqlTable(
  'member_alerts',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    fromMemberId: bigint('from_member_id', { mode: 'number', unsigned: true }),
    toMemberId: bigint('to_member_id', { mode: 'number', unsigned: true }).notNull(),
    isOfficialWarning: boolean('is_official_warning').notNull().default(false),
    message: varchar('message', { length: 255 }).notNull(),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_member_alerts_sync').on(t.tenantId, t.toMemberId, t.id)]
);

// 28. announcements
export const announcements = mysqlTable(
  'announcements',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    senderMemberId: bigint('sender_member_id', { mode: 'number', unsigned: true }),
    senderLabel: varchar('sender_label', { length: 120 }).notNull(),
    message: text('message').notNull(),
    supersOnly: boolean('supers_only').notNull().default(false),
    expiresAt: datetime('expires_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_announcements_sync').on(t.tenantId, t.id)]
);

// 29. wall_posts_temp_archive (stores overflow wall posts beyond the active 50-post cap)
export const wallPostsTempArchive = mysqlTable(
  'wall_posts_temp_archive',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    originalPostId: bigint('original_post_id', { mode: 'number', unsigned: true }).notNull(),
    authorMemberId: bigint('author_member_id', { mode: 'number', unsigned: true }).notNull(),
    content: text('content').notNull(),
    mediaId: char('media_id', { length: 36 }),
    youtubeUrl: varchar('youtube_url', { length: 255 }),
    likesCount: int('likes_count').notNull().default(0),
    commentsCount: int('comments_count').notNull().default(0),
    originalCreatedAt: datetime('original_created_at', { fsp: 3, mode: 'date' }).notNull(),
    archivedAt: datetime('archived_at', { fsp: 3, mode: 'date' }).notNull(),
    expiresAt: datetime('expires_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_wall_archive_tenant').on(t.tenantId, t.archivedAt),
    index('idx_wall_archive_expires').on(t.tenantId, t.expiresAt),
  ]
);

// 30. member_stories (24h ephemeral stories for ranks with POST_STORY permission)
export const memberStories = mysqlTable(
  'member_stories',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    memberId: bigint('member_id', { mode: 'number', unsigned: true }).notNull(),
    caption: varchar('caption', { length: 280 }).notNull().default(''),
    mediaId: char('media_id', { length: 36 }),
    bgGradient: varchar('bg_gradient', { length: 64 }).notNull().default('from-amber-600 to-rose-700'),
    viewsJson: json('views_json').$type<number[] | null>(),
    expiresAt: datetime('expires_at', { fsp: 3, mode: 'date' }).notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_member_stories_tenant').on(t.tenantId, t.expiresAt, t.id),
    index('idx_member_stories_member').on(t.tenantId, t.memberId, t.id),
  ]
);

// 31. scheduled_announcements (periodic repeating chat broadcasts configured in admin panel)
export const scheduledAnnouncements = mysqlTable(
  'scheduled_announcements',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    title: varchar('title', { length: 100 }).notNull(),
    content: text('content').notNull(),
    titleColor: varchar('title_color', { length: 32 }).notNull().default('#dc2626'),
    textColor: varchar('text_color', { length: 32 }).notNull().default('#111827'),
    bgColor: varchar('bg_color', { length: 32 }).notNull().default('#fffbeb'),
    avatarMediaId: char('avatar_media_id', { length: 36 }),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }),
    intervalMinutes: int('interval_minutes').notNull().default(10),
    isActive: boolean('is_active').notNull().default(true),
    lastSentAt: datetime('last_sent_at', { fsp: 3, mode: 'date' }),
    createdByMemberId: bigint('created_by_member_id', { mode: 'number', unsigned: true }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_sched_ann_tenant').on(t.tenantId, t.isActive, t.lastSentAt)]
);

// 32. tenant_smileys (built-in iOS/Telegram animated starter pack + admin uploaded/URL custom smileys)
export const tenantSmileys = mysqlTable(
  'tenant_smileys',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    code: varchar('code', { length: 32 }).notNull(),
    label: varchar('label', { length: 80 }).notNull(),
    mediaId: char('media_id', { length: 36 }),
    imageUrl: varchar('image_url', { length: 500 }),
    category: varchar('category', { length: 32 }).notNull().default('ios'),
    sortOrder: int('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_tenant_smileys_code').on(t.tenantId, t.code),
    index('idx_tenant_smileys_tenant').on(t.tenantId, t.isActive, t.sortOrder),
  ]
);

// 33. watch_sessions (synced Watch & Listen Party for public rooms & private chats)
export const watchSessions = mysqlTable(
  'watch_sessions',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    scopeType: mysqlEnum('scope_type', ['room', 'pm']).notNull().default('room'),
    roomId: bigint('room_id', { mode: 'number', unsigned: true }),
    peerMemberId: bigint('peer_member_id', { mode: 'number', unsigned: true }),
    hostMemberId: bigint('host_member_id', { mode: 'number', unsigned: true }).notNull(),
    hostNickSnapshot: varchar('host_nick_snapshot', { length: 120 }).notNull(),
    coHostMemberId: bigint('co_host_member_id', { mode: 'number', unsigned: true }),
    coHostNickSnapshot: varchar('co_host_nick_snapshot', { length: 120 }),
    mode: mysqlEnum('mode', ['url', 'webrtc_tab', 'local_file', 'cloud_relay', 'livekit'])
      .notNull()
      .default('url'),
    embedType: mysqlEnum('embed_type', [
      'youtube',
      'video',
      'embed',
      'live_tab',
      'live_file',
      'cloud_relay',
      'livekit',
    ])
      .notNull()
      .default('youtube'),
    mediaUrl: varchar('media_url', { length: 1000 }),
    mediaTitle: varchar('media_title', { length: 180 }).notNull().default('جلسة مشاهدة مشتركة'),
    mediaSummary: varchar('media_summary', { length: 240 }),
    accessCode: varchar('access_code', { length: 32 }),
    relayMimeType: varchar('relay_mime_type', { length: 96 }),
    relayDelaySec: int('relay_delay_sec').notNull().default(20),
    relayQuality: varchar('relay_quality', { length: 16 }).notNull().default('480p'),
    relayLatestSeq: int('relay_latest_seq').notNull().default(-1),
    isPlaying: boolean('is_playing').notNull().default(true),
    playbackSec: int('playback_sec').notNull().default(0),
    playbackUpdatedAt: datetime('playback_updated_at', { fsp: 3, mode: 'date' }).notNull(),
    reactionsJson: json('reactions_json').$type<
      Array<{ id: string; emoji: string; nick: string; ts: number }> | null
    >(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_watch_sessions_room').on(t.tenantId, t.scopeType, t.roomId, t.isActive),
    index('idx_watch_sessions_pm').on(t.tenantId, t.scopeType, t.hostMemberId, t.peerMemberId, t.isActive),
  ]
);

// 34. member_streaks (smart daily check-in streak + daily missions tracker)
export const memberStreaks = mysqlTable(
  'member_streaks',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    memberId: bigint('member_id', { mode: 'number', unsigned: true }).notNull(),
    currentStreak: int('current_streak').notNull().default(0),
    longestStreak: int('longest_streak').notNull().default(0),
    lastCheckinDate: varchar('last_checkin_date', { length: 16 }), // YYYY-MM-DD (UTC+3 / server date)
    missionsDate: varchar('missions_date', { length: 16 }),
    dailyMessagesCount: int('daily_messages_count').notNull().default(0),
    dailyLikesGiven: int('daily_likes_given').notNull().default(0),
    dailyWallPosts: int('daily_wall_posts').notNull().default(0),
    claimedMissionsJson: json('claimed_missions_json').$type<string[] | null>(),
    dailyLikesBought: int('daily_likes_bought').notNull().default(0),
    likesBoughtDate: varchar('likes_bought_date', { length: 16 }),
    lastHonorRewardDate: varchar('last_honor_reward_date', { length: 16 }),
    updatedAt: datetime('updated_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [uniqueIndex('uq_member_streaks_member').on(t.tenantId, t.memberId)]
);

// 35. store_items (admin-customizable points rewards store catalog)
export const storeItems = mysqlTable(
  'store_items',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    keyName: varchar('key_name', { length: 64 }).notNull(),
    nameAr: varchar('name_ar', { length: 100 }).notNull(),
    descriptionAr: varchar('description_ar', { length: 255 }).notNull().default(''),
    iconEmoji: varchar('icon_emoji', { length: 16 }).notNull().default('✨'),
    effectType: varchar('effect_type', { length: 32 }).notNull(),
    effectValue: varchar('effect_value', { length: 64 }).notNull(),
    pricePoints: int('price_points').notNull().default(50),
    durationHours: int('duration_hours').notNull().default(24),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: int('sort_order').notNull().default(0),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_store_items_key').on(t.tenantId, t.keyName),
    index('idx_store_items_tenant').on(t.tenantId, t.isActive, t.sortOrder),
  ]
);

// 36. member_purchases (active & historical store perk purchases)
export const memberPurchases = mysqlTable(
  'member_purchases',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    memberId: bigint('member_id', { mode: 'number', unsigned: true }).notNull(),
    itemId: bigint('item_id', { mode: 'number', unsigned: true }).notNull(),
    itemNameSnapshot: varchar('item_name_snapshot', { length: 100 }).notNull(),
    effectType: varchar('effect_type', { length: 32 }).notNull(),
    effectValue: varchar('effect_value', { length: 64 }).notNull(),
    pricePaid: int('price_paid').notNull().default(0),
    expiresAt: datetime('expires_at', { fsp: 3, mode: 'date' }),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    index('idx_member_purchases_member').on(t.tenantId, t.memberId, t.expiresAt),
  ]
);

// 37. watch_stream_chunks (rolling temporary cloud relay buffer for cross-ISP/cross-country broadcasts)
export const watchStreamChunks = mysqlTable(
  'watch_stream_chunks',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    sessionId: bigint('session_id', { mode: 'number', unsigned: true }).notNull(),
    seq: int('seq').notNull(),
    mimeType: varchar('mime_type', { length: 96 }).notNull().default('video/webm;codecs=vp8,opus'),
    durationMs: int('duration_ms').notNull().default(4000),
    sizeBytes: int('size_bytes').notNull(),
    data: mediumblob('data').notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_watch_chunks_seq').on(t.tenantId, t.sessionId, t.seq),
    index('idx_watch_chunks_cleanup').on(t.createdAt),
  ]
);

// 38. tenant_name_gifts (custom/animated icons uploaded by admin and awarded in front of member names)
export const tenantNameGifts = mysqlTable(
  'tenant_name_gifts',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    mediaId: char('media_id', { length: 36 }),
    imageUrl: varchar('image_url', { length: 500 }),
    category: varchar('category', { length: 32 }).notNull().default('classic'),
    pricePoints: int('price_points').notNull().default(0),
    builtInKey: varchar('built_in_key', { length: 64 }),
    sortOrder: int('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_tenant_name_gifts_tenant').on(t.tenantId, t.isActive, t.sortOrder)]
);

// 39. member_moments (profile social moments: photo/video + caption)
export const memberMoments = mysqlTable(
  'member_moments',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    authorMemberId: bigint('author_member_id', { mode: 'number', unsigned: true }).notNull(),
    caption: text('caption'),
    mediaId: char('media_id', { length: 36 }),
    mediaType: mysqlEnum('media_type', ['image', 'video']),
    likesCount: int('likes_count').notNull().default(0),
    commentsCount: int('comments_count').notNull().default(0),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_member_moments_author').on(t.tenantId, t.authorMemberId, t.id)]
);

// 40. member_moment_likes
export const memberMomentLikes = mysqlTable(
  'member_moment_likes',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    momentId: bigint('moment_id', { mode: 'number', unsigned: true }).notNull(),
    memberId: bigint('member_id', { mode: 'number', unsigned: true }).notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_moment_likes_pair').on(t.momentId, t.memberId),
    index('idx_moment_likes_tenant').on(t.tenantId, t.momentId),
  ]
);

// 41. member_moment_comments
export const memberMomentComments = mysqlTable(
  'member_moment_comments',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    momentId: bigint('moment_id', { mode: 'number', unsigned: true }).notNull(),
    authorMemberId: bigint('author_member_id', { mode: 'number', unsigned: true }).notNull(),
    content: varchar('content', { length: 500 }).notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [index('idx_moment_comments_moment').on(t.tenantId, t.momentId, t.id)]
);

// 42. member_moment_blocks (per-member privacy block for Moments & Gallery)
export const memberMomentBlocks = mysqlTable(
  'member_moment_blocks',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    tenantId: bigint('tenant_id', { mode: 'number', unsigned: true }).notNull(),
    ownerMemberId: bigint('owner_member_id', { mode: 'number', unsigned: true }).notNull(),
    blockedMemberId: bigint('blocked_member_id', { mode: 'number', unsigned: true }).notNull(),
    createdAt: datetime('created_at', { fsp: 3, mode: 'date' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_moment_blocks_pair').on(t.tenantId, t.ownerMemberId, t.blockedMemberId),
  ]
);

export const schema = {
  platformUsers,
  tenants,
  tenantSettings,
  tenantRanks,
  tenantMembers,
  tenantSessions,
  rooms,
  messages,
  privateMessages,
  webrtcSignals,
  wallPosts,
  wallComments,
  bans,
  wordFilters,
  banners,
  gifts,
  giftTransactions,
  userRatings,
  events,
  eventEntries,
  tenantMedia,
  auditLogs,
  watchLogs,
  roomMics,
  memberIgnores,
  memberLikes,
  memberAlerts,
  announcements,
  wallPostsTempArchive,
  memberStories,
  scheduledAnnouncements,
  tenantSmileys,
  tenantNameGifts,
  watchSessions,
  memberStreaks,
  storeItems,
  memberPurchases,
  watchStreamChunks,
  memberMoments,
  memberMomentLikes,
  memberMomentComments,
  memberMomentBlocks,
};
