export const PERMISSIONS = {
  KICK_ROOM: 1n << 0n,
  KICK_GLOBAL: 1n << 1n,
  BAN_USER: 1n << 2n,
  DELETE_MESSAGES: 1n << 3n,
  MUTE_USER: 1n << 4n,
  MIC_CONTROL: 1n << 5n,
  DELETE_AVATAR: 1n << 6n,
  REVEAL_NICKS: 1n << 7n,
  CHANGE_NICK: 1n << 8n,
  INSPECT_HISTORY: 1n << 9n,
  WATCH_USER: 1n << 10n,
  CHANGE_RANK: 1n << 11n,
  ADJUST_POINTS: 1n << 12n,
  FORCE_PM: 1n << 13n,
  SEND_ANNOUNCEMENT: 1n << 14n,
  SEND_GIFT: 1n << 15n,
  OFFICIAL_WARN: 1n << 16n,
  STEALTH_MODE: 1n << 17n,
  CREATE_TEMP_ROOM: 1n << 18n,
  FREEZE_ROOM: 1n << 19n,
  MOVE_USER: 1n << 20n,
  MANAGE_ROOMS: 1n << 21n,
  ADMIN_PANEL: 1n << 22n,
  MANAGE_WALL: 1n << 23n,
  MANAGE_EVENTS: 1n << 24n,
  POST_STORY: 1n << 25n,
  ROYAL_ENTRANCE: 1n << 26n,
  GHOST_WHISPER: 1n << 27n,
  ROOM_AMBIANCE: 1n << 28n,
  PIN_ROOM_SPOTLIGHT: 1n << 29n,
  HOST_WATCH_PARTY: 1n << 30n,
  SEND_PUBLIC_IMAGE: 1n << 31n,
  ANIMATED_GRADIENT_NAME: 1n << 32n,
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export const ALL_PERMISSIONS_MASK: bigint = ALL_PERMISSION_KEYS.reduce(
  (acc, key) => acc | PERMISSIONS[key],
  0n
);

export const MODERATOR_DEFAULT_MASK: bigint =
  PERMISSIONS.KICK_ROOM |
  PERMISSIONS.DELETE_MESSAGES |
  PERMISSIONS.MUTE_USER |
  PERMISSIONS.MIC_CONTROL |
  PERMISSIONS.DELETE_AVATAR |
  PERMISSIONS.OFFICIAL_WARN |
  PERMISSIONS.MOVE_USER |
  PERMISSIONS.SEND_PUBLIC_IMAGE;

export const SUPER_DEFAULT_MASK: bigint =
  MODERATOR_DEFAULT_MASK |
  PERMISSIONS.KICK_GLOBAL |
  PERMISSIONS.BAN_USER |
  PERMISSIONS.REVEAL_NICKS |
  PERMISSIONS.CHANGE_NICK |
  PERMISSIONS.INSPECT_HISTORY |
  PERMISSIONS.WATCH_USER |
  PERMISSIONS.FORCE_PM |
  PERMISSIONS.SEND_ANNOUNCEMENT |
  PERMISSIONS.SEND_GIFT |
  PERMISSIONS.STEALTH_MODE |
  PERMISSIONS.CREATE_TEMP_ROOM |
  PERMISSIONS.FREEZE_ROOM |
  PERMISSIONS.MANAGE_WALL |
  PERMISSIONS.HOST_WATCH_PARTY |
  PERMISSIONS.ANIMATED_GRADIENT_NAME;

export const SUPPORT_DEFAULT_MASK: bigint =
  SUPER_DEFAULT_MASK |
  PERMISSIONS.MANAGE_ROOMS |
  PERMISSIONS.ADMIN_PANEL |
  PERMISSIONS.MANAGE_EVENTS;

export const DEFAULT_RANK_TIERS = [
  {
    keyName: 'owner',
    nameAr: 'صاحب الشات',
    weight: 100,
    color: '#f59e0b',
    badgeIcon: 'crown',
    mask: ALL_PERMISSIONS_MASK,
    isSystem: true,
  },
  {
    keyName: 'super',
    nameAr: 'إدارة عليا / سوبر',
    weight: 80,
    color: '#a855f7',
    badgeIcon: 'shield-alert',
    mask: SUPER_DEFAULT_MASK,
    isSystem: true,
  },
  {
    keyName: 'moderator',
    nameAr: 'مراقب',
    weight: 50,
    color: '#10b981',
    badgeIcon: 'shield',
    mask: MODERATOR_DEFAULT_MASK,
    isSystem: true,
  },
  {
    keyName: 'vip',
    nameAr: 'عضو مميز VIP',
    weight: 20,
    color: '#ec4899',
    badgeIcon: 'sparkles',
    mask: PERMISSIONS.SEND_PUBLIC_IMAGE | PERMISSIONS.ANIMATED_GRADIENT_NAME,
    isSystem: true,
  },
  {
    keyName: 'member',
    nameAr: 'عضو مسجل',
    weight: 10,
    color: '#38bdf8',
    badgeIcon: 'user',
    mask: 0n,
    isSystem: true,
  },
  {
    keyName: 'visitor',
    nameAr: 'زائر',
    weight: 0,
    color: '#94a3b8',
    badgeIcon: 'ghost',
    mask: 0n,
    isSystem: true,
  },
] as const;

export interface PermissionActor {
  memberId?: number;
  rankWeight: number;
  permissionsMask: bigint | string | number | null | undefined;
  platformRole?: 'super_admin' | 'support' | 'owner' | null;
}

export function parsePermissionsMask(
  raw: bigint | string | number | null | undefined
): bigint {
  if (typeof raw === 'bigint') return raw >= 0n ? raw : 0n;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return 0n;
    return BigInt(Math.trunc(raw));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return 0n;
    try {
      const parsed = BigInt(trimmed);
      return parsed >= 0n ? parsed : 0n;
    } catch {
      return 0n;
    }
  }
  return 0n;
}

