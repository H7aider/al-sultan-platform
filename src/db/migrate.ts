import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';

const envLocalPath = path.resolve(process.cwd(), '.env.local');
if (!process.env.TIDB_HOST && fs.existsSync(envLocalPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envLocalPath);
}

const EXPECTED_TABLES = [
  'platform_users',
  'tenants',
  'tenant_settings',
  'tenant_ranks',
  'tenant_members',
  'tenant_sessions',
  'rooms',
  'messages',
  'private_messages',
  'webrtc_signals',
  'wall_posts',
  'wall_comments',
  'bans',
  'word_filters',
  'banners',
  'gifts',
  'gift_transactions',
  'user_ratings',
  'events',
  'event_entries',
  'tenant_media',
  'audit_logs',
  'watch_logs',
  'room_mics',
  'member_ignores',
  'member_likes',
  'member_alerts',
  'announcements',
  'wall_posts_temp_archive',
  'member_stories',
  'scheduled_announcements',
  'tenant_smileys',
  'watch_sessions',
  'member_streaks',
  'store_items',
  'member_purchases',
  'watch_stream_chunks',
  'tenant_name_gifts',
  'member_moments',
  'member_moment_likes',
  'member_moment_comments',
  'member_moment_blocks',
] as const;

const TABLE_DDLS: string[] = [
  `CREATE TABLE IF NOT EXISTS \`platform_users\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`username\` VARCHAR(64) NOT NULL,
    \`display_name\` VARCHAR(120) NOT NULL,
    \`email\` VARCHAR(191) NULL,
    \`password_hash\` VARCHAR(255) NOT NULL,
    \`role\` ENUM('super_admin','support','owner') NOT NULL DEFAULT 'owner',
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`last_login_at\` DATETIME(3) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    \`updated_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_platform_users_username\` (\`username\`),
    UNIQUE KEY \`uq_platform_users_email\` (\`email\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenants\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`slug\` VARCHAR(64) NOT NULL,
    \`name\` VARCHAR(120) NOT NULL,
    \`owner_user_id\` BIGINT UNSIGNED NOT NULL,
    \`status\` ENUM('active','suspended','archived') NOT NULL DEFAULT 'active',
    \`plan\` VARCHAR(32) NOT NULL DEFAULT 'royal',
    \`max_rooms\` INT NOT NULL DEFAULT 25,
    \`max_online\` INT NOT NULL DEFAULT 500,
    \`max_storage_mb\` INT NOT NULL DEFAULT 512,
    \`logo_media_id\` CHAR(36) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    \`updated_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_tenants_slug\` (\`slug\`),
    KEY \`idx_tenants_owner\` (\`owner_user_id\`, \`status\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenant_settings\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`chat_title\` VARCHAR(120) NOT NULL,
    \`welcome_message\` TEXT NULL,
    \`theme_preset\` VARCHAR(32) NOT NULL DEFAULT 'royal-dark',
    \`primary_color\` VARCHAR(32) NOT NULL DEFAULT '#d97706',
    \`accent_color\` VARCHAR(32) NOT NULL DEFAULT '#6366f1',
    \`bg_color\` VARCHAR(32) NOT NULL DEFAULT '#0f172a',
    \`login_bg_media_id\` CHAR(36) NULL,
    \`allow_guests\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`allow_registration\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`default_room_id\` BIGINT UNSIGNED NULL,
    \`rules_json\` JSON NULL,
    \`staff_login_title\` VARCHAR(120) NULL,
    \`staff_login_subtitle\` TEXT NULL,
    \`staff_login_show_roster\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`staff_login_logo_media_id\` CHAR(36) NULL,
    \`like_cooldown_hours\` INT NOT NULL DEFAULT 24,
    \`updated_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_tenant_settings_tenant\` (\`tenant_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenant_ranks\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`key_name\` VARCHAR(64) NOT NULL,
    \`name_ar\` VARCHAR(80) NOT NULL,
    \`weight\` INT NOT NULL DEFAULT 10,
    \`color\` VARCHAR(32) NOT NULL DEFAULT '#38bdf8',
    \`badge_icon\` VARCHAR(32) NOT NULL DEFAULT 'user',
    \`permissions_mask\` VARCHAR(32) NOT NULL DEFAULT '0',
    \`permissions_json\` JSON NULL,
    \`is_system\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_tenant_ranks_key\` (\`tenant_id\`, \`key_name\`),
    KEY \`idx_tenant_ranks_weight\` (\`tenant_id\`, \`weight\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenant_members\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`platform_user_id\` BIGINT UNSIGNED NULL,
    \`username\` VARCHAR(64) NOT NULL,
    \`username_normalized\` VARCHAR(64) NOT NULL,
    \`nickname\` VARCHAR(120) NOT NULL,
    \`nickname_normalized\` VARCHAR(120) NOT NULL,
    \`decorated_nick\` VARCHAR(255) NULL,
    \`password_hash\` VARCHAR(255) NULL,
    \`is_guest\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`rank_id\` BIGINT UNSIGNED NULL,
    \`rank_expires_at\` DATETIME(3) NULL,
    \`nick_color\` VARCHAR(32) NOT NULL DEFAULT '#ffffff',
    \`msg_color\` VARCHAR(32) NOT NULL DEFAULT '#e2e8f0',
    \`msg_bg\` VARCHAR(32) NULL,
    \`vip_style_json\` JSON NULL,
    \`is_featured_vip\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`avatar_media_id\` CHAR(36) NULL,
    \`cover_media_id\` CHAR(36) NULL,
    \`status_bio\` VARCHAR(255) NULL,
    \`country\` VARCHAR(64) NOT NULL DEFAULT 'SA',
    \`likes_count\` INT NOT NULL DEFAULT 0,
    \`points\` INT NOT NULL DEFAULT 0,
    \`rating_sum\` INT NOT NULL DEFAULT 0,
    \`rating_count\` INT NOT NULL DEFAULT 0,
    \`pm_disabled\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`alerts_disabled\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_muted_until\` DATETIME(3) NULL,
    \`is_watched\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_stealth\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`current_room_id\` BIGINT UNSIGNED NULL,
    \`last_ip_hash\` VARCHAR(64) NULL,
    \`device_fingerprint\` VARCHAR(128) NULL,
    \`previous_nicks_json\` JSON NULL,
    \`badges_json\` JSON NULL,
    \`last_daily_reward_at\` DATETIME(3) NULL,
    \`last_seen_at\` DATETIME(3) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_tenant_members_user\` (\`tenant_id\`, \`username_normalized\`),
    KEY \`idx_tenant_members_nick\` (\`tenant_id\`, \`nickname_normalized\`),
    KEY \`idx_tenant_members_platform\` (\`tenant_id\`, \`platform_user_id\`),
    KEY \`idx_tenant_members_online\` (\`tenant_id\`, \`last_seen_at\`),
    KEY \`idx_tenant_members_room\` (\`tenant_id\`, \`current_room_id\`),
    KEY \`idx_tenant_members_fp\` (\`tenant_id\`, \`device_fingerprint\`),
    KEY \`idx_tenant_members_ip\` (\`tenant_id\`, \`last_ip_hash\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenant_sessions\` (
    \`id\` CHAR(36) NOT NULL PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`member_id\` BIGINT UNSIGNED NOT NULL,
    \`platform_user_id\` BIGINT UNSIGNED NULL,
    \`nickname_snapshot\` VARCHAR(120) NOT NULL,
    \`ip_hash\` VARCHAR(64) NULL,
    \`device_fingerprint\` VARCHAR(128) NULL,
    \`user_agent\` VARCHAR(255) NULL,
    \`is_stealth\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_revoked\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`expires_at\` DATETIME(3) NOT NULL,
    \`last_active_at\` DATETIME(3) NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_tenant_sessions_member\` (\`tenant_id\`, \`member_id\`, \`is_revoked\`),
    KEY \`idx_tenant_sessions_fp\` (\`tenant_id\`, \`device_fingerprint\`),
    KEY \`idx_tenant_sessions_ip\` (\`tenant_id\`, \`ip_hash\`),
    KEY \`idx_tenant_sessions_exp\` (\`tenant_id\`, \`expires_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`rooms\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`name\` VARCHAR(100) NOT NULL,
    \`description\` VARCHAR(255) NULL,
    \`welcome_message\` TEXT NULL,
    \`password_hash\` VARCHAR(255) NULL,
    \`is_password_protected\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`min_likes\` INT NOT NULL DEFAULT 0,
    \`max_users\` INT NOT NULL DEFAULT 50,
    \`voice_enabled\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`mic_min_likes\` INT NOT NULL DEFAULT 0,
    \`is_temporary\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_frozen\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_default\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`icon_media_id\` CHAR(36) NULL,
    \`color\` VARCHAR(32) NOT NULL DEFAULT '#d97706',
    \`created_by_member_id\` BIGINT UNSIGNED NULL,
    \`last_activity_at\` DATETIME(3) NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_rooms_tenant\` (\`tenant_id\`, \`is_temporary\`, \`is_default\`),
    KEY \`idx_rooms_activity\` (\`tenant_id\`, \`last_activity_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`messages\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`room_id\` BIGINT UNSIGNED NOT NULL,
    \`sender_member_id\` BIGINT UNSIGNED NOT NULL,
    \`sender_nick_snapshot\` VARCHAR(120) NOT NULL,
    \`sender_rank_snapshot\` VARCHAR(80) NULL,
    \`sender_color_snapshot\` VARCHAR(32) NULL,
    \`platform_badge\` VARCHAR(32) NULL,
    \`kind\` ENUM('text','image','system','gift','quiz','poll','announcement') NOT NULL DEFAULT 'text',
    \`content\` TEXT NOT NULL,
    \`media_id\` CHAR(36) NULL,
    \`reply_to_message_id\` BIGINT UNSIGNED NULL,
    \`mentions_json\` JSON NULL,
    \`reactions_json\` JSON NULL,
    \`is_deleted\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`deleted_by_member_id\` BIGINT UNSIGNED NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_messages_sync\` (\`tenant_id\`, \`room_id\`, \`id\`),
    KEY \`idx_messages_sender\` (\`tenant_id\`, \`sender_member_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`private_messages\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`from_member_id\` BIGINT UNSIGNED NOT NULL,
    \`to_member_id\` BIGINT UNSIGNED NOT NULL,
    \`kind\` ENUM('text','image','gift','warning') NOT NULL DEFAULT 'text',
    \`content\` TEXT NOT NULL,
    \`media_id\` CHAR(36) NULL,
    \`is_forced_override\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_read\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_deleted\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_pm_to_sync\` (\`tenant_id\`, \`to_member_id\`, \`id\`),
    KEY \`idx_pm_from_sync\` (\`tenant_id\`, \`from_member_id\`, \`id\`),
    KEY \`idx_pm_pair\` (\`tenant_id\`, \`from_member_id\`, \`to_member_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`webrtc_signals\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`call_id\` CHAR(36) NOT NULL,
    \`room_id\` BIGINT UNSIGNED NULL,
    \`from_member_id\` BIGINT UNSIGNED NOT NULL,
    \`to_member_id\` BIGINT UNSIGNED NOT NULL,
    \`call_mode\` ENUM('audio','video','mic') NOT NULL DEFAULT 'audio',
    \`signal_type\` ENUM('ring','offer','answer','ice','accept','reject','hangup') NOT NULL,
    \`payload_json\` JSON NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_webrtc_to_sync\` (\`tenant_id\`, \`to_member_id\`, \`id\`),
    KEY \`idx_webrtc_created\` (\`tenant_id\`, \`created_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`wall_posts\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`author_member_id\` BIGINT UNSIGNED NOT NULL,
    \`content\` TEXT NOT NULL,
    \`media_id\` CHAR(36) NULL,
    \`youtube_url\` VARCHAR(255) NULL,
    \`likes_count\` INT NOT NULL DEFAULT 0,
    \`liked_by_json\` JSON NULL,
    \`comments_count\` INT NOT NULL DEFAULT 0,
    \`is_pinned\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_deleted\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_wall_posts_feed\` (\`tenant_id\`, \`is_deleted\`, \`id\`),
    KEY \`idx_wall_posts_author\` (\`tenant_id\`, \`author_member_id\`, \`created_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`wall_comments\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`post_id\` BIGINT UNSIGNED NOT NULL,
    \`author_member_id\` BIGINT UNSIGNED NOT NULL,
    \`content\` TEXT NOT NULL,
    \`is_deleted\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_wall_comments_post\` (\`tenant_id\`, \`post_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`bans\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`target_member_id\` BIGINT UNSIGNED NULL,
    \`target_username_normalized\` VARCHAR(64) NULL,
    \`target_nickname_normalized\` VARCHAR(120) NULL,
    \`ban_ip_hash\` VARCHAR(64) NULL,
    \`ban_fingerprint\` VARCHAR(128) NULL,
    \`ban_type\` ENUM('account','ip','device','combined','room_kick') NOT NULL DEFAULT 'account',
    \`room_id\` BIGINT UNSIGNED NULL,
    \`reason\` VARCHAR(255) NULL,
    \`issued_by_member_id\` BIGINT UNSIGNED NULL,
    \`issued_by_platform_user_id\` BIGINT UNSIGNED NULL,
    \`expires_at\` DATETIME(3) NULL,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`lifted_at\` DATETIME(3) NULL,
    \`lifted_by_member_id\` BIGINT UNSIGNED NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_bans_member\` (\`tenant_id\`, \`target_member_id\`, \`is_active\`),
    KEY \`idx_bans_ip\` (\`tenant_id\`, \`ban_ip_hash\`, \`is_active\`),
    KEY \`idx_bans_fp\` (\`tenant_id\`, \`ban_fingerprint\`, \`is_active\`),
    KEY \`idx_bans_nick\` (\`tenant_id\`, \`target_nickname_normalized\`, \`is_active\`),
    KEY \`idx_bans_user\` (\`tenant_id\`, \`target_username_normalized\`, \`is_active\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`word_filters\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`pattern\` VARCHAR(191) NOT NULL,
    \`normalized_pattern\` VARCHAR(191) NOT NULL,
    \`match_type\` ENUM('exact','substring','regex') NOT NULL DEFAULT 'substring',
    \`action\` ENUM('replace','block','warn','mute','ban') NOT NULL DEFAULT 'replace',
    \`replacement\` VARCHAR(64) NOT NULL DEFAULT '***',
    \`mute_duration_minutes\` INT NULL,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_word_filters_tenant\` (\`tenant_id\`, \`is_active\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`banners\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`title\` VARCHAR(120) NOT NULL,
    \`placement\` ENUM('login_top','chat_top','sidebar') NOT NULL DEFAULT 'login_top',
    \`media_id\` CHAR(36) NULL,
    \`link_url\` VARCHAR(255) NULL,
    \`sort_order\` INT NOT NULL DEFAULT 0,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`starts_at\` DATETIME(3) NULL,
    \`ends_at\` DATETIME(3) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_banners_tenant\` (\`tenant_id\`, \`placement\`, \`is_active\`, \`sort_order\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`gifts\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`name\` VARCHAR(80) NOT NULL,
    \`icon_emoji\` VARCHAR(32) NOT NULL DEFAULT '🎁',
    \`media_id\` CHAR(36) NULL,
    \`points_value\` INT NOT NULL DEFAULT 10,
    \`animation_style\` VARCHAR(32) NOT NULL DEFAULT 'sparkle',
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_gifts_tenant\` (\`tenant_id\`, \`is_active\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`gift_transactions\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`gift_id\` BIGINT UNSIGNED NOT NULL,
    \`sender_member_id\` BIGINT UNSIGNED NOT NULL,
    \`receiver_member_id\` BIGINT UNSIGNED NOT NULL,
    \`room_id\` BIGINT UNSIGNED NULL,
    \`note\` VARCHAR(255) NULL,
    \`points_awarded\` INT NOT NULL DEFAULT 0,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_gift_tx_receiver\` (\`tenant_id\`, \`receiver_member_id\`, \`created_at\`),
    KEY \`idx_gift_tx_tenant\` (\`tenant_id\`, \`created_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`user_ratings\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`rater_member_id\` BIGINT UNSIGNED NOT NULL,
    \`target_member_id\` BIGINT UNSIGNED NOT NULL,
    \`stars\` TINYINT UNSIGNED NOT NULL,
    \`review_text\` VARCHAR(255) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    \`updated_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_user_ratings_pair\` (\`tenant_id\`, \`rater_member_id\`, \`target_member_id\`),
    KEY \`idx_user_ratings_target\` (\`tenant_id\`, \`target_member_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`events\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`room_id\` BIGINT UNSIGNED NULL,
    \`kind\` ENUM('quiz','poll','wheel','kick_rival') NOT NULL,
    \`title\` VARCHAR(160) NOT NULL,
    \`payload_json\` JSON NOT NULL,
    \`status\` ENUM('active','ended') NOT NULL DEFAULT 'active',
    \`winner_member_id\` BIGINT UNSIGNED NULL,
    \`created_by_member_id\` BIGINT UNSIGNED NULL,
    \`ends_at\` DATETIME(3) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_events_active\` (\`tenant_id\`, \`room_id\`, \`status\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`event_entries\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`event_id\` BIGINT UNSIGNED NOT NULL,
    \`member_id\` BIGINT UNSIGNED NOT NULL,
    \`answer_value\` VARCHAR(255) NOT NULL,
    \`is_correct\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`points_earned\` INT NOT NULL DEFAULT 0,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_event_entries_member\` (\`tenant_id\`, \`event_id\`, \`member_id\`),
    KEY \`idx_event_entries_event\` (\`tenant_id\`, \`event_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenant_media\` (
    \`id\` CHAR(36) NOT NULL PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`uploader_member_id\` BIGINT UNSIGNED NULL,
    \`kind\` ENUM('avatar','cover','banner','chat','wall','room','logo','gift') NOT NULL,
    \`mime_type\` VARCHAR(64) NOT NULL,
    \`size_bytes\` INT NOT NULL,
    \`data\` MEDIUMBLOB NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_tenant_media_tenant\` (\`tenant_id\`, \`kind\`, \`created_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`audit_logs\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NULL,
    \`actor_platform_user_id\` BIGINT UNSIGNED NULL,
    \`actor_member_id\` BIGINT UNSIGNED NULL,
    \`actor_label\` VARCHAR(120) NOT NULL,
    \`action\` VARCHAR(64) NOT NULL,
    \`target_type\` VARCHAR(64) NULL,
    \`target_id\` VARCHAR(64) NULL,
    \`target_label\` VARCHAR(120) NULL,
    \`reason\` VARCHAR(255) NULL,
    \`metadata_json\` JSON NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_audit_tenant\` (\`tenant_id\`, \`id\`),
    KEY \`idx_audit_actor\` (\`tenant_id\`, \`actor_member_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`watch_logs\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`target_member_id\` BIGINT UNSIGNED NOT NULL,
    \`watcher_member_id\` BIGINT UNSIGNED NULL,
    \`event_type\` VARCHAR(64) NOT NULL,
    \`summary\` VARCHAR(255) NOT NULL,
    \`room_id\` BIGINT UNSIGNED NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_watch_logs_target\` (\`tenant_id\`, \`target_member_id\`, \`id\`),
    KEY \`idx_watch_logs_tenant\` (\`tenant_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`room_mics\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`room_id\` BIGINT UNSIGNED NOT NULL,
    \`slot_index\` TINYINT UNSIGNED NOT NULL,
    \`holder_member_id\` BIGINT UNSIGNED NULL,
    \`is_muted_by_mod\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`is_speaking\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`updated_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_room_mics_slot\` (\`tenant_id\`, \`room_id\`, \`slot_index\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`member_ignores\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`member_id\` BIGINT UNSIGNED NOT NULL,
    \`ignored_member_id\` BIGINT UNSIGNED NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_member_ignores_pair\` (\`tenant_id\`, \`member_id\`, \`ignored_member_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`member_likes\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`liker_member_id\` BIGINT UNSIGNED NOT NULL,
    \`target_member_id\` BIGINT UNSIGNED NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_member_likes_pair\` (\`tenant_id\`, \`liker_member_id\`, \`target_member_id\`, \`created_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`member_alerts\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`from_member_id\` BIGINT UNSIGNED NULL,
    \`to_member_id\` BIGINT UNSIGNED NOT NULL,
    \`is_official_warning\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`message\` VARCHAR(255) NOT NULL,
    \`is_read\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_member_alerts_sync\` (\`tenant_id\`, \`to_member_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`announcements\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`sender_member_id\` BIGINT UNSIGNED NULL,
    \`sender_label\` VARCHAR(120) NOT NULL,
    \`message\` TEXT NOT NULL,
    \`supers_only\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`expires_at\` DATETIME(3) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_announcements_sync\` (\`tenant_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`wall_posts_temp_archive\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`original_post_id\` BIGINT UNSIGNED NOT NULL,
    \`author_member_id\` BIGINT UNSIGNED NOT NULL,
    \`content\` TEXT NOT NULL,
    \`media_id\` CHAR(36) NULL,
    \`youtube_url\` VARCHAR(255) NULL,
    \`likes_count\` INT NOT NULL DEFAULT 0,
    \`comments_count\` INT NOT NULL DEFAULT 0,
    \`original_created_at\` DATETIME(3) NOT NULL,
    \`archived_at\` DATETIME(3) NOT NULL,
    \`expires_at\` DATETIME(3) NOT NULL,
    KEY \`idx_wall_archive_tenant\` (\`tenant_id\`, \`archived_at\`),
    KEY \`idx_wall_archive_expires\` (\`tenant_id\`, \`expires_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`member_stories\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`member_id\` BIGINT UNSIGNED NOT NULL,
    \`caption\` VARCHAR(280) NOT NULL DEFAULT '',
    \`media_id\` CHAR(36) NULL,
    \`bg_gradient\` VARCHAR(64) NOT NULL DEFAULT 'from-amber-600 to-rose-700',
    \`views_json\` JSON NULL,
    \`expires_at\` DATETIME(3) NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_member_stories_tenant\` (\`tenant_id\`, \`expires_at\`, \`id\`),
    KEY \`idx_member_stories_member\` (\`tenant_id\`, \`member_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`scheduled_announcements\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`title\` VARCHAR(100) NOT NULL,
    \`content\` TEXT NOT NULL,
    \`title_color\` VARCHAR(32) NOT NULL DEFAULT '#dc2626',
    \`text_color\` VARCHAR(32) NOT NULL DEFAULT '#111827',
    \`bg_color\` VARCHAR(32) NOT NULL DEFAULT '#fffbeb',
    \`avatar_media_id\` CHAR(36) NULL,
    \`room_id\` BIGINT UNSIGNED NULL,
    \`interval_minutes\` INT NOT NULL DEFAULT 10,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`last_sent_at\` DATETIME(3) NULL,
    \`created_by_member_id\` BIGINT UNSIGNED NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    \`updated_at\` DATETIME(3) NOT NULL,
    KEY \`idx_sched_ann_tenant\` (\`tenant_id\`, \`is_active\`, \`last_sent_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenant_smileys\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`code\` VARCHAR(32) NOT NULL,
    \`label\` VARCHAR(80) NOT NULL,
    \`media_id\` CHAR(36) NULL,
    \`image_url\` VARCHAR(500) NULL,
    \`category\` VARCHAR(32) NOT NULL DEFAULT 'ios',
    \`sort_order\` INT NOT NULL DEFAULT 0,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_tenant_smileys_code\` (\`tenant_id\`, \`code\`),
    KEY \`idx_tenant_smileys_tenant\` (\`tenant_id\`, \`is_active\`, \`sort_order\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`watch_sessions\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`scope_type\` ENUM('room','pm') NOT NULL DEFAULT 'room',
    \`room_id\` BIGINT UNSIGNED NULL,
    \`peer_member_id\` BIGINT UNSIGNED NULL,
    \`host_member_id\` BIGINT UNSIGNED NOT NULL,
    \`host_nick_snapshot\` VARCHAR(120) NOT NULL,
    \`co_host_member_id\` BIGINT UNSIGNED NULL,
    \`co_host_nick_snapshot\` VARCHAR(120) NULL,
    \`mode\` ENUM('url','webrtc_tab','local_file','cloud_relay','livekit') NOT NULL DEFAULT 'url',
    \`embed_type\` ENUM('youtube','video','embed','live_tab','live_file','cloud_relay','livekit') NOT NULL DEFAULT 'youtube',
    \`media_url\` VARCHAR(1000) NULL,
    \`media_title\` VARCHAR(180) NOT NULL DEFAULT 'جلسة مشاهدة مشتركة',
    \`relay_mime_type\` VARCHAR(96) NULL,
    \`relay_delay_sec\` INT NOT NULL DEFAULT 20,
    \`relay_quality\` VARCHAR(16) NOT NULL DEFAULT '480p',
    \`relay_latest_seq\` INT NOT NULL DEFAULT -1,
    \`is_playing\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`playback_sec\` INT NOT NULL DEFAULT 0,
    \`playback_updated_at\` DATETIME(3) NOT NULL,
    \`reactions_json\` JSON NULL,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`created_at\` DATETIME(3) NOT NULL,
    \`updated_at\` DATETIME(3) NOT NULL,
    KEY \`idx_watch_sessions_room\` (\`tenant_id\`, \`scope_type\`, \`room_id\`, \`is_active\`),
    KEY \`idx_watch_sessions_pm\` (\`tenant_id\`, \`scope_type\`, \`host_member_id\`, \`peer_member_id\`, \`is_active\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`member_streaks\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`member_id\` BIGINT UNSIGNED NOT NULL,
    \`current_streak\` INT NOT NULL DEFAULT 0,
    \`longest_streak\` INT NOT NULL DEFAULT 0,
    \`last_checkin_date\` VARCHAR(16) NULL,
    \`missions_date\` VARCHAR(16) NULL,
    \`daily_messages_count\` INT NOT NULL DEFAULT 0,
    \`daily_likes_given\` INT NOT NULL DEFAULT 0,
    \`daily_wall_posts\` INT NOT NULL DEFAULT 0,
    \`claimed_missions_json\` JSON NULL,
    \`updated_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_member_streaks_member\` (\`tenant_id\`, \`member_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`store_items\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`key_name\` VARCHAR(64) NOT NULL,
    \`name_ar\` VARCHAR(100) NOT NULL,
    \`description_ar\` VARCHAR(255) NOT NULL DEFAULT '',
    \`icon_emoji\` VARCHAR(16) NOT NULL DEFAULT '✨',
    \`effect_type\` VARCHAR(32) NOT NULL,
    \`effect_value\` VARCHAR(64) NOT NULL,
    \`price_points\` INT NOT NULL DEFAULT 50,
    \`duration_hours\` INT NOT NULL DEFAULT 24,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`sort_order\` INT NOT NULL DEFAULT 0,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_store_items_key\` (\`tenant_id\`, \`key_name\`),
    KEY \`idx_store_items_tenant\` (\`tenant_id\`, \`is_active\`, \`sort_order\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`member_purchases\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`member_id\` BIGINT UNSIGNED NOT NULL,
    \`item_id\` BIGINT UNSIGNED NOT NULL,
    \`item_name_snapshot\` VARCHAR(100) NOT NULL,
    \`effect_type\` VARCHAR(32) NOT NULL,
    \`effect_value\` VARCHAR(64) NOT NULL,
    \`price_paid\` INT NOT NULL DEFAULT 0,
    \`expires_at\` DATETIME(3) NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_member_purchases_member\` (\`tenant_id\`, \`member_id\`, \`expires_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`watch_stream_chunks\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`session_id\` BIGINT UNSIGNED NOT NULL,
    \`seq\` INT NOT NULL,
    \`mime_type\` VARCHAR(96) NOT NULL DEFAULT 'video/webm;codecs=vp8,opus',
    \`duration_ms\` INT NOT NULL DEFAULT 4000,
    \`size_bytes\` INT NOT NULL,
    \`data\` MEDIUMBLOB NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_watch_chunks_seq\` (\`tenant_id\`, \`session_id\`, \`seq\`),
    KEY \`idx_watch_chunks_cleanup\` (\`created_at\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS \`tenant_name_gifts\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`name\` VARCHAR(80) NOT NULL,
    \`media_id\` CHAR(36) NULL,
    \`image_url\` VARCHAR(500) NULL,
    \`sort_order\` INT NOT NULL DEFAULT 0,
    \`is_active\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_tenant_name_gifts_tenant\` (\`tenant_id\`, \`is_active\`, \`sort_order\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`member_moments\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`author_member_id\` BIGINT UNSIGNED NOT NULL,
    \`caption\` TEXT NULL,
    \`media_id\` CHAR(36) NULL,
    \`media_type\` ENUM('image','video') NULL,
    \`likes_count\` INT NOT NULL DEFAULT 0,
    \`comments_count\` INT NOT NULL DEFAULT 0,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_member_moments_author\` (\`tenant_id\`, \`author_member_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`member_moment_likes\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`moment_id\` BIGINT UNSIGNED NOT NULL,
    \`member_id\` BIGINT UNSIGNED NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_moment_likes_pair\` (\`moment_id\`, \`member_id\`),
    KEY \`idx_moment_likes_tenant\` (\`tenant_id\`, \`moment_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`member_moment_comments\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`moment_id\` BIGINT UNSIGNED NOT NULL,
    \`author_member_id\` BIGINT UNSIGNED NOT NULL,
    \`content\` VARCHAR(500) NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    KEY \`idx_moment_comments_moment\` (\`tenant_id\`, \`moment_id\`, \`id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`member_moment_blocks\` (
    \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    \`tenant_id\` BIGINT UNSIGNED NOT NULL,
    \`owner_member_id\` BIGINT UNSIGNED NOT NULL,
    \`blocked_member_id\` BIGINT UNSIGNED NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL,
    UNIQUE KEY \`uq_moment_blocks_pair\` (\`tenant_id\`, \`owner_member_id\`, \`blocked_member_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

const ALTER_DDLS: string[] = [
  'ALTER TABLE `tenant_settings` ADD COLUMN IF NOT EXISTS `like_requirements_json` JSON NULL',
  'ALTER TABLE `tenant_settings` ADD COLUMN IF NOT EXISTS `wall_settings_json` JSON NULL',
  'ALTER TABLE `tenant_settings` ADD COLUMN IF NOT EXISTS `points_economy_json` JSON NULL',
  'ALTER TABLE `tenant_ranks` ADD COLUMN IF NOT EXISTS `banner_media_id` CHAR(36) NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `name_banner_media_id` CHAR(36) NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `font_family` VARCHAR(40) NOT NULL DEFAULT \'cairo\'',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `font_size` TINYINT UNSIGNED NOT NULL DEFAULT 14',
  'ALTER TABLE `rooms` ADD COLUMN IF NOT EXISTS `ambiance_effect` VARCHAR(32) NULL',
  'ALTER TABLE `rooms` ADD COLUMN IF NOT EXISTS `spotlight_text` VARCHAR(255) NULL',
  'ALTER TABLE `rooms` ADD COLUMN IF NOT EXISTS `max_mics` TINYINT UNSIGNED NOT NULL DEFAULT 5',
  'ALTER TABLE `messages` ADD COLUMN IF NOT EXISTS `whisper_target_member_id` BIGINT UNSIGNED NULL',
  'ALTER TABLE `messages` ADD COLUMN IF NOT EXISTS `sender_font_snapshot` VARCHAR(40) NULL',
  'ALTER TABLE `messages` ADD COLUMN IF NOT EXISTS `metadata_json` JSON NULL',
  "ALTER TABLE `tenant_media` MODIFY COLUMN `kind` ENUM('avatar','cover','banner','chat','wall','room','logo','gift','smiley','announcement','moment') NOT NULL",
  "ALTER TABLE `webrtc_signals` MODIFY COLUMN `call_mode` ENUM('audio','video','mic','watch') NOT NULL DEFAULT 'audio'",
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `co_host_member_id` BIGINT UNSIGNED NULL',
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `co_host_nick_snapshot` VARCHAR(120) NULL',
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `reactions_json` JSON NULL',
  "ALTER TABLE `watch_sessions` MODIFY COLUMN `mode` ENUM('url','webrtc_tab','local_file','cloud_relay','livekit') NOT NULL DEFAULT 'url'",
  "ALTER TABLE `watch_sessions` MODIFY COLUMN `embed_type` ENUM('youtube','video','embed','live_tab','live_file','cloud_relay','livekit') NOT NULL DEFAULT 'youtube'",
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `relay_mime_type` VARCHAR(96) NULL',
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `relay_delay_sec` INT NOT NULL DEFAULT 20',
  "ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `relay_quality` VARCHAR(16) NOT NULL DEFAULT '480p'",
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `relay_latest_seq` INT NOT NULL DEFAULT -1',
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `media_summary` VARCHAR(240) NULL',
  'ALTER TABLE `watch_sessions` ADD COLUMN IF NOT EXISTS `access_code` VARCHAR(32) NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `member_number` INT UNSIGNED NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `row_bg_color` VARCHAR(32) NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `nick_gradient` VARCHAR(32) NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `active_name_gift_id` BIGINT UNSIGNED NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `is_away` BOOLEAN NOT NULL DEFAULT FALSE',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `away_since_at` DATETIME(3) NULL',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `is_roomless` BOOLEAN NOT NULL DEFAULT FALSE',
  'ALTER TABLE `tenant_members` ADD COLUMN IF NOT EXISTS `last_activity_at` DATETIME(3) NULL',
  'ALTER TABLE `tenant_sessions` ADD COLUMN IF NOT EXISTS `closing_at` DATETIME(3) NULL',
  'ALTER TABLE `rooms` ADD COLUMN IF NOT EXISTS `slow_mode_seconds` INT NOT NULL DEFAULT 0',
  'ALTER TABLE `rooms` ADD COLUMN IF NOT EXISTS `cleared_before_message_id` BIGINT UNSIGNED NOT NULL DEFAULT 0',
  'ALTER TABLE `platform_users` ADD COLUMN IF NOT EXISTS `profile_json` JSON NULL',
  'ALTER TABLE `tenant_settings` ADD COLUMN IF NOT EXISTS `login_design_json` JSON NULL',
  'ALTER TABLE `tenant_settings` ADD COLUMN IF NOT EXISTS `profile_moments_config_json` JSON NULL',
  'ALTER TABLE `tenant_settings` ADD COLUMN IF NOT EXISTS `char_limits_json` JSON NULL',
  'ALTER TABLE `messages` ADD COLUMN IF NOT EXISTS `edited_at` DATETIME(3) NULL',
  'ALTER TABLE `member_streaks` ADD COLUMN IF NOT EXISTS `daily_likes_bought` INT NOT NULL DEFAULT 0',
  'ALTER TABLE `member_streaks` ADD COLUMN IF NOT EXISTS `likes_bought_date` VARCHAR(16) NULL',
  'ALTER TABLE `member_streaks` ADD COLUMN IF NOT EXISTS `last_honor_reward_date` VARCHAR(16) NULL',
  "ALTER TABLE `tenant_name_gifts` ADD COLUMN IF NOT EXISTS `category` VARCHAR(32) NOT NULL DEFAULT 'classic'",
  'ALTER TABLE `tenant_name_gifts` ADD COLUMN IF NOT EXISTS `price_points` INT NOT NULL DEFAULT 0',
  'ALTER TABLE `tenant_name_gifts` ADD COLUMN IF NOT EXISTS `built_in_key` VARCHAR(64) NULL',
];

async function migrate(): Promise<void> {
  const host = process.env.TIDB_HOST || 'gateway01.ap-northeast-1.prod.aws.tidbcloud.com';
  const port = Number(process.env.TIDB_PORT || 4000);
  const user = process.env.TIDB_USER || '';
  const password = process.env.TIDB_PASSWORD || '';
  const database = process.env.TIDB_DATABASE || 'al_sultan';

  if (!user || !password) {
    throw new Error('TIDB_USER and TIDB_PASSWORD must be configured.');
  }

  const conn = await mysql.createConnection({
    host,
    port,
    user,
    password,
    charset: 'utf8mb4',
    ssl: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
    multipleStatements: false,
  });

  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(`USE \`${database}\``);
    await conn.query(`SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci`);

    for (const ddl of TABLE_DDLS) {
      await conn.query(ddl);
    }

    for (const alter of ALTER_DDLS) {
      try {
        await conn.query(alter);
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code !== 'ER_DUP_FIELDNAME') {
          throw err;
        }
      }
    }

    // Ensure member_number index exists cleanly
    try {
      await conn.query(
        'CREATE INDEX `idx_tenant_members_number` ON `tenant_members` (`tenant_id`, `member_number`)'
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code !== 'ER_DUP_KEYNAME') {
        // ignore if already exists
      }
    }

    // Backfill unique permanent member_number for existing registered members without a number
    const [unnumberedRows] = await conn.query<mysql.RowDataPacket[]>(
      'SELECT `id`, `tenant_id` FROM `tenant_members` WHERE `member_number` IS NULL ORDER BY `tenant_id` ASC, `is_guest` ASC, `id` ASC'
    );
    if (unnumberedRows.length > 0) {
      const [maxRows] = await conn.query<mysql.RowDataPacket[]>(
        'SELECT `tenant_id`, COALESCE(MAX(`member_number`), 100) AS max_num FROM `tenant_members` GROUP BY `tenant_id`'
      );
      const nextByTenant = new Map<number, number>();
      for (const r of maxRows) {
        nextByTenant.set(Number(r.tenant_id), Math.max(100, Number(r.max_num || 100)));
      }
      for (const row of unnumberedRows) {
        const tid = Number(row.tenant_id);
        const nextNum = (nextByTenant.get(tid) ?? 100) + 1;
        nextByTenant.set(tid, nextNum);
        await conn.query(
          'UPDATE `tenant_members` SET `member_number` = ? WHERE `id` = ? AND `member_number` IS NULL',
          [nextNum, Number(row.id)]
        );
      }
      console.log(`[db:migrate] Backfilled member_number for ${unnumberedRows.length} existing member(s).`);
    }

    // Seed animated_gradient + permission_pass + char_boost + royal_sound items into store_items for existing tenants cleanly (INSERT IGNORE)
    const [tenantRows] = await conn.query<mysql.RowDataPacket[]>('SELECT `id` FROM `tenants`');
    const nowSql = new Date();
    const extraStoreSeeds = [
      ['gradient_gold_royal', 'اسم متدرج متحرك — الذهبي السلطاني', 'تدرّج لوني ذهبي ملكي متحرك بفخامة وأناقة لاسمك في الشات والمتواجدين لمدة 72 ساعة', '👑', 'animated_gradient', 'gold_royal', 110, 72, 10],
      ['gradient_violet_aurora', 'اسم متدرج متحرك — الشفق البنفسجي', 'تدرّج لوني أرجواني ووردي متحرك ناعم يميّز اسمك في كل مكان لمدة 72 ساعة', '🔮', 'animated_gradient', 'violet_aurora', 110, 72, 11],
      ['gradient_ruby_fire', 'اسم متدرج متحرك — الياقوت المشتعل', 'تدرّج ياقوتي وذهبي متوهج ومتحرك يبرز حضورك في الغرف لمدة 72 ساعة', '🔥', 'animated_gradient', 'ruby_fire', 110, 72, 12],
      ['royal_sound_entrance', 'دخول ملكي فاخر بإطار وصوت', 'إطار ذهبي متوهج مع نغمة دخول ملكية راقية عند دخولك الغرف لمدة 72 ساعة', '🎺', 'royal_entrance_sound', 'royal_chime', 160, 72, 6],
      ['pass_mic_7d', 'تذكرة فتح المايك الصوتي (7 أيام)', 'تمنحك صلاحية الصعود على المايك فوراً لمدة 7 أيام حتى قبل بلوغ حد اللايكات', '🎤', 'permission_pass', 'mic', 120, 168, 13],
      ['boost_chars_150', 'باقة +150 حرف إضافي (7 أيام)', 'ترفع الحد الأقصى للحروف +150 حرفاً إضافياً في العام والخاص والحائط واللحظات لمدة أسبوع', '✍️', 'char_boost', '150', 100, 168, 14],
      ['pass_moments_7d', 'تذكرة اللحظات والمعرض (7 أيام)', 'تفتح لك نشر اللحظات والصور والتعليق على لحظات الأعضاء فوراً لمدة 7 أيام', '📸', 'permission_pass', 'moments,momentComment', 95, 168, 15],
      ['pass_calls_pm_7d', 'تذكرة الخاص والمكالمات (7 أيام)', 'تفتح الرسائل الخاصة وإرسال الصور بالخاص والمكالمات الصوتية والفيديو لمدة 7 أيام', '📞', 'permission_pass', 'sendPm,pmImage,voiceCall,videoCall', 140, 168, 16],
      ['pass_all_vip_3d', 'بطاقة VIP الشاملة لفتح كل الصلاحيات (3 أيام)', 'تفتح جميع الصلاحيات المقيّدة باللايكات فوراً لمدة 72 ساعة كاملة!', '💎', 'permission_pass', 'all_vip', 250, 72, 17],
    ] as const;

    const builtInNameGiftSeeds = [
      ['royal-crown', 'تاج السلطان الذهبي', '/name-gifts/royal-crown.svg', 'royal', 180, 1],
      ['crown-diamond', 'تاج الألماس الملكي', '/name-gifts/crown-diamond.svg', 'royal', 220, 2],
      ['imperial-shield', 'درع الإمبراطور', '/name-gifts/imperial-shield.svg', 'royal', 190, 3],
      ['sultan-star', 'نجمة السلطان المشعّة', '/name-gifts/sultan-star.svg', 'royal', 160, 4],
      ['phoenix-flame', 'لهب العنقاء الذهبي', '/name-gifts/phoenix-flame.svg', 'royal', 170, 5],
      ['gold-wings', 'أجنحة الفخامة الذهبية', '/name-gifts/gold-wings.svg', 'royal', 200, 6],
      ['royal-scepter', 'صولجان العرش', '/name-gifts/royal-scepter.svg', 'royal', 210, 7],
      ['diamond-heart', 'قلب الألماس النابض', '/name-gifts/diamond-heart.svg', 'vip', 120, 8],
      ['vip-crest', 'وسام VIP المضيء', '/name-gifts/vip-crest.svg', 'vip', 140, 9],
      ['emerald-gem', 'جوهرة الزمرد السماوي', '/name-gifts/emerald-gem.svg', 'vip', 110, 10],
      ['sapphire-ring', 'خاتم الياقوت الأزرق', '/name-gifts/sapphire-ring.svg', 'vip', 130, 11],
      ['golden-butterfly', 'فراشة الذهب المتحركة', '/name-gifts/golden-butterfly.svg', 'vip', 100, 12],
      ['aurora-orb', 'جوهرة الشفق البنفسجي', '/name-gifts/aurora-orb.svg', 'vip', 115, 13],
      ['lightning-badge', 'وسام البرق الذهبي', '/name-gifts/lightning-badge.svg', 'vip', 105, 14],
      ['blooming-rose', 'وردة الجوري المتفتحة', '/name-gifts/blooming-rose.svg', 'classic', 60, 15],
      ['pearl-crescent', 'هلال اللؤلؤ المضيء', '/name-gifts/pearl-crescent.svg', 'classic', 65, 16],
      ['shooting-star', 'شهاب النجوم اللامع', '/name-gifts/shooting-star.svg', 'classic', 55, 17],
      ['sakura-flower', 'زهرة الساكورا الناعمة', '/name-gifts/sakura-flower.svg', 'classic', 60, 18],
      ['velvet-heart', 'قلب الياقوت المخملي', '/name-gifts/velvet-heart.svg', 'classic', 50, 19],
      ['golden-coffee', 'فنجان القهوة العربية', '/name-gifts/golden-coffee.svg', 'classic', 70, 20],
    ] as const;

    for (const tr of tenantRows) {
      const tid = Number(tr.id);
      const [cntRow] = await conn.query<mysql.RowDataPacket[]>(
        'SELECT COUNT(*) AS cnt FROM `store_items` WHERE `tenant_id` = ?',
        [tid]
      );
      if (Number(cntRow[0]?.cnt ?? 0) > 0) {
        for (const seed of extraStoreSeeds) {
          await conn.query(
            'INSERT IGNORE INTO `store_items` (`tenant_id`, `key_name`, `name_ar`, `description_ar`, `icon_emoji`, `effect_type`, `effect_value`, `price_points`, `duration_hours`, `is_active`, `sort_order`, `created_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?, ?)',
            [tid, ...seed, nowSql]
          );
        }
      }

      // Seed default 20 animated luxury name gifts for any tenant missing them
      const [existingGifts] = await conn.query<mysql.RowDataPacket[]>(
        'SELECT `built_in_key` FROM `tenant_name_gifts` WHERE `tenant_id` = ? AND `built_in_key` IS NOT NULL',
        [tid]
      );
      const existingKeys = new Set(existingGifts.map((r) => String(r.built_in_key)));
      for (const ng of builtInNameGiftSeeds) {
        if (!existingKeys.has(ng[0])) {
          await conn.query(
            'INSERT INTO `tenant_name_gifts` (`tenant_id`, `name`, `media_id`, `image_url`, `category`, `price_points`, `built_in_key`, `sort_order`, `is_active`, `created_at`) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, TRUE, ?)',
            [tid, ng[1], ng[2], ng[3], ng[4], ng[0], ng[5], nowSql]
          );
        }
      }
    }

    // Update official Super Admin account (@sultan) identity to 'حيدر ادارة المنصة' & Iraq flag by default if still default
    const [superRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT `id`, `display_name`, `profile_json` FROM `platform_users` WHERE `role` = 'super_admin' ORDER BY `id` ASC LIMIT 1"
    );
    if (superRows.length > 0) {
      const su = superRows[0];
      const suId = Number(su.id);
      const curName = String(su.display_name || '');
      const needsNameFix = !curName || curName.includes('المدير الأعلى') || curName === 'السلطان';
      const nextName = needsNameFix ? 'حيدر ادارة المنصة' : curName;
      let curProfile: Record<string, unknown> = {};
      if (su.profile_json && typeof su.profile_json === 'object') {
        curProfile = su.profile_json as Record<string, unknown>;
      } else if (typeof su.profile_json === 'string') {
        try { curProfile = JSON.parse(su.profile_json) as Record<string, unknown>; } catch { curProfile = {}; }
      }
      if (!curProfile.country || curProfile.country === 'SA') {
        curProfile.country = 'IQ';
      }
      if (!curProfile.chatNickname || String(curProfile.chatNickname).includes('المدير الأعلى')) {
        curProfile.chatNickname = 'حيدر ادارة المنصة';
      }
      if (!curProfile.statusBio) {
        curProfile.statusBio = 'إدارة المنصة';
      }
      await conn.query(
        'UPDATE `platform_users` SET `display_name` = ?, `profile_json` = ?, `updated_at` = ? WHERE `id` = ?',
        [nextName, JSON.stringify(curProfile), nowSql, suId]
      );
      await conn.query(
        "UPDATE `tenant_members` SET `nickname` = ?, `decorated_nick` = ?, `country` = ? WHERE `platform_user_id` = ? AND (`nickname` LIKE '%المدير الأعلى%' OR `country` = 'SA')",
        [
          String(curProfile.chatNickname),
          `👑 ${String(curProfile.chatNickname)}`,
          String(curProfile.country),
          suId,
        ]
      );
      console.log(`[db:migrate] Synced official Super Admin identity (#${suId}) -> ${nextName} (${String(curProfile.country)}).`);
    }

    // Ensure existing system ranks (owner/super/moderator/vip) inherit new permissions bits 31 & 32
    // without overwriting any higher custom bitmask already explicitly saved.
    const BIT_SEND_PUBLIC_IMAGE = 1n << 31n;
    const BIT_ANIMATED_GRADIENT = 1n << 32n;
    const [rankRows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT `id`, `key_name`, `permissions_mask` FROM `tenant_ranks` WHERE `key_name` IN ('owner', 'super', 'moderator', 'vip')"
    );
    let updatedRanksCount = 0;
    for (const rr of rankRows) {
      let mask = 0n;
      try {
        mask = BigInt(String(rr.permissions_mask || '0'));
      } catch {
        mask = 0n;
      }
      const key = String(rr.key_name);
      let nextMask = mask;
      if (key === 'owner' || key === 'super' || key === 'vip') {
        nextMask = nextMask | BIT_SEND_PUBLIC_IMAGE | BIT_ANIMATED_GRADIENT;
      } else if (key === 'moderator') {
        nextMask = nextMask | BIT_SEND_PUBLIC_IMAGE;
      }
      if (nextMask !== mask) {
        await conn.query(
          'UPDATE `tenant_ranks` SET `permissions_mask` = ? WHERE `id` = ?',
          [nextMask.toString(10), Number(rr.id)]
        );
        updatedRanksCount += 1;
      }
    }
    if (updatedRanksCount > 0) {
      console.log(`[db:migrate] Granted new image/gradient default bits to ${updatedRanksCount} system rank(s).`);
    }

    const [rows] = await conn.query<mysql.RowDataPacket[]>('SHOW TABLES');
    const existing = new Set<string>(
      rows.map((r) => String(Object.values(r)[0]).toLowerCase())
    );

    const missing = EXPECTED_TABLES.filter((t) => !existing.has(t));
    if (missing.length > 0) {
      throw new Error(`Missing tables after migration: ${missing.join(', ')}`);
    }

    console.log(
      `[db:migrate] Database '${database}' ready with all ${EXPECTED_TABLES.length} tables verified.`
    );
  } finally {
    await conn.end();
  }
}

migrate().catch((err) => {
  console.error('[db:migrate] Failed:', err);
  process.exit(1);
});