export function serializePermissionsMask(mask: bigint): string {
  return (mask >= 0n ? mask : 0n).toString(10);
}

export function encodePermissions(keys: readonly PermissionKey[]): bigint {
  let mask = 0n;
  for (const key of keys) {
    const bit = PERMISSIONS[key];
    if (bit !== undefined) {
      mask |= bit;
    }
  }
  return mask;
}

export function decodePermissions(
  mask: bigint | string | number | null | undefined
): PermissionKey[] {
  const parsed = parsePermissionsMask(mask);
  return ALL_PERMISSION_KEYS.filter((key) => (parsed & PERMISSIONS[key]) === PERMISSIONS[key]);
}

export function hasPermission(
  actor: PermissionActor,
  flag: PermissionKey | bigint
): boolean {
  if (actor.platformRole === 'super_admin') {
    return true;
  }
  const bit = typeof flag === 'bigint' ? flag : PERMISSIONS[flag];
  const mask = parsePermissionsMask(actor.permissionsMask);
  return (mask & bit) === bit;
}

export function isRegularMemberMenuOnly(actor: PermissionActor): boolean {
  if (actor.platformRole === 'super_admin') {
    return false;
  }
  if (actor.rankWeight >= 50) {
    return false;
  }
  return parsePermissionsMask(actor.permissionsMask) === 0n;
}

export function canActOnTarget(
  actor: PermissionActor,
  target: PermissionActor,
  opts?: { allowEqualOrHigher?: boolean }
): boolean {
  const actorIsSuperAdmin = actor.platformRole === 'super_admin';
  const targetIsSuperAdmin = target.platformRole === 'super_admin';

  if (opts?.allowEqualOrHigher) {
    return true;
  }

  if (actorIsSuperAdmin) {
    if (
      actor.memberId !== undefined &&
      target.memberId !== undefined &&
      actor.memberId === target.memberId
    ) {
      return false;
    }
    return true;
  }

  if (targetIsSuperAdmin || target.platformRole === 'support') {
    return false;
  }

  if (
    actor.memberId !== undefined &&
    target.memberId !== undefined &&
    actor.memberId === target.memberId
  ) {
    return false;
  }

  return actor.rankWeight > target.rankWeight;
}

export const REGULAR_MEMBER_ACTIONS = ['like', 'pm', 'alert', 'ignore'] as const;
export type RegularMemberActionKey = (typeof REGULAR_MEMBER_ACTIONS)[number];

export interface RegularMenuOption {
  key: RegularMemberActionKey;
  labelAr: string;
}

export const REGULAR_MEMBER_MENU_OPTIONS: readonly RegularMenuOption[] = [
  { key: 'like', labelAr: 'إعجاب / لايك' },
  { key: 'pm', labelAr: 'مراسلة خاصة' },
  { key: 'alert', labelAr: 'تنبيه' },
  { key: 'ignore', labelAr: 'تجاهل / إلغاء التجاهل' },
] as const;

export interface ExtendedMenuAction {
  key: string;
  labelAr: string;
  permission: PermissionKey;
  requiresHigherRank: boolean;
}

export interface ExtendedMenuGroup {
  groupKey: 'moderation' | 'visibility' | 'communication' | 'privacy_rooms';
  groupLabelAr: string;
  actions: readonly ExtendedMenuAction[];
}

export const OWNER_EXTENDED_MENU_GROUPS: readonly ExtendedMenuGroup[] = [
  {
    groupKey: 'moderation',
    groupLabelAr: 'الإشراف والرقابة',
    actions: [
      { key: 'kick_room', labelAr: 'طرد من الغرفة', permission: 'KICK_ROOM', requiresHigherRank: true },
      { key: 'kick_global', labelAr: 'طرد من الشات', permission: 'KICK_GLOBAL', requiresHigherRank: true },
      { key: 'ban_user', labelAr: 'حظر / باند', permission: 'BAN_USER', requiresHigherRank: true },
      { key: 'delete_messages', labelAr: 'مسح الرسائل المخالفة', permission: 'DELETE_MESSAGES', requiresHigherRank: true },
      { key: 'mute_user', labelAr: 'كتم كتابي مؤقت', permission: 'MUTE_USER', requiresHigherRank: true },
      { key: 'mic_control', labelAr: 'تحكم المايك', permission: 'MIC_CONTROL', requiresHigherRank: true },
      { key: 'delete_avatar', labelAr: 'حذف الصورة المخالفة', permission: 'DELETE_AVATAR', requiresHigherRank: true },
    ],
  },
  {
    groupKey: 'visibility',
    groupLabelAr: 'الرؤية والتحكم',
    actions: [
      { key: 'reveal_nicks', labelAr: 'كشف النكات المستعارة', permission: 'REVEAL_NICKS', requiresHigherRank: false },
      { key: 'change_nick', labelAr: 'تغيير النك والزخرفة', permission: 'CHANGE_NICK', requiresHigherRank: true },
      { key: 'inspect_history', labelAr: 'فحص الملف وسجل المخالفات', permission: 'INSPECT_HISTORY', requiresHigherRank: false },
      { key: 'watch_user', labelAr: 'مراقبة العضو', permission: 'WATCH_USER', requiresHigherRank: false },
      { key: 'change_rank', labelAr: 'تغيير الرتبة والمدة', permission: 'CHANGE_RANK', requiresHigherRank: true },
      { key: 'adjust_points', labelAr: 'تعديل اللايكات والنقاط', permission: 'ADJUST_POINTS', requiresHigherRank: true },
    ],
  },
  {
    groupKey: 'communication',
    groupLabelAr: 'التواصل والإدارة',
    actions: [
      { key: 'force_pm', labelAr: 'فتح الرسائل الخاصة', permission: 'FORCE_PM', requiresHigherRank: false },
      { key: 'send_announcement', labelAr: 'إرسال إعلان عام', permission: 'SEND_ANNOUNCEMENT', requiresHigherRank: false },
      { key: 'send_gift', labelAr: 'إرسال هدية', permission: 'SEND_GIFT', requiresHigherRank: false },
      { key: 'official_warn', labelAr: 'تنبيه إداري رسمي', permission: 'OFFICIAL_WARN', requiresHigherRank: true },
      { key: 'ghost_whisper', labelAr: 'همسة سرية داخل العام', permission: 'GHOST_WHISPER', requiresHigherRank: false },
    ],
  },
  {
    groupKey: 'privacy_rooms',
    groupLabelAr: 'الخصوصية والغرف',
    actions: [
      { key: 'stealth_mode', labelAr: 'الدخول بوضع مخفي', permission: 'STEALTH_MODE', requiresHigherRank: false },
      { key: 'create_temp_room', labelAr: 'إنشاء غرفة مؤقتة', permission: 'CREATE_TEMP_ROOM', requiresHigherRank: false },
      { key: 'move_user', labelAr: 'نقل العضو لغرفة أخرى', permission: 'MOVE_USER', requiresHigherRank: true },
      { key: 'freeze_room', labelAr: 'قفل وتجميد الغرفة', permission: 'FREEZE_ROOM', requiresHigherRank: false },
    ],
  },
] as const;

export interface MemberClickMenu {
  mode: 'regular' | 'extended';
  basicActions: readonly RegularMenuOption[];
  extendedGroups: Array<{
    groupKey: ExtendedMenuGroup['groupKey'];
    groupLabelAr: string;
    actions: ExtendedMenuAction[];
  }>;
}

export function getMemberClickMenu(
  actor: PermissionActor,
  target?: PermissionActor
): MemberClickMenu {
  if (isRegularMemberMenuOnly(actor)) {
    return {
      mode: 'regular',
      basicActions: REGULAR_MEMBER_MENU_OPTIONS,
      extendedGroups: [],
    };
  }

  const extendedGroups = OWNER_EXTENDED_MENU_GROUPS.map((group) => ({
    groupKey: group.groupKey,
    groupLabelAr: group.groupLabelAr,
    actions: group.actions.filter((action) => {
      if (!hasPermission(actor, action.permission)) return false;
      if (target && action.requiresHigherRank) {
        return canActOnTarget(actor, target, { allowEqualOrHigher: false });
      }
      return true;
    }),
  })).filter((group) => group.actions.length > 0);

  return {
    mode: extendedGroups.length > 0 ? 'extended' : 'regular',
    basicActions: REGULAR_MEMBER_MENU_OPTIONS,
    extendedGroups,
  };
}
