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
  like,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { db, withDbRetry } from '../db';
import {
  announcements,
  auditLogs,
  banners,
  bans,
  gifts,
  giftTransactions,
  memberAlerts,
  memberIgnores,
  memberLikes,
  memberPurchases,
  memberStreaks,
  messages,
  privateMessages,
  roomMics,
  rooms,
  scheduledAnnouncements,
  storeItems,
  tenantMedia,
  tenantMembers,
  tenantNameGifts,
  tenantRanks,
  tenants,
  tenantSessions,
  tenantSettings,
  tenantSmileys,
  wallPosts,
  wallPostsTempArchive,
  watchLogs,
  watchSessions,
  watchStreamChunks,
  wordFilters,
} from '../db/schema';
import { normalizeArabicIdentifier, normalizeArabicText } from './arabic';
import { DEFAULT_NAME_GIFTS_PACK } from './default-name-gifts';
import { DEFAULT_ANIMATED_SMILEYS } from './default-smileys';
import {
  DEFAULT_STORE_ITEMS,
  normalizePointsEconomy,
  type DailyMissionStatus,
  type StoreEffectType,
} from './points-economy';

const seededSmileysTenants = new Set<number>();
const seededStoreTenants = new Set<number>();

function getServerDayKey(offsetDays = 0): string {
  // Use UTC+3 (Arabia/Baghdad/Riyadh standard time) so daily resets align with midnight for Arabic users
  const nowMs = Date.now() + 3 * 3600_000 + offsetDays * 86_400_000;
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class DalError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_SLUG'
      | 'INVALID_TENANT_ID'
      | 'TENANT_NOT_FOUND'
      | 'TENANT_SUSPENDED'
      | 'NOT_FOUND'
      | 'CONFLICT'
      | 'FORBIDDEN',
    public readonly status: 400 | 403 | 404 | 409,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'DalError';
  }
}

export interface ResolvedTenant {
  id: number;
  slug: string;
  name: string;
  status: 'active' | 'suspended' | 'archived';
  ownerUserId: number;
  plan: string;
  maxRooms: number;
  maxOnline: number;
  maxStorageMb: number;
  logoMediaId: string | null;
  createdAt: Date;
}

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function normalizeSlug(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (!SLUG_REGEX.test(normalized)) {
    throw new DalError('INVALID_SLUG', 400, 'معرف الشات غير صالح');
  }
  return normalized;
}

export async function resolveTenantBySlug(
  slug: string,
  opts?: { includeSuspended?: boolean }
): Promise<ResolvedTenant | null> {
  const normalized = slug.trim().toLowerCase();
  if (!SLUG_REGEX.test(normalized)) {
    return null;
  }

  const [row] = await withDbRetry(() =>
    db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, normalized))
      .limit(1)
  );

  if (!row) {
    return null;
  }

  if (row.status === 'archived') {
    return null;
  }

  if (row.status !== 'active' && !opts?.includeSuspended) {
    return null;
  }

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    ownerUserId: row.ownerUserId,
    plan: row.plan,
    maxRooms: row.maxRooms,
    maxOnline: row.maxOnline,
    maxStorageMb: row.maxStorageMb,
    logoMediaId: row.logoMediaId,
    createdAt: row.createdAt,
  };
}

export async function requireActiveTenantBySlug(
  slug: string
): Promise<ResolvedTenant> {
  normalizeSlug(slug);
  const resolved = await resolveTenantBySlug(slug, { includeSuspended: true });
  if (!resolved) {
    throw new DalError('TENANT_NOT_FOUND', 404, 'الشات المطلوب غير موجود');
  }
  if (resolved.status === 'suspended') {
    throw new DalError('TENANT_SUSPENDED', 403, 'هذا الشات موقوف مؤقتاً من الإدارة');
  }
  return resolved;
}

export type ActiveBanMatch = {
  ban: typeof bans.$inferSelect;
  matchedBy: 'memberId' | 'ipHash' | 'deviceFingerprint' | 'nickname' | 'username';
};

export function createTenantScope(tenantId: number) {
  if (!Number.isSafeInteger(tenantId) || tenantId <= 0) {
    throw new DalError('INVALID_TENANT_ID', 400, 'معرف المستأجر غير صالح');
  }

  const tid = tenantId;

  return {
    tenantId: tid,

    // ========================
    // Tenant & Settings
    // ========================
    async getTenant() {
      const [row] = await withDbRetry(() =>
        db.select().from(tenants).where(eq(tenants.id, tid)).limit(1)
      );
      return row ?? null;
    },

    async getSettings() {
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(tenantSettings)
          .where(eq(tenantSettings.tenantId, tid))
          .limit(1)
      );
      return row ?? null;
    },

    async updateSettings(
      patch: Partial<
        Omit<typeof tenantSettings.$inferInsert, 'id' | 'tenantId' | 'updatedAt'>
      >
    ) {
      await db
        .update(tenantSettings)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(tenantSettings.tenantId, tid));
      return this.getSettings();
    },

    // ========================
    // Ranks
    // ========================
    async listRanks() {
      return withDbRetry(() =>
        db
          .select()
          .from(tenantRanks)
          .where(eq(tenantRanks.tenantId, tid))
          .orderBy(desc(tenantRanks.weight))
      );
    },

    async getRankById(rankId: number) {
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(tenantRanks)
          .where(and(eq(tenantRanks.tenantId, tid), eq(tenantRanks.id, rankId)))
          .limit(1)
      );
      return row ?? null;
    },

    async getRankByKey(keyName: string) {
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(tenantRanks)
          .where(and(eq(tenantRanks.tenantId, tid), eq(tenantRanks.keyName, keyName)))
          .limit(1)
      );
      return row ?? null;
    },

    async upsertRank(input: {
      id?: number;
      keyName: string;
      nameAr: string;
      weight: number;
      color: string;
      badgeIcon: string;
      bannerMediaId?: string | null;
      permissionsMask: string;
      permissionsJson?: string[] | null;
      isSystem?: boolean;
    }) {
      const now = new Date();
      if (input.id) {
        const updateSet: Record<string, unknown> = {
          nameAr: input.nameAr,
          weight: input.weight,
          color: input.color,
          badgeIcon: input.badgeIcon,
          permissionsMask: input.permissionsMask,
          permissionsJson: input.permissionsJson ?? null,
        };
        if (input.bannerMediaId !== undefined) {
          updateSet.bannerMediaId = input.bannerMediaId;
        }
        await db
          .update(tenantRanks)
          .set(updateSet)
          .where(and(eq(tenantRanks.tenantId, tid), eq(tenantRanks.id, input.id)));
        return this.getRankById(input.id);
      }

      const existing = await this.getRankByKey(input.keyName);
      if (existing) {
        const updateSet: Record<string, unknown> = {
          nameAr: input.nameAr,
          weight: input.weight,
          color: input.color,
          badgeIcon: input.badgeIcon,
          permissionsMask: input.permissionsMask,
          permissionsJson: input.permissionsJson ?? null,
        };
        if (input.bannerMediaId !== undefined) {
          updateSet.bannerMediaId = input.bannerMediaId;
        }
        await db
          .update(tenantRanks)
          .set(updateSet)
          .where(and(eq(tenantRanks.tenantId, tid), eq(tenantRanks.id, existing.id)));
        return this.getRankById(existing.id);
      }

      const [res] = await db.insert(tenantRanks).values({
        tenantId: tid,
        keyName: input.keyName.trim().toLowerCase(),
        nameAr: input.nameAr,
        weight: input.weight,
        color: input.color,
        badgeIcon: input.badgeIcon,
        bannerMediaId: input.bannerMediaId ?? null,
        permissionsMask: input.permissionsMask,
        permissionsJson: input.permissionsJson ?? null,
        isSystem: input.isSystem ?? false,
        createdAt: now,
      });
      return this.getRankById(Number(res.insertId));
    },

    async deleteRank(rankId: number): Promise<boolean> {
      const rank = await this.getRankById(rankId);
      if (!rank) return false;
      if (
        rank.isSystem ||
        rank.keyName === 'owner' ||
        rank.keyName === 'member' ||
        rank.keyName === 'visitor'
      ) {
        throw new DalError('FORBIDDEN', 403, 'لا يمكن حذف الرتب الأساسية للنظام');
      }
      await db
        .update(tenantMembers)
        .set({ rankId: null, rankExpiresAt: null })
        .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.rankId, rankId)));
      const [res] = await db
        .delete(tenantRanks)
        .where(and(eq(tenantRanks.tenantId, tid), eq(tenantRanks.id, rankId)));
      return res.affectedRows > 0;
    },

    // ========================
    // Members
    // ========================
    async getMemberById(memberId: number) {
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(tenantMembers)
          .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.id, memberId)))
          .limit(1)
      );
      return row ?? null;
    },

    async getMemberByUsername(username: string) {
      const norm = username.trim().toLowerCase();
      if (!norm) return null;
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tid),
              eq(tenantMembers.usernameNormalized, norm)
            )
          )
          .limit(1)
      );
      return row ?? null;
    },

    async getMemberByPlatformUserId(platformUserId: number) {
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tid),
              eq(tenantMembers.platformUserId, platformUserId)
            )
          )
          .limit(1)
      );
      return row ?? null;
    },

    async listMembers(filter?: {
      search?: string;
      onlyGuests?: boolean;
      onlyRegistered?: boolean;
      limit?: number;
    }) {
      const conditions: SQL[] = [eq(tenantMembers.tenantId, tid)];
      if (filter?.onlyGuests) conditions.push(eq(tenantMembers.isGuest, true));
      if (filter?.onlyRegistered) conditions.push(eq(tenantMembers.isGuest, false));
      if (filter?.search && filter.search.trim().length > 0) {
        const q = `%${filter.search.trim()}%`;
        const searchCond = or(
          like(tenantMembers.username, q),
          like(tenantMembers.nickname, q)
        );
        if (searchCond) conditions.push(searchCond);
      }
      return db
        .select()
        .from(tenantMembers)
        .where(and(...conditions))
        .orderBy(desc(tenantMembers.likesCount), asc(tenantMembers.id))
        .limit(filter?.limit ?? 200);
    },

    async listOnlineMembers(opts?: {
      includeStealth?: boolean;
      roomId?: number;
      search?: string;
      limit?: number;
      windowMs?: number;
    }) {
      const includeStealth = opts?.includeStealth ?? false;
      // 3-minute online/disconnected grace window (0-15s green, 15-180s gray disconnected, >180s removed as ghost)
      const cutoff = new Date(Date.now() - (opts?.windowMs ?? 180_000));
      const conditions: SQL[] = [
        eq(tenantMembers.tenantId, tid),
        eq(tenantMembers.isActive, true),
        gte(tenantMembers.lastSeenAt, cutoff),
      ];
      if (!includeStealth) {
        conditions.push(eq(tenantMembers.isStealth, false));
      }
      if (opts?.roomId !== undefined) {
        conditions.push(eq(tenantMembers.currentRoomId, opts.roomId));
      }
      if (opts?.search && opts.search.trim().length > 0) {
        const q = `%${opts.search.trim()}%`;
        const s = or(like(tenantMembers.nickname, q), like(tenantMembers.username, q));
        if (s) conditions.push(s);
      }

      return withDbRetry(() =>
        db
          .select()
          .from(tenantMembers)
          .where(and(...conditions))
          .orderBy(desc(tenantMembers.isFeaturedVip), desc(tenantMembers.likesCount))
          .limit(opts?.limit ?? 200)
      );
    },

    async allocateMemberNumber(isGuest: boolean): Promise<number> {
      const activeCutoff = new Date(Date.now() - 120_000);
      const takenRows = await db
        .select({ memberNumber: tenantMembers.memberNumber })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tid),
            isNotNull(tenantMembers.memberNumber),
            or(eq(tenantMembers.isGuest, false), gte(tenantMembers.lastSeenAt, activeCutoff))!
          )
        );
      const taken = new Set<number>(
        takenRows
          .map((r) => Number(r.memberNumber))
          .filter((n) => Number.isFinite(n) && n > 0)
      );

      if (isGuest) {
        for (let attempt = 0; attempt < 30; attempt++) {
          const candidate = 10 + crypto.randomInt(990); // 10..999
          if (!taken.has(candidate)) return candidate;
        }
        for (let attempt = 0; attempt < 30; attempt++) {
          const candidate = 1000 + crypto.randomInt(9000); // 1000..9999
          if (!taken.has(candidate)) return candidate;
        }
      }

      let maxNum = 100;
      for (const n of taken) {
        if (n > maxNum && n < 999_999) maxNum = n;
      }
      let next = maxNum + 1;
      while (taken.has(next)) next += 1;
      return next;
    },

    async isMemberNumberTaken(num: number, excludeMemberId?: number): Promise<boolean> {
      const conds: SQL[] = [
        eq(tenantMembers.tenantId, tid),
        eq(tenantMembers.memberNumber, num),
        eq(tenantMembers.isGuest, false),
      ];
      if (excludeMemberId !== undefined) {
        conds.push(ne(tenantMembers.id, excludeMemberId));
      }
      const [row] = await db
        .select({ id: tenantMembers.id })
        .from(tenantMembers)
        .where(and(...conds))
        .limit(1);
      return Boolean(row);
    },

    async createMember(input: {
      platformUserId?: number | null;
      username: string;
      nickname: string;
      decoratedNick?: string | null;
      passwordHash?: string | null;
      isGuest?: boolean;
      rankId?: number | null;
      nickColor?: string;
      nickGradient?: string | null;
      msgColor?: string;
      statusBio?: string | null;
      country?: string;
      memberNumber?: number | null;
      currentRoomId?: number | null;
      lastIpHash?: string | null;
      deviceFingerprint?: string | null;
      isStealth?: boolean;
    }) {
      const now = new Date();
      const usernameNorm = input.username.trim().toLowerCase();
      const nicknameNorm = normalizeArabicIdentifier(input.nickname);
      const assignedNumber =
        input.memberNumber && input.memberNumber > 0
          ? Math.trunc(input.memberNumber)
          : await this.allocateMemberNumber(input.isGuest ?? false);

      const [res] = await db.insert(tenantMembers).values({
        tenantId: tid,
        platformUserId: input.platformUserId ?? null,
        username: usernameNorm,
        usernameNormalized: usernameNorm,
        nickname: input.nickname.trim(),
        nicknameNormalized: nicknameNorm,
        decoratedNick: input.decoratedNick ?? input.nickname.trim(),
        passwordHash: input.passwordHash ?? null,
        isGuest: input.isGuest ?? false,
        isActive: true,
        rankId: input.rankId ?? null,
        nickColor: input.nickColor ?? '#ffffff',
        nickGradient: input.nickGradient ?? null,
        msgColor: input.msgColor ?? '#e2e8f0',
        statusBio: input.statusBio ?? null,
        country: input.country ?? 'SA',
        memberNumber: assignedNumber,
        currentRoomId: input.currentRoomId ?? null,
        isRoomless: false,
        isAway: false,
        awaySinceAt: null,
        lastIpHash: input.lastIpHash ?? null,
        deviceFingerprint: input.deviceFingerprint ?? null,
        isStealth: input.isStealth ?? false,
        previousNicksJson: [input.nickname.trim()],
        lastActivityAt: now,
        lastSeenAt: now,
        createdAt: now,
      });

      return this.getMemberById(Number(res.insertId));
    },

    async updateMember(
      memberId: number,
      patch: Partial<Omit<typeof tenantMembers.$inferInsert, 'id' | 'tenantId'>>
    ) {
      const normalizedPatch: Record<string, unknown> = { ...patch };
      if (typeof patch.username === 'string') {
        normalizedPatch.username = patch.username.trim().toLowerCase();
        normalizedPatch.usernameNormalized = patch.username.trim().toLowerCase();
      }
      if (typeof patch.nickname === 'string') {
        normalizedPatch.nickname = patch.nickname.trim();
        normalizedPatch.nicknameNormalized = normalizeArabicIdentifier(patch.nickname);
      }

      await db
        .update(tenantMembers)
        .set(normalizedPatch)
        .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.id, memberId)));

      return this.getMemberById(memberId);
    },

    async touchPresence(memberId: number, sessionId?: string, roomId?: number | null) {
      const now = new Date();
      const memberPatch: Record<string, unknown> = { lastSeenAt: now };
      if (roomId !== undefined) {
        memberPatch.currentRoomId = roomId;
        if (roomId !== null) {
          memberPatch.isRoomless = false;
        }
      }
      await db
        .update(tenantMembers)
        .set(memberPatch)
        .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.id, memberId)));

      if (sessionId) {
        await db
          .update(tenantSessions)
          .set({ lastActiveAt: now, closingAt: null })
          .where(
            and(
              eq(tenantSessions.tenantId, tid),
              eq(tenantSessions.id, sessionId),
              eq(tenantSessions.isRevoked, false)
            )
          );
      }
    },

    async markSessionClosing(sessionId: string): Promise<void> {
      const now = new Date();
      await db
        .update(tenantSessions)
        .set({ closingAt: now })
        .where(
          and(
            eq(tenantSessions.tenantId, tid),
            eq(tenantSessions.id, sessionId),
            eq(tenantSessions.isRevoked, false)
          )
        );
    },

    async touchActivity(memberId: number) {
      const now = new Date();
      await db
        .update(tenantMembers)
        .set({
          lastActivityAt: now,
          isAway: false,
          awaySinceAt: null,
        })
        .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.id, memberId)));
    },

    // ========================
    // Sessions & Aliases
    // ========================
    async createSession(input: {
      id?: string;
      memberId: number;
      platformUserId?: number | null;
      nicknameSnapshot: string;
      ipHash?: string | null;
      deviceFingerprint?: string | null;
      userAgent?: string | null;
      isStealth?: boolean;
      expiresAt: Date;
    }) {
      const now = new Date();
      const id = input.id ?? crypto.randomUUID();
      await db.insert(tenantSessions).values({
        id,
        tenantId: tid,
        memberId: input.memberId,
        platformUserId: input.platformUserId ?? null,
        nicknameSnapshot: input.nicknameSnapshot,
        ipHash: input.ipHash ?? null,
        deviceFingerprint: input.deviceFingerprint ?? null,
        userAgent: input.userAgent ? input.userAgent.slice(0, 255) : null,
        isStealth: input.isStealth ?? false,
        isRevoked: false,
        expiresAt: input.expiresAt,
        lastActiveAt: now,
        createdAt: now,
      });
      return this.getActiveSession(id);
    },

    async getActiveSession(sessionId: string) {
      const now = new Date();
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(tenantSessions)
          .where(
            and(
              eq(tenantSessions.tenantId, tid),
              eq(tenantSessions.id, sessionId),
              eq(tenantSessions.isRevoked, false),
              gt(tenantSessions.expiresAt, now)
            )
          )
          .limit(1)
      );
      return row ?? null;
    },

    async revokeSession(sessionId: string): Promise<boolean> {
      const [res] = await db
        .update(tenantSessions)
        .set({ isRevoked: true })
        .where(and(eq(tenantSessions.tenantId, tid), eq(tenantSessions.id, sessionId)));
      return res.affectedRows > 0;
    },

    async revokeAllMemberSessions(memberId: number): Promise<number> {
      const [res] = await db
        .update(tenantSessions)
        .set({ isRevoked: true })
        .where(
          and(eq(tenantSessions.tenantId, tid), eq(tenantSessions.memberId, memberId))
        );
      return res.affectedRows;
    },

    async hasActiveMemberSessions(
      memberId: number
    ): Promise<{ anyActive: boolean; anyStealth: boolean }> {
      const now = new Date();
      const rows = await db
        .select({ isStealth: tenantSessions.isStealth })
        .from(tenantSessions)
        .where(
          and(
            eq(tenantSessions.tenantId, tid),
            eq(tenantSessions.memberId, memberId),
            eq(tenantSessions.isRevoked, false),
            gt(tenantSessions.expiresAt, now)
          )
        );
      return {
        anyActive: rows.length > 0,
        anyStealth: rows.some((r) => Boolean(r.isStealth)),
      };
    },

    async revealAliases(query: {
      memberId?: number;
      ipHash?: string | null;
      deviceFingerprint?: string | null;
    }) {
      const sessionConds: SQL[] = [];
      const memberConds: SQL[] = [];

      if (query.memberId) {
        sessionConds.push(eq(tenantSessions.memberId, query.memberId));
        memberConds.push(eq(tenantMembers.id, query.memberId));
      }
      if (query.ipHash && query.ipHash.trim()) {
        sessionConds.push(eq(tenantSessions.ipHash, query.ipHash.trim()));
        memberConds.push(eq(tenantMembers.lastIpHash, query.ipHash.trim()));
      }
      if (query.deviceFingerprint && query.deviceFingerprint.trim()) {
        sessionConds.push(
          eq(tenantSessions.deviceFingerprint, query.deviceFingerprint.trim())
        );
        memberConds.push(
          eq(tenantMembers.deviceFingerprint, query.deviceFingerprint.trim())
        );
      }

      if (sessionConds.length === 0) {
        return [];
      }

      const sessRows = await db
        .select({ nickname: tenantSessions.nicknameSnapshot })
        .from(tenantSessions)
        .where(and(eq(tenantSessions.tenantId, tid), or(...sessionConds)));

      const memRows = await db
        .select({
          nickname: tenantMembers.nickname,
          previousNicksJson: tenantMembers.previousNicksJson,
        })
        .from(tenantMembers)
        .where(and(eq(tenantMembers.tenantId, tid), or(...memberConds)));

      const aliases = new Set<string>();
      for (const s of sessRows) {
        if (s.nickname) aliases.add(s.nickname);
      }
      for (const m of memRows) {
        if (m.nickname) aliases.add(m.nickname);
        if (Array.isArray(m.previousNicksJson)) {
          for (const prev of m.previousNicksJson) {
            if (typeof prev === 'string' && prev.trim()) aliases.add(prev);
          }
        }
      }
      return Array.from(aliases);
    },

    // ========================
    // Bans
    // ========================
    async checkActiveBan(query: {
      memberId?: number | null;
      ipHash?: string | null;
      deviceFingerprint?: string | null;
      nickname?: string | null;
      username?: string | null;
    }): Promise<ActiveBanMatch | null> {
      const orConds: SQL[] = [];
      const nickNorm =
        query.nickname && query.nickname.trim()
          ? normalizeArabicIdentifier(query.nickname)
          : '';
      const userNorm =
        query.username && query.username.trim()
          ? query.username.trim().toLowerCase()
          : '';
      const ipHash = query.ipHash?.trim() ?? '';
      const fp = query.deviceFingerprint?.trim() ?? '';

      if (query.memberId && query.memberId > 0) {
        orConds.push(eq(bans.targetMemberId, query.memberId));
      }
      if (ipHash) {
        orConds.push(eq(bans.banIpHash, ipHash));
      }
      if (fp) {
        orConds.push(eq(bans.banFingerprint, fp));
      }
      if (nickNorm) {
        orConds.push(eq(bans.targetNicknameNormalized, nickNorm));
      }
      if (userNorm) {
        orConds.push(eq(bans.targetUsernameNormalized, userNorm));
      }

      if (orConds.length === 0) {
        return null;
      }

      const now = new Date();
      const [ban] = await db
        .select()
        .from(bans)
        .where(
          and(
            eq(bans.tenantId, tid),
            eq(bans.isActive, true),
            ne(bans.banType, 'room_kick'),
            or(isNull(bans.expiresAt), gt(bans.expiresAt, now)),
            or(...orConds)
          )
        )
        .orderBy(desc(bans.id))
        .limit(1);

      if (!ban) return null;

      let matchedBy: ActiveBanMatch['matchedBy'] = 'memberId';
      if (query.memberId && ban.targetMemberId === query.memberId) {
        matchedBy = 'memberId';
      } else if (ipHash && ban.banIpHash === ipHash) {
        matchedBy = 'ipHash';
      } else if (fp && ban.banFingerprint === fp) {
        matchedBy = 'deviceFingerprint';
      } else if (nickNorm && ban.targetNicknameNormalized === nickNorm) {
        matchedBy = 'nickname';
      } else if (userNorm && ban.targetUsernameNormalized === userNorm) {
        matchedBy = 'username';
      }

      return { ban, matchedBy };
    },

    async createBan(input: {
      targetMemberId?: number | null;
      targetUsername?: string | null;
      targetNickname?: string | null;
      banIpHash?: string | null;
      banFingerprint?: string | null;
      banType: 'account' | 'ip' | 'device' | 'combined' | 'room_kick';
      roomId?: number | null;
      reason?: string | null;
      issuedByMemberId?: number | null;
      issuedByPlatformUserId?: number | null;
      expiresAt?: Date | null;
    }) {
      const now = new Date();
      const [res] = await db.insert(bans).values({
        tenantId: tid,
        targetMemberId: input.targetMemberId ?? null,
        targetUsernameNormalized: input.targetUsername
          ? input.targetUsername.trim().toLowerCase()
          : null,
        targetNicknameNormalized: input.targetNickname
          ? normalizeArabicIdentifier(input.targetNickname)
          : null,
        banIpHash: input.banIpHash?.trim() || null,
        banFingerprint: input.banFingerprint?.trim() || null,
        banType: input.banType,
        roomId: input.roomId ?? null,
        reason: input.reason ?? 'مخالفة قوانين الشات',
        issuedByMemberId: input.issuedByMemberId ?? null,
        issuedByPlatformUserId: input.issuedByPlatformUserId ?? null,
        expiresAt: input.expiresAt ?? null,
        isActive: true,
        createdAt: now,
      });

      const [created] = await db
        .select()
        .from(bans)
        .where(and(eq(bans.tenantId, tid), eq(bans.id, Number(res.insertId))))
        .limit(1);
      return created;
    },

    async revokeBan(banId: number, liftedByMemberId?: number | null): Promise<boolean> {
      const [res] = await db
        .update(bans)
        .set({
          isActive: false,
          liftedAt: new Date(),
          liftedByMemberId: liftedByMemberId ?? null,
        })
        .where(and(eq(bans.tenantId, tid), eq(bans.id, banId)));
      return res.affectedRows > 0;
    },

    async listActiveBans() {
      const now = new Date();
      return db
        .select()
        .from(bans)
        .where(
          and(
            eq(bans.tenantId, tid),
            eq(bans.isActive, true),
            or(isNull(bans.expiresAt), gt(bans.expiresAt, now))
          )
        )
        .orderBy(desc(bans.id));
    },

    // ========================
    // Rooms & Mics
    // ========================
    async listRooms() {
      return withDbRetry(() =>
        db
          .select()
          .from(rooms)
          .where(eq(rooms.tenantId, tid))
          .orderBy(desc(rooms.isDefault), asc(rooms.id))
      );
    },

    async getRoomById(roomId: number) {
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(rooms)
          .where(and(eq(rooms.tenantId, tid), eq(rooms.id, roomId)))
          .limit(1)
      );
      return row ?? null;
    },

    async createRoom(input: {
      name: string;
      description?: string | null;
      welcomeMessage?: string | null;
      passwordHash?: string | null;
      isPasswordProtected?: boolean;
      minLikes?: number;
      maxUsers?: number;
      voiceEnabled?: boolean;
      maxMics?: number;
      micMinLikes?: number;
      isTemporary?: boolean;
      isDefault?: boolean;
      color?: string;
      createdByMemberId?: number | null;
    }) {
      const now = new Date();
      const maxMics = Math.max(0, Math.min(10, Math.trunc(input.maxMics ?? 5)));
      const [res] = await db.insert(rooms).values({
        tenantId: tid,
        name: input.name.trim(),
        description: input.description ?? null,
        welcomeMessage: input.welcomeMessage ?? null,
        passwordHash: input.passwordHash ?? null,
        isPasswordProtected: input.isPasswordProtected ?? false,
        minLikes: input.minLikes ?? 0,
        maxUsers: input.maxUsers ?? 50,
        voiceEnabled: input.voiceEnabled ?? true,
        maxMics,
        micMinLikes: input.micMinLikes ?? 0,
        isTemporary: input.isTemporary ?? false,
        isFrozen: false,
        isDefault: input.isDefault ?? false,
        color: input.color ?? '#d97706',
        createdByMemberId: input.createdByMemberId ?? null,
        lastActivityAt: now,
        createdAt: now,
      });

      const roomId = Number(res.insertId);
      const slotsToCreate = Math.max(5, maxMics);
      for (let slot = 0; slot < slotsToCreate; slot++) {
        await db.insert(roomMics).values({
          tenantId: tid,
          roomId,
          slotIndex: slot,
          holderMemberId: null,
          isMutedByMod: false,
          isSpeaking: false,
          updatedAt: now,
        });
      }

      return this.getRoomById(roomId);
    },

    async updateRoom(
      roomId: number,
      patch: Partial<Omit<typeof rooms.$inferInsert, 'id' | 'tenantId'>>
    ) {
      await db
        .update(rooms)
        .set(patch)
        .where(and(eq(rooms.tenantId, tid), eq(rooms.id, roomId)));
      return this.getRoomById(roomId);
    },

    async deleteRoom(roomId: number): Promise<boolean> {
      const room = await this.getRoomById(roomId);
      if (!room || room.isDefault) return false;
      await db
        .delete(roomMics)
        .where(and(eq(roomMics.tenantId, tid), eq(roomMics.roomId, roomId)));
      const [res] = await db
        .delete(rooms)
        .where(and(eq(rooms.tenantId, tid), eq(rooms.id, roomId)));
      return res.affectedRows > 0;
    },

    async cleanupEmptyTempRooms(): Promise<number> {
      const graceCutoff = new Date(Date.now() - 60_000);
      const tempRooms = await db
        .select()
        .from(rooms)
        .where(
          and(
            eq(rooms.tenantId, tid),
            eq(rooms.isTemporary, true),
            eq(rooms.isDefault, false)
          )
        );

      if (tempRooms.length === 0) return 0;

      const onlineCutoff = new Date(Date.now() - 45_000);
      const activeMembers = await db
        .select({ currentRoomId: tenantMembers.currentRoomId })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tid),
            gte(tenantMembers.lastSeenAt, onlineCutoff)
          )
        );

      const occupiedRoomIds = new Set(
        activeMembers.map((m) => m.currentRoomId).filter((id): id is number => id !== null)
      );

      const toDelete = tempRooms
        .filter((r) => !occupiedRoomIds.has(r.id) && r.lastActivityAt < graceCutoff)
        .map((r) => r.id);

      if (toDelete.length === 0) return 0;

      await db
        .delete(roomMics)
        .where(and(eq(roomMics.tenantId, tid), inArray(roomMics.roomId, toDelete)));
      const [res] = await db
        .delete(rooms)
        .where(and(eq(rooms.tenantId, tid), inArray(rooms.id, toDelete)));
      return res.affectedRows;
    },

    async listRoomMics(roomId: number) {
      return db
        .select()
        .from(roomMics)
        .where(and(eq(roomMics.tenantId, tid), eq(roomMics.roomId, roomId)))
        .orderBy(asc(roomMics.slotIndex));
    },

    async setRoomMic(
      roomId: number,
      slotIndex: number,
      patch: {
        holderMemberId?: number | null;
        isMutedByMod?: boolean;
        isSpeaking?: boolean;
      }
    ) {
      await db
        .update(roomMics)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(roomMics.tenantId, tid),
            eq(roomMics.roomId, roomId),
            eq(roomMics.slotIndex, slotIndex)
          )
        );
      return this.listRoomMics(roomId);
    },

    // ========================
    // Messages & PM
    // ========================
    async getMessageById(messageId: number, roomId?: number) {
      const conds: SQL[] = [
        eq(messages.tenantId, tid),
        eq(messages.id, messageId),
        eq(messages.isDeleted, false),
      ];
      if (roomId !== undefined) {
        conds.push(eq(messages.roomId, roomId));
      }
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(messages)
          .where(and(...conds))
          .limit(1)
      );
      return row ?? null;
    },

    async getLatestMessageId(roomId: number): Promise<number> {
      const [row] = await withDbRetry(() =>
        db
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.tenantId, tid),
              eq(messages.roomId, roomId),
              eq(messages.isDeleted, false)
            )
          )
          .orderBy(desc(messages.id))
          .limit(1)
      );
      return row ? Number(row.id) : 0;
    },

    async getEarliestActiveSessionCreatedAtMap(
      memberIds: number[]
    ): Promise<Map<number, Date>> {
      const map = new Map<number, Date>();
      const uniqueIds = Array.from(
        new Set(memberIds.filter((id) => Number.isSafeInteger(id) && id > 0))
      );
      if (uniqueIds.length === 0) return map;
      const now = new Date();
      const rows = await withDbRetry(() =>
        db
          .select({
            memberId: tenantSessions.memberId,
            createdAt: tenantSessions.createdAt,
          })
          .from(tenantSessions)
          .where(
            and(
              eq(tenantSessions.tenantId, tid),
              inArray(tenantSessions.memberId, uniqueIds),
              eq(tenantSessions.isRevoked, false),
              gt(tenantSessions.expiresAt, now)
            )
          )
      );
      for (const r of rows) {
        const prev = map.get(r.memberId);
        if (!prev || r.createdAt.getTime() < prev.getTime()) {
          map.set(r.memberId, r.createdAt);
        }
      }
      return map;
    },

    async listMessagesAfter(
      roomId: number,
      afterId = 0,
      limit = 50,
      opts?: { minCreatedAt?: Date; viewerMemberId?: number }
    ) {
      const whisperFilter = opts?.viewerMemberId
        ? or(
            isNull(messages.whisperTargetMemberId),
            eq(messages.senderMemberId, opts.viewerMemberId),
            eq(messages.whisperTargetMemberId, opts.viewerMemberId)
          )
        : isNull(messages.whisperTargetMemberId);

      if (afterId <= 0) {
        const conds: SQL[] = [
          eq(messages.tenantId, tid),
          eq(messages.roomId, roomId),
          eq(messages.isDeleted, false),
        ];
        if (whisperFilter) conds.push(whisperFilter);
        if (opts?.minCreatedAt) {
          conds.push(gte(messages.createdAt, opts.minCreatedAt));
        }
        const rows = await withDbRetry(() =>
          db
            .select()
            .from(messages)
            .where(and(...conds))
            .orderBy(desc(messages.id))
            .limit(limit)
        );
        return rows.reverse();
      }
      const recentEditCutoff = new Date(Date.now() - 25_000);
      const conds: SQL[] = [
        eq(messages.tenantId, tid),
        eq(messages.roomId, roomId),
        eq(messages.isDeleted, false),
        or(gt(messages.id, afterId), gte(messages.editedAt, recentEditCutoff))!,
      ];
      if (whisperFilter) conds.push(whisperFilter);
      if (opts?.minCreatedAt) {
        conds.push(gte(messages.createdAt, opts.minCreatedAt));
      }
      return withDbRetry(() =>
        db
          .select()
          .from(messages)
          .where(and(...conds))
          .orderBy(asc(messages.id))
          .limit(limit)
      );
    },

    async listRecentRoomReactions(roomId: number, limit = 25) {
      return withDbRetry(() =>
        db
          .select({
            id: messages.id,
            reactionsJson: messages.reactionsJson,
          })
          .from(messages)
          .where(
            and(
              eq(messages.tenantId, tid),
              eq(messages.roomId, roomId),
              eq(messages.isDeleted, false),
              isNotNull(messages.reactionsJson)
            )
          )
          .orderBy(desc(messages.id))
          .limit(limit)
      );
    },

    async insertMessage(input: {
      roomId: number;
      senderMemberId: number;
      senderNickSnapshot: string;
      senderRankSnapshot?: string | null;
      senderColorSnapshot?: string | null;
      senderFontSnapshot?: string | null;
      platformBadge?: string | null;
      kind?: 'text' | 'image' | 'system' | 'gift' | 'quiz' | 'poll' | 'announcement';
      content: string;
      mediaId?: string | null;
      replyToMessageId?: number | null;
      whisperTargetMemberId?: number | null;
      mentionsJson?: string[] | null;
      metadataJson?: Record<string, unknown> | null;
    }) {
      const now = new Date();
      const [res] = await db.insert(messages).values({
        tenantId: tid,
        roomId: input.roomId,
        senderMemberId: input.senderMemberId,
        senderNickSnapshot: input.senderNickSnapshot,
        senderRankSnapshot: input.senderRankSnapshot ?? null,
        senderColorSnapshot: input.senderColorSnapshot ?? null,
        senderFontSnapshot: input.senderFontSnapshot ?? null,
        platformBadge: input.platformBadge ?? null,
        kind: input.kind ?? 'text',
        content: input.content,
        mediaId: input.mediaId ?? null,
        replyToMessageId: input.replyToMessageId ?? null,
        whisperTargetMemberId: input.whisperTargetMemberId ?? null,
        mentionsJson: input.mentionsJson ?? null,
        metadataJson: input.metadataJson ?? null,
        isDeleted: false,
        createdAt: now,
      });

      const [row] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.tenantId, tid), eq(messages.id, Number(res.insertId))))
        .limit(1);
      return row;
    },

    async softDeleteMessage(messageId: number, actorMemberId: number): Promise<boolean> {
      const [res] = await db
        .update(messages)
        .set({ isDeleted: true, deletedByMemberId: actorMemberId })
        .where(and(eq(messages.tenantId, tid), eq(messages.id, messageId)));
      return res.affectedRows > 0;
    },

    async deleteMemberMessages(
      targetMemberId: number,
      actorMemberId: number,
      roomId?: number
    ): Promise<number> {
      const conds: SQL[] = [
        eq(messages.tenantId, tid),
        eq(messages.senderMemberId, targetMemberId),
      ];
      if (roomId !== undefined) conds.push(eq(messages.roomId, roomId));
      const [res] = await db
        .update(messages)
        .set({ isDeleted: true, deletedByMemberId: actorMemberId })
        .where(and(...conds));
      return res.affectedRows;
    },

    async listStaleRoomOccupants(staleAfterMs = 180_000, limit = 25) {
      const cutoff = new Date(Date.now() - staleAfterMs);
      return db
        .select()
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tid),
            isNotNull(tenantMembers.currentRoomId),
            lt(tenantMembers.lastSeenAt, cutoff)
          )
        )
        .limit(limit);
    },

    async listPrivateMessagesAfter(
      memberId: number,
      afterId = 0,
      limit = 50,
      opts?: { minCreatedAt?: Date }
    ) {
      const baseConds: SQL[] = [
        eq(privateMessages.tenantId, tid),
        eq(privateMessages.isDeleted, false),
        or(
          eq(privateMessages.toMemberId, memberId),
          eq(privateMessages.fromMemberId, memberId)
        )!,
      ];
      if (opts?.minCreatedAt) {
        baseConds.push(gte(privateMessages.createdAt, opts.minCreatedAt));
      }
      if (afterId <= 0) {
        const rows = await db
          .select()
          .from(privateMessages)
          .where(and(...baseConds))
          .orderBy(desc(privateMessages.id))
          .limit(limit);
        return rows.reverse();
      }
      return db
        .select()
        .from(privateMessages)
        .where(and(...baseConds, gt(privateMessages.id, afterId)))
        .orderBy(asc(privateMessages.id))
        .limit(limit);
    },

    async markAllPrivateMessagesRead(memberId: number): Promise<number> {
      const [res] = await db
        .update(privateMessages)
        .set({ isRead: true })
        .where(
          and(
            eq(privateMessages.tenantId, tid),
            eq(privateMessages.toMemberId, memberId),
            eq(privateMessages.isRead, false)
          )
        );
      return res.affectedRows;
    },

    async insertPrivateMessage(input: {
      fromMemberId: number;
      toMemberId: number;
      kind?: 'text' | 'image' | 'gift' | 'warning';
      content: string;
      mediaId?: string | null;
      isForcedOverride?: boolean;
    }) {
      const now = new Date();
      const [res] = await db.insert(privateMessages).values({
        tenantId: tid,
        fromMemberId: input.fromMemberId,
        toMemberId: input.toMemberId,
        kind: input.kind ?? 'text',
        content: input.content,
        mediaId: input.mediaId ?? null,
        isForcedOverride: input.isForcedOverride ?? false,
        isRead: false,
        isDeleted: false,
        createdAt: now,
      });

      const [row] = await db
        .select()
        .from(privateMessages)
        .where(
          and(
            eq(privateMessages.tenantId, tid),
            eq(privateMessages.id, Number(res.insertId))
          )
        )
        .limit(1);
      return row;
    },

    // ========================
    // Word Filters
    // ========================
    async listWordFilters(onlyActive = true) {
      const conds: SQL[] = [eq(wordFilters.tenantId, tid)];
      if (onlyActive) conds.push(eq(wordFilters.isActive, true));
      return withDbRetry(() =>
        db
          .select()
          .from(wordFilters)
          .where(and(...conds))
          .orderBy(asc(wordFilters.id))
      );
    },

    async upsertWordFilter(input: {
      id?: number;
      pattern: string;
      matchType?: 'exact' | 'substring' | 'regex';
      action?: 'replace' | 'block' | 'warn' | 'mute' | 'ban';
      replacement?: string;
      muteDurationMinutes?: number | null;
      isActive?: boolean;
    }) {
      const norm = normalizeArabicText(input.pattern);
      if (input.id) {
        await db
          .update(wordFilters)
          .set({
            pattern: input.pattern,
            normalizedPattern: norm,
            matchType: input.matchType ?? 'substring',
            action: input.action ?? 'replace',
            replacement: input.replacement ?? '***',
            muteDurationMinutes: input.muteDurationMinutes ?? null,
            isActive: input.isActive ?? true,
          })
          .where(and(eq(wordFilters.tenantId, tid), eq(wordFilters.id, input.id)));
        const [row] = await db
          .select()
          .from(wordFilters)
          .where(and(eq(wordFilters.tenantId, tid), eq(wordFilters.id, input.id)))
          .limit(1);
        return row;
      }

      const [res] = await db.insert(wordFilters).values({
        tenantId: tid,
        pattern: input.pattern,
        normalizedPattern: norm,
        matchType: input.matchType ?? 'substring',
        action: input.action ?? 'replace',
        replacement: input.replacement ?? '***',
        muteDurationMinutes: input.muteDurationMinutes ?? null,
        isActive: input.isActive ?? true,
        createdAt: new Date(),
      });
      const [row] = await db
        .select()
        .from(wordFilters)
        .where(and(eq(wordFilters.tenantId, tid), eq(wordFilters.id, Number(res.insertId))))
        .limit(1);
      return row;
    },

    async deleteWordFilter(filterId: number): Promise<boolean> {
      const [res] = await db
        .delete(wordFilters)
        .where(and(eq(wordFilters.tenantId, tid), eq(wordFilters.id, filterId)));
      return res.affectedRows > 0;
    },

    // ========================
    // Media (Isolated MEDIUMBLOB)
    // ========================
    async insertMedia(input: {
      id: string;
      uploaderMemberId: number | null;
      kind:
        | 'avatar'
        | 'cover'
        | 'banner'
        | 'chat'
        | 'wall'
        | 'room'
        | 'logo'
        | 'gift'
        | 'smiley'
        | 'announcement'
        | 'moment';
      mimeType: string;
      sizeBytes: number;
      data: Buffer;
    }) {
      const now = new Date();
      await db.insert(tenantMedia).values({
        id: input.id,
        tenantId: tid,
        uploaderMemberId: input.uploaderMemberId,
        kind: input.kind,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        data: input.data,
        createdAt: now,
      });
      return { id: input.id, tenantId: tid, mimeType: input.mimeType, sizeBytes: input.sizeBytes };
    },

    async getMediaById(mediaId: string) {
      const [row] = await db
        .select()
        .from(tenantMedia)
        .where(and(eq(tenantMedia.tenantId, tid), eq(tenantMedia.id, mediaId)))
        .limit(1);
      return row ?? null;
    },

    async deleteMediaById(mediaId: string): Promise<boolean> {
      const [res] = await db
        .delete(tenantMedia)
        .where(and(eq(tenantMedia.tenantId, tid), eq(tenantMedia.id, mediaId)));
      return res.affectedRows > 0;
    },

    // ========================
    // Banners, Gifts, Audit, Watch, Social
    // ========================
    async listBanners(placement?: 'login_top' | 'chat_top' | 'sidebar') {
      const conds: SQL[] = [eq(banners.tenantId, tid), eq(banners.isActive, true)];
      if (placement) conds.push(eq(banners.placement, placement));
      return db
        .select()
        .from(banners)
        .where(and(...conds))
        .orderBy(asc(banners.sortOrder), desc(banners.id));
    },

    async upsertBanner(input: {
      id?: number;
      title: string;
      placement: 'login_top' | 'chat_top' | 'sidebar';
      mediaId?: string | null;
      linkUrl?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    }) {
      if (input.id) {
        await db
          .update(banners)
          .set({
            title: input.title,
            placement: input.placement,
            mediaId: input.mediaId ?? null,
            linkUrl: input.linkUrl ?? null,
            sortOrder: input.sortOrder ?? 0,
            isActive: input.isActive ?? true,
          })
          .where(and(eq(banners.tenantId, tid), eq(banners.id, input.id)));
        const [row] = await db
          .select()
          .from(banners)
          .where(and(eq(banners.tenantId, tid), eq(banners.id, input.id)))
          .limit(1);
        return row;
      }
      const [res] = await db.insert(banners).values({
        tenantId: tid,
        title: input.title,
        placement: input.placement,
        mediaId: input.mediaId ?? null,
        linkUrl: input.linkUrl ?? null,
        sortOrder: input.sortOrder ?? 0,
        isActive: input.isActive ?? true,
        createdAt: new Date(),
      });
      const [row] = await db
        .select()
        .from(banners)
        .where(and(eq(banners.tenantId, tid), eq(banners.id, Number(res.insertId))))
        .limit(1);
      return row;
    },

    async deleteBanner(bannerId: number): Promise<boolean> {
      const [res] = await db
        .delete(banners)
        .where(and(eq(banners.tenantId, tid), eq(banners.id, bannerId)));
      return res.affectedRows > 0;
    },

    async listGifts() {
      return db
        .select()
        .from(gifts)
        .where(and(eq(gifts.tenantId, tid), eq(gifts.isActive, true)))
        .orderBy(asc(gifts.pointsValue));
    },

    async upsertGift(input: {
      id?: number;
      name: string;
      iconEmoji?: string;
      mediaId?: string | null;
      pointsValue?: number;
      animationStyle?: string;
      isActive?: boolean;
    }) {
      if (input.id) {
        await db
          .update(gifts)
          .set({
            name: input.name,
            iconEmoji: input.iconEmoji ?? '🎁',
            mediaId: input.mediaId ?? null,
            pointsValue: input.pointsValue ?? 10,
            animationStyle: input.animationStyle ?? 'sparkle',
            isActive: input.isActive ?? true,
          })
          .where(and(eq(gifts.tenantId, tid), eq(gifts.id, input.id)));
        const [row] = await db
          .select()
          .from(gifts)
          .where(and(eq(gifts.tenantId, tid), eq(gifts.id, input.id)))
          .limit(1);
        return row;
      }
      const [res] = await db.insert(gifts).values({
        tenantId: tid,
        name: input.name,
        iconEmoji: input.iconEmoji ?? '🎁',
        mediaId: input.mediaId ?? null,
        pointsValue: input.pointsValue ?? 10,
        animationStyle: input.animationStyle ?? 'sparkle',
        isActive: input.isActive ?? true,
        createdAt: new Date(),
      });
      const [row] = await db
        .select()
        .from(gifts)
        .where(and(eq(gifts.tenantId, tid), eq(gifts.id, Number(res.insertId))))
        .limit(1);
      return row;
    },

    async sendGiftTransaction(input: {
      giftId: number;
      senderMemberId: number;
      receiverMemberId: number;
      roomId?: number | null;
      note?: string | null;
    }) {
      const [gift] = await db
        .select()
        .from(gifts)
        .where(and(eq(gifts.tenantId, tid), eq(gifts.id, input.giftId)))
        .limit(1);
      if (!gift) {
        throw new DalError('NOT_FOUND', 404, 'الهدية غير موجودة');
      }
      const now = new Date();
      const [res] = await db.insert(giftTransactions).values({
        tenantId: tid,
        giftId: gift.id,
        senderMemberId: input.senderMemberId,
        receiverMemberId: input.receiverMemberId,
        roomId: input.roomId ?? null,
        note: input.note ?? null,
        pointsAwarded: gift.pointsValue,
        createdAt: now,
      });

      await db
        .update(tenantMembers)
        .set({ points: sql`${tenantMembers.points} + ${gift.pointsValue}` })
        .where(
          and(
            eq(tenantMembers.tenantId, tid),
            eq(tenantMembers.id, input.receiverMemberId)
          )
        );

      return { transactionId: Number(res.insertId), gift };
    },

    async writeAuditLog(input: {
      actorPlatformUserId?: number | null;
      actorMemberId?: number | null;
      actorLabel: string;
      action: string;
      targetType?: string | null;
      targetId?: string | null;
      targetLabel?: string | null;
      reason?: string | null;
      metadataJson?: Record<string, unknown> | null;
    }) {
      const [res] = await db.insert(auditLogs).values({
        tenantId: tid,
        actorPlatformUserId: input.actorPlatformUserId ?? null,
        actorMemberId: input.actorMemberId ?? null,
        actorLabel: input.actorLabel,
        action: input.action,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        targetLabel: input.targetLabel ?? null,
        reason: input.reason ?? null,
        metadataJson: input.metadataJson ?? null,
        createdAt: new Date(),
      });
      return Number(res.insertId);
    },

    async listAuditLogs(limit = 100) {
      return db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.tenantId, tid))
        .orderBy(desc(auditLogs.id))
        .limit(limit);
    },

    async writeWatchLog(input: {
      targetMemberId: number;
      watcherMemberId?: number | null;
      eventType: string;
      summary: string;
      roomId?: number | null;
    }) {
      const [res] = await db.insert(watchLogs).values({
        tenantId: tid,
        targetMemberId: input.targetMemberId,
        watcherMemberId: input.watcherMemberId ?? null,
        eventType: input.eventType,
        summary: input.summary,
        roomId: input.roomId ?? null,
        createdAt: new Date(),
      });
      return Number(res.insertId);
    },

    async listWatchLogs(targetMemberId?: number, limit = 100) {
      const conds: SQL[] = [eq(watchLogs.tenantId, tid)];
      if (targetMemberId !== undefined) {
        conds.push(eq(watchLogs.targetMemberId, targetMemberId));
      }
      return db
        .select()
        .from(watchLogs)
        .where(and(...conds))
        .orderBy(desc(watchLogs.id))
        .limit(limit);
    },

    async isIgnored(memberId: number, ignoredMemberId: number): Promise<boolean> {
      const [row] = await db
        .select({ id: memberIgnores.id })
        .from(memberIgnores)
        .where(
          and(
            eq(memberIgnores.tenantId, tid),
            eq(memberIgnores.memberId, memberId),
            eq(memberIgnores.ignoredMemberId, ignoredMemberId)
          )
        )
        .limit(1);
      return Boolean(row);
    },

    async toggleIgnore(memberId: number, ignoredMemberId: number): Promise<boolean> {
      const exists = await this.isIgnored(memberId, ignoredMemberId);
      if (exists) {
        await db
          .delete(memberIgnores)
          .where(
            and(
              eq(memberIgnores.tenantId, tid),
              eq(memberIgnores.memberId, memberId),
              eq(memberIgnores.ignoredMemberId, ignoredMemberId)
            )
          );
        return false;
      }
      await db.insert(memberIgnores).values({
        tenantId: tid,
        memberId,
        ignoredMemberId,
        createdAt: new Date(),
      });
      return true;
    },

    async listIgnoredIds(memberId: number): Promise<number[]> {
      const rows = await db
        .select({ ignoredMemberId: memberIgnores.ignoredMemberId })
        .from(memberIgnores)
        .where(
          and(eq(memberIgnores.tenantId, tid), eq(memberIgnores.memberId, memberId))
        );
      return rows.map((r) => r.ignoredMemberId);
    },

    async giveLike(
      likerMemberId: number,
      targetMemberId: number,
      cooldownMinutes = 10
    ): Promise<{ liked: boolean; likesCount: number; retryAfterSeconds?: number }> {
      const cooldownMs = Math.max(0, cooldownMinutes) * 60 * 1000;
      const cutoff = new Date(Date.now() - cooldownMs);
      const [recent] = await db
        .select({ id: memberLikes.id, createdAt: memberLikes.createdAt })
        .from(memberLikes)
        .where(
          and(
            eq(memberLikes.tenantId, tid),
            eq(memberLikes.likerMemberId, likerMemberId),
            eq(memberLikes.targetMemberId, targetMemberId),
            gte(memberLikes.createdAt, cutoff)
          )
        )
        .orderBy(desc(memberLikes.id))
        .limit(1);

      if (recent) {
        const target = await this.getMemberById(targetMemberId);
        const remainingMs = Math.max(
          0,
          recent.createdAt.getTime() + cooldownMs - Date.now()
        );
        return {
          liked: false,
          likesCount: target?.likesCount ?? 0,
          retryAfterSeconds: Math.ceil(remainingMs / 1000),
        };
      }

      await db.insert(memberLikes).values({
        tenantId: tid,
        likerMemberId,
        targetMemberId,
        createdAt: new Date(),
      });
      await db
        .update(tenantMembers)
        .set({ likesCount: sql`${tenantMembers.likesCount} + 1` })
        .where(
          and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.id, targetMemberId))
        );
      const updated = await this.getMemberById(targetMemberId);
      return { liked: true, likesCount: updated?.likesCount ?? 0 };
    },

    async createAlert(input: {
      fromMemberId?: number | null;
      toMemberId: number;
      isOfficialWarning?: boolean;
      message: string;
    }) {
      const [res] = await db.insert(memberAlerts).values({
        tenantId: tid,
        fromMemberId: input.fromMemberId ?? null,
        toMemberId: input.toMemberId,
        isOfficialWarning: input.isOfficialWarning ?? false,
        message: input.message.slice(0, 255),
        isRead: false,
        createdAt: new Date(),
      });
      return Number(res.insertId);
    },

    async listAlertsAfter(
      memberId: number,
      afterId = 0,
      limit = 30,
      opts?: { onlyUnread?: boolean }
    ) {
      const baseConds: SQL[] = [
        eq(memberAlerts.tenantId, tid),
        eq(memberAlerts.toMemberId, memberId),
      ];
      if (opts?.onlyUnread) {
        baseConds.push(eq(memberAlerts.isRead, false));
      }
      if (afterId <= 0) {
        const rows = await db
          .select()
          .from(memberAlerts)
          .where(and(...baseConds))
          .orderBy(desc(memberAlerts.id))
          .limit(limit);
        return rows.reverse();
      }
      return db
        .select()
        .from(memberAlerts)
        .where(and(...baseConds, gt(memberAlerts.id, afterId)))
        .orderBy(asc(memberAlerts.id))
        .limit(limit);
    },

    async markAlertsRead(memberId: number, alertIds?: number[]): Promise<number> {
      const conds: SQL[] = [
        eq(memberAlerts.tenantId, tid),
        eq(memberAlerts.toMemberId, memberId),
        eq(memberAlerts.isRead, false),
      ];
      if (alertIds && alertIds.length > 0) {
        conds.push(inArray(memberAlerts.id, alertIds));
      }
      const [res] = await db
        .update(memberAlerts)
        .set({ isRead: true })
        .where(and(...conds));
      return res.affectedRows;
    },

    async createAnnouncement(input: {
      senderMemberId?: number | null;
      senderLabel: string;
      message: string;
      supersOnly?: boolean;
      expiresAt?: Date | null;
    }) {
      const [res] = await db.insert(announcements).values({
        tenantId: tid,
        senderMemberId: input.senderMemberId ?? null,
        senderLabel: input.senderLabel,
        message: input.message,
        supersOnly: input.supersOnly ?? false,
        expiresAt: input.expiresAt ?? null,
        createdAt: new Date(),
      });
      return Number(res.insertId);
    },

    async getLatestAnnouncement(includeStaffOnly: boolean) {
      const now = new Date();
      const conds: SQL[] = [
        eq(announcements.tenantId, tid),
        or(isNull(announcements.expiresAt), gt(announcements.expiresAt, now))!,
      ];
      if (!includeStaffOnly) {
        conds.push(eq(announcements.supersOnly, false));
      }
      const [row] = await db
        .select()
        .from(announcements)
        .where(and(...conds))
        .orderBy(desc(announcements.id))
        .limit(1);
      return row ?? null;
    },

    async getLatestWallPostId(): Promise<number> {
      const [row] = await db
        .select({ maxId: sql<number>`COALESCE(MAX(${wallPosts.id}), 0)` })
        .from(wallPosts)
        .where(eq(wallPosts.tenantId, tid));
      return Number(row?.maxId ?? 0);
    },

    /**
     * Counts EVERY wall post created after `afterWallPostId` (excluding own posts),
     * including overflow posts archived beyond the 100-post live cap, so unread notifications
     * accurately reflect total passed posts (e.g. 259) until the user opens the Wall.
     */
    async getWallUnreadStats(
      afterWallPostId: number,
      excludeMemberId?: number
    ): Promise<{ unreadCount: number; latestWallPostId: number }> {
      const latestWallPostId = await this.getLatestWallPostId();
      if (afterWallPostId <= 0 || latestWallPostId <= afterWallPostId) {
        return { unreadCount: 0, latestWallPostId };
      }
      const conds: SQL[] = [
        eq(wallPosts.tenantId, tid),
        gt(wallPosts.id, afterWallPostId),
      ];
      if (excludeMemberId && excludeMemberId > 0) {
        conds.push(ne(wallPosts.authorMemberId, excludeMemberId));
      }
      const [row] = await db
        .select({ cnt: sql<number>`COUNT(*)` })
        .from(wallPosts)
        .where(and(...conds));
      return {
        unreadCount: Number(row?.cnt ?? 0),
        latestWallPostId,
      };
    },

    // --- Scheduled Periodic Announcements ---
    async listScheduledAnnouncements() {
      return db
        .select()
        .from(scheduledAnnouncements)
        .where(eq(scheduledAnnouncements.tenantId, tid))
        .orderBy(desc(scheduledAnnouncements.id));
    },

    async getScheduledAnnouncementById(id: number) {
      const [row] = await db
        .select()
        .from(scheduledAnnouncements)
        .where(
          and(
            eq(scheduledAnnouncements.tenantId, tid),
            eq(scheduledAnnouncements.id, id)
          )
        )
        .limit(1);
      return row ?? null;
    },

    async createScheduledAnnouncement(input: {
      title: string;
      content: string;
      titleColor?: string;
      textColor?: string;
      bgColor?: string;
      avatarMediaId?: string | null;
      roomId?: number | null;
      intervalMinutes?: number;
      isActive?: boolean;
      createdByMemberId?: number | null;
    }) {
      const now = new Date();
      const [res] = await db.insert(scheduledAnnouncements).values({
        tenantId: tid,
        title: input.title.trim().slice(0, 100),
        content: input.content.trim().slice(0, 1200),
        titleColor: input.titleColor || '#dc2626',
        textColor: input.textColor || '#111827',
        bgColor: input.bgColor || '#fffbeb',
        avatarMediaId: input.avatarMediaId ?? null,
        roomId: input.roomId ?? null,
        intervalMinutes: Math.max(1, Math.min(1440, Math.trunc(input.intervalMinutes ?? 10))),
        isActive: input.isActive ?? true,
        lastSentAt: null,
        createdByMemberId: input.createdByMemberId ?? null,
        createdAt: now,
        updatedAt: now,
      });
      return this.getScheduledAnnouncementById(Number(res.insertId));
    },

    async updateScheduledAnnouncement(
      id: number,
      patch: Partial<Omit<typeof scheduledAnnouncements.$inferInsert, 'id' | 'tenantId'>>
    ) {
      await db
        .update(scheduledAnnouncements)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(scheduledAnnouncements.tenantId, tid),
            eq(scheduledAnnouncements.id, id)
          )
        );
      return this.getScheduledAnnouncementById(id);
    },

    async deleteScheduledAnnouncement(id: number): Promise<boolean> {
      const [res] = await db
        .delete(scheduledAnnouncements)
        .where(
          and(
            eq(scheduledAnnouncements.tenantId, tid),
            eq(scheduledAnnouncements.id, id)
          )
        );
      return res.affectedRows > 0;
    },

    async dispatchDueScheduledAnnouncements(tenantLogoMediaId: string | null): Promise<number> {
      const rows = await db
        .select()
        .from(scheduledAnnouncements)
        .where(
          and(
            eq(scheduledAnnouncements.tenantId, tid),
            eq(scheduledAnnouncements.isActive, true)
          )
        );
      if (rows.length === 0) return 0;

      const now = new Date();
      const due = rows.filter((a) => {
        if (!a.lastSentAt) return true;
        return now.getTime() - a.lastSentAt.getTime() >= a.intervalMinutes * 60_000;
      });
      if (due.length === 0) return 0;

      const allRooms = await this.listRooms();
      if (allRooms.length === 0) return 0;
      const roomMap = new Map(allRooms.map((r) => [r.id, r]));
      const onlineMembers = await this.listOnlineMembers({ includeStealth: true, limit: 500 });
      const activeRoomIds = Array.from(
        new Set(
          onlineMembers
            .map((m) => m.currentRoomId)
            .filter((rid): rid is number => rid !== null && roomMap.has(rid))
        )
      );
      if (activeRoomIds.length === 0) {
        const def = allRooms.find((r) => r.isDefault) ?? allRooms[0];
        if (def) activeRoomIds.push(def.id);
      }

      let dispatched = 0;
      for (const ann of due) {
        // Optimistic lock on lastSentAt so concurrent /sync calls never duplicate a scheduled broadcast
        const lockConds: SQL[] = [
          eq(scheduledAnnouncements.tenantId, tid),
          eq(scheduledAnnouncements.id, ann.id),
          eq(scheduledAnnouncements.isActive, true),
        ];
        if (ann.lastSentAt) {
          lockConds.push(eq(scheduledAnnouncements.lastSentAt, ann.lastSentAt));
        } else {
          lockConds.push(isNull(scheduledAnnouncements.lastSentAt));
        }
        const [upd] = await db
          .update(scheduledAnnouncements)
          .set({ lastSentAt: now, updatedAt: now })
          .where(and(...lockConds));
        if (upd.affectedRows === 0) continue;

        const targetRoomIds =
          ann.roomId && roomMap.has(ann.roomId) ? [ann.roomId] : activeRoomIds;
        for (const rid of targetRoomIds) {
          await this.insertMessage({
            roomId: rid,
            senderMemberId: ann.createdByMemberId ?? 0,
            senderNickSnapshot: ann.title,
            senderRankSnapshot: 'إعلان',
            senderColorSnapshot: ann.titleColor,
            kind: 'announcement',
            content: ann.content,
            metadataJson: {
              title: ann.title,
              titleColor: ann.titleColor,
              textColor: ann.textColor,
              bgColor: ann.bgColor,
              avatarMediaId: ann.avatarMediaId ?? tenantLogoMediaId ?? null,
              isPeriodic: true,
              announcementId: ann.id,
            },
          });
        }
        dispatched += 1;
      }
      return dispatched;
    },

    // --- Interactive & Animated Tenant Smileys ---
    async ensureDefaultSmileysSeeded(): Promise<void> {
      if (seededSmileysTenants.has(tid)) return;
      const [existing] = await db
        .select({ cnt: sql<number>`COUNT(*)` })
        .from(tenantSmileys)
        .where(eq(tenantSmileys.tenantId, tid));
      if (Number(existing?.cnt ?? 0) === 0) {
        const now = new Date();
        for (const s of DEFAULT_ANIMATED_SMILEYS) {
          try {
            await db.insert(tenantSmileys).values({
              tenantId: tid,
              code: s.code,
              label: s.label,
              mediaId: null,
              imageUrl: s.imageUrl,
              category: s.category,
              sortOrder: s.sortOrder,
              isActive: true,
              createdAt: now,
            });
          } catch {
            // ignore concurrent duplicate seed
          }
        }
      }
      seededSmileysTenants.add(tid);
    },

    async restoreDefaultSmileys(): Promise<number> {
      const now = new Date();
      let inserted = 0;
      for (const s of DEFAULT_ANIMATED_SMILEYS) {
        try {
          await db.insert(tenantSmileys).values({
            tenantId: tid,
            code: s.code,
            label: s.label,
            mediaId: null,
            imageUrl: s.imageUrl,
            category: s.category,
            sortOrder: s.sortOrder,
            isActive: true,
            createdAt: now,
          });
          inserted += 1;
        } catch {
          // code already exists — keep admin customization untouched
        }
      }
      seededSmileysTenants.add(tid);
      return inserted;
    },

    async listSmileys(onlyActive = true) {
      await this.ensureDefaultSmileysSeeded();
      const conds: SQL[] = [eq(tenantSmileys.tenantId, tid)];
      if (onlyActive) conds.push(eq(tenantSmileys.isActive, true));
      return db
        .select()
        .from(tenantSmileys)
        .where(and(...conds))
        .orderBy(asc(tenantSmileys.sortOrder), asc(tenantSmileys.id));
    },

    async createSmiley(input: {
      code: string;
      label: string;
      mediaId?: string | null;
      imageUrl?: string | null;
      category?: string;
      sortOrder?: number;
    }) {
      const now = new Date();
      const [res] = await db.insert(tenantSmileys).values({
        tenantId: tid,
        code: input.code.trim().slice(0, 32),
        label: input.label.trim().slice(0, 80),
        mediaId: input.mediaId ?? null,
        imageUrl: input.imageUrl ?? null,
        category: input.category || 'custom',
        sortOrder: input.sortOrder ?? 100,
        isActive: true,
        createdAt: now,
      });
      seededSmileysTenants.add(tid);
      const [row] = await db
        .select()
        .from(tenantSmileys)
        .where(and(eq(tenantSmileys.tenantId, tid), eq(tenantSmileys.id, Number(res.insertId))))
        .limit(1);
      return row ?? null;
    },

    async updateSmiley(
      id: number,
      patch: Partial<Omit<typeof tenantSmileys.$inferInsert, 'id' | 'tenantId'>>
    ) {
      await db
        .update(tenantSmileys)
        .set(patch)
        .where(and(eq(tenantSmileys.tenantId, tid), eq(tenantSmileys.id, id)));
      const [row] = await db
        .select()
        .from(tenantSmileys)
        .where(and(eq(tenantSmileys.tenantId, tid), eq(tenantSmileys.id, id)))
        .limit(1);
      return row ?? null;
    },

    async deleteSmiley(id: number): Promise<boolean> {
      const [res] = await db
        .delete(tenantSmileys)
        .where(and(eq(tenantSmileys.tenantId, tid), eq(tenantSmileys.id, id)));
      return res.affectedRows > 0;
    },

    // ========================
    // Name Gifts (Custom / Animated Icons Displayed In Front Of Names)
    // ========================
    async listNameGifts(onlyActive = true) {
      const conds: SQL[] = [eq(tenantNameGifts.tenantId, tid)];
      if (onlyActive) conds.push(eq(tenantNameGifts.isActive, true));
      return withDbRetry(() =>
        db
          .select()
          .from(tenantNameGifts)
          .where(and(...conds))
          .orderBy(asc(tenantNameGifts.sortOrder), asc(tenantNameGifts.id))
      );
    },

    async getNameGiftById(id: number) {
      const [row] = await db
        .select()
        .from(tenantNameGifts)
        .where(and(eq(tenantNameGifts.tenantId, tid), eq(tenantNameGifts.id, id)))
        .limit(1);
      return row ?? null;
    },

    async createNameGift(input: {
      name: string;
      mediaId?: string | null;
      imageUrl?: string | null;
      category?: string;
      pricePoints?: number;
      builtInKey?: string | null;
      sortOrder?: number;
    }) {
      const now = new Date();
      const [res] = await db.insert(tenantNameGifts).values({
        tenantId: tid,
        name: input.name.trim().slice(0, 80),
        mediaId: input.mediaId ?? null,
        imageUrl: input.imageUrl ?? null,
        category: input.category ?? 'classic',
        pricePoints: Math.max(0, Math.trunc(input.pricePoints ?? 0)),
        builtInKey: input.builtInKey ?? null,
        sortOrder: input.sortOrder ?? 100,
        isActive: true,
        createdAt: now,
      });
      return this.getNameGiftById(Number(res.insertId));
    },

    async restoreDefaultNameGifts(): Promise<number> {
      const existing = await this.listNameGifts(false);
      const existingKeys = new Set(
        existing
          .map((g) => g.builtInKey)
          .filter((k): k is string => typeof k === 'string' && k.length > 0)
      );
      const now = new Date();
      let inserted = 0;
      for (const seed of DEFAULT_NAME_GIFTS_PACK) {
        if (existingKeys.has(seed.builtInKey)) continue;
        await db.insert(tenantNameGifts).values({
          tenantId: tid,
          name: seed.name,
          mediaId: null,
          imageUrl: seed.imageUrl,
          category: seed.category,
          pricePoints: seed.pricePoints,
          builtInKey: seed.builtInKey,
          sortOrder: seed.sortOrder,
          isActive: true,
          createdAt: now,
        });
        inserted += 1;
      }
      return inserted;
    },

    async updateNameGift(
      id: number,
      patch: Partial<Omit<typeof tenantNameGifts.$inferInsert, 'id' | 'tenantId'>>
    ) {
      await db
        .update(tenantNameGifts)
        .set(patch)
        .where(and(eq(tenantNameGifts.tenantId, tid), eq(tenantNameGifts.id, id)));
      return this.getNameGiftById(id);
    },

    async deleteNameGift(id: number): Promise<boolean> {
      await db
        .update(tenantMembers)
        .set({ activeNameGiftId: null })
        .where(
          and(
            eq(tenantMembers.tenantId, tid),
            eq(tenantMembers.activeNameGiftId, id)
          )
        );
      const [res] = await db
        .delete(tenantNameGifts)
        .where(and(eq(tenantNameGifts.tenantId, tid), eq(tenantNameGifts.id, id)));
      return res.affectedRows > 0;
    },

    // ========================
    // Wall Manager (Admin Active Posts + Temp Archive)
    // ========================
    async listWallPostsForAdmin(limit = 200) {
      const rows = await db
        .select({
          post: wallPosts,
          authorNick: tenantMembers.nickname,
          authorDecoratedNick: tenantMembers.decoratedNick,
          authorAvatarMediaId: tenantMembers.avatarMediaId,
          authorIsGuest: tenantMembers.isGuest,
        })
        .from(wallPosts)
        .leftJoin(
          tenantMembers,
          and(
            eq(tenantMembers.tenantId, tid),
            eq(tenantMembers.id, wallPosts.authorMemberId)
          )
        )
        .where(and(eq(wallPosts.tenantId, tid), eq(wallPosts.isDeleted, false)))
        .orderBy(desc(wallPosts.isPinned), desc(wallPosts.id))
        .limit(Math.max(1, Math.min(500, limit)));
      return rows;
    },

    async setWallPostPinned(postId: number, isPinned: boolean): Promise<boolean> {
      const [res] = await db
        .update(wallPosts)
        .set({ isPinned })
        .where(and(eq(wallPosts.tenantId, tid), eq(wallPosts.id, postId)));
      return res.affectedRows > 0;
    },

    async deleteWallPostById(postId: number): Promise<boolean> {
      const [res] = await db
        .update(wallPosts)
        .set({ isDeleted: true, isPinned: false })
        .where(and(eq(wallPosts.tenantId, tid), eq(wallPosts.id, postId)));
      return res.affectedRows > 0;
    },

    async clearAllActiveWallPosts(): Promise<number> {
      const [res] = await db
        .update(wallPosts)
        .set({ isDeleted: true, isPinned: false })
        .where(and(eq(wallPosts.tenantId, tid), eq(wallPosts.isDeleted, false)));
      return res.affectedRows;
    },

    async listArchivedWallPosts(limit = 150) {
      const rows = await db
        .select({
          archive: wallPostsTempArchive,
          authorNick: tenantMembers.nickname,
          authorDecoratedNick: tenantMembers.decoratedNick,
        })
        .from(wallPostsTempArchive)
        .leftJoin(
          tenantMembers,
          and(
            eq(tenantMembers.tenantId, tid),
            eq(tenantMembers.id, wallPostsTempArchive.authorMemberId)
          )
        )
        .where(eq(wallPostsTempArchive.tenantId, tid))
        .orderBy(desc(wallPostsTempArchive.archivedAt), desc(wallPostsTempArchive.id))
        .limit(Math.max(1, Math.min(300, limit)));
      return rows;
    },

    async restoreArchivedWallPost(archiveId: number): Promise<boolean> {
      const [arch] = await db
        .select()
        .from(wallPostsTempArchive)
        .where(
          and(
            eq(wallPostsTempArchive.tenantId, tid),
            eq(wallPostsTempArchive.id, archiveId)
          )
        )
        .limit(1);
      if (!arch) return false;

      // Try to un-delete original row first; if it doesn't exist, re-insert cleanly
      const [upd] = await db
        .update(wallPosts)
        .set({ isDeleted: false })
        .where(
          and(eq(wallPosts.tenantId, tid), eq(wallPosts.id, arch.originalPostId))
        );

      if (upd.affectedRows === 0) {
        await db.insert(wallPosts).values({
          tenantId: tid,
          authorMemberId: arch.authorMemberId,
          content: arch.content,
          mediaId: arch.mediaId,
          youtubeUrl: arch.youtubeUrl,
          likesCount: arch.likesCount,
          likedByJson: [],
          commentsCount: arch.commentsCount,
          isPinned: false,
          isDeleted: false,
          createdAt: arch.originalCreatedAt,
        });
      }

      await db
        .delete(wallPostsTempArchive)
        .where(
          and(
            eq(wallPostsTempArchive.tenantId, tid),
            eq(wallPostsTempArchive.id, archiveId)
          )
        );
      return true;
    },

    async purgeWallArchive(): Promise<number> {
      const [res] = await db
        .delete(wallPostsTempArchive)
        .where(eq(wallPostsTempArchive.tenantId, tid));
      return res.affectedRows;
    },

    // ========================
    // Watch & Listen Party Sessions (Room & Private)
    // ========================
    async getWatchSessionById(sessionId: number) {
      const [row] = await db
        .select()
        .from(watchSessions)
        .where(
          and(
            eq(watchSessions.tenantId, tid),
            eq(watchSessions.id, sessionId)
          )
        )
        .limit(1);
      return row ?? null;
    },

    async listActiveWatchSessionsForViewer(roomId: number | null, memberId: number) {
      const conds: SQL[] = [];
      if (roomId && roomId > 0) {
        conds.push(
          and(
            eq(watchSessions.scopeType, 'room'),
            eq(watchSessions.roomId, roomId)
          )!
        );
      }
      conds.push(
        and(
          eq(watchSessions.scopeType, 'pm'),
          or(
            eq(watchSessions.hostMemberId, memberId),
            eq(watchSessions.peerMemberId, memberId)
          )!
        )!
      );

      return withDbRetry(() =>
        db
          .select()
          .from(watchSessions)
          .where(
            and(
              eq(watchSessions.tenantId, tid),
              eq(watchSessions.isActive, true),
              conds.length === 1 ? conds[0] : or(...conds)!
            )
          )
          .orderBy(desc(watchSessions.updatedAt))
          .limit(6)
      );
    },

    async startWatchSession(input: {
      scopeType: 'room' | 'pm';
      roomId?: number | null;
      peerMemberId?: number | null;
      hostMemberId: number;
      hostNickSnapshot: string;
      mode: 'url' | 'webrtc_tab' | 'local_file' | 'cloud_relay' | 'livekit';
      embedType:
        | 'youtube'
        | 'video'
        | 'embed'
        | 'live_tab'
        | 'live_file'
        | 'cloud_relay'
        | 'livekit';
      mediaUrl?: string | null;
      mediaTitle: string;
      mediaSummary?: string | null;
      accessCode?: string | null;
      relayMimeType?: string | null;
      relayDelaySec?: number;
      relayQuality?: string;
    }) {
      const now = new Date();
      // Deactivate any previous active watch session in the same room or PM pair
      if (input.scopeType === 'room' && input.roomId) {
        await db
          .update(watchSessions)
          .set({ isActive: false, updatedAt: now })
          .where(
            and(
              eq(watchSessions.tenantId, tid),
              eq(watchSessions.scopeType, 'room'),
              eq(watchSessions.roomId, input.roomId),
              eq(watchSessions.isActive, true)
            )
          );
      } else if (input.scopeType === 'pm' && input.peerMemberId) {
        await db
          .update(watchSessions)
          .set({ isActive: false, updatedAt: now })
          .where(
            and(
              eq(watchSessions.tenantId, tid),
              eq(watchSessions.scopeType, 'pm'),
              eq(watchSessions.isActive, true),
              or(
                and(
                  eq(watchSessions.hostMemberId, input.hostMemberId),
                  eq(watchSessions.peerMemberId, input.peerMemberId)
                )!,
                and(
                  eq(watchSessions.hostMemberId, input.peerMemberId),
                  eq(watchSessions.peerMemberId, input.hostMemberId)
                )!
              )!
            )
          );
      }

      const [res] = await db.insert(watchSessions).values({
        tenantId: tid,
        scopeType: input.scopeType,
        roomId: input.scopeType === 'room' ? (input.roomId ?? null) : null,
        peerMemberId: input.scopeType === 'pm' ? (input.peerMemberId ?? null) : null,
        hostMemberId: input.hostMemberId,
        hostNickSnapshot: input.hostNickSnapshot.slice(0, 120),
        coHostMemberId: null,
        coHostNickSnapshot: null,
        mode: input.mode,
        embedType: input.embedType,
        mediaUrl: input.mediaUrl ? input.mediaUrl.slice(0, 1000) : null,
        mediaTitle: input.mediaTitle.trim().slice(0, 180) || 'جلسة مشاهدة مشتركة',
        mediaSummary: input.mediaSummary ? input.mediaSummary.trim().slice(0, 240) : null,
        accessCode: input.accessCode ? input.accessCode.trim().slice(0, 32) : null,
        relayMimeType: input.relayMimeType ? input.relayMimeType.slice(0, 96) : null,
        relayDelaySec: Math.max(8, Math.min(30, Math.trunc(input.relayDelaySec ?? 20))),
        relayQuality: (input.relayQuality || '480p').slice(0, 16),
        relayLatestSeq: -1,
        isPlaying: true,
        playbackSec: 0,
        playbackUpdatedAt: now,
        reactionsJson: [],
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      return this.getWatchSessionById(Number(res.insertId));
    },

    async updateWatchSessionPlayback(
      sessionId: number,
      patch: {
        isPlaying?: boolean;
        playbackSec?: number;
        mediaTitle?: string;
        mediaSummary?: string | null;
        mediaUrl?: string | null;
        embedType?:
          | 'youtube'
          | 'video'
          | 'embed'
          | 'live_tab'
          | 'live_file'
          | 'cloud_relay'
          | 'livekit';
      }
    ) {
      const now = new Date();
      const setPayload: Partial<typeof watchSessions.$inferInsert> = {
        playbackUpdatedAt: now,
        updatedAt: now,
      };
      if (patch.isPlaying !== undefined) setPayload.isPlaying = patch.isPlaying;
      if (patch.playbackSec !== undefined) {
        setPayload.playbackSec = Math.max(0, Math.trunc(patch.playbackSec));
      }
      if (patch.mediaTitle !== undefined) {
        setPayload.mediaTitle = patch.mediaTitle.trim().slice(0, 180) || 'جلسة مشاهدة مشتركة';
      }
      if (patch.mediaSummary !== undefined) {
        setPayload.mediaSummary = patch.mediaSummary ? patch.mediaSummary.trim().slice(0, 240) : null;
      }
      if (patch.mediaUrl !== undefined) {
        setPayload.mediaUrl = patch.mediaUrl ? patch.mediaUrl.slice(0, 1000) : null;
      }
      if (patch.embedType !== undefined) {
        setPayload.embedType = patch.embedType;
      }

      await db
        .update(watchSessions)
        .set(setPayload)
        .where(
          and(
            eq(watchSessions.tenantId, tid),
            eq(watchSessions.id, sessionId),
            eq(watchSessions.isActive, true)
          )
        );
      return this.getWatchSessionById(sessionId);
    },

    async setWatchSessionCoHost(
      sessionId: number,
      coHostMemberId: number | null,
      coHostNickSnapshot: string | null
    ) {
      const now = new Date();
      await db
        .update(watchSessions)
        .set({
          coHostMemberId,
          coHostNickSnapshot: coHostNickSnapshot ? coHostNickSnapshot.slice(0, 120) : null,
          updatedAt: now,
        })
        .where(
          and(
            eq(watchSessions.tenantId, tid),
            eq(watchSessions.id, sessionId),
            eq(watchSessions.isActive, true)
          )
        );
      return this.getWatchSessionById(sessionId);
    },

    async appendWatchSessionReaction(
      sessionId: number,
      reaction: { emoji: string; nick: string }
    ) {
      const existing = await this.getWatchSessionById(sessionId);
      if (!existing || !existing.isActive) return null;
      const nowMs = Date.now();
      const cutoff = nowMs - 30_000;
      const prev = Array.isArray(existing.reactionsJson)
        ? existing.reactionsJson.filter((r) => r && typeof r.ts === 'number' && r.ts >= cutoff)
        : [];
      const next = [
        ...prev,
        {
          id: `${nowMs.toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
          emoji: reaction.emoji.slice(0, 12),
          nick: reaction.nick.slice(0, 48),
          ts: nowMs,
        },
      ].slice(-25);

      await db
        .update(watchSessions)
        .set({
          reactionsJson: next,
          updatedAt: new Date(nowMs),
        })
        .where(and(eq(watchSessions.tenantId, tid), eq(watchSessions.id, sessionId)));
      return next;
    },

    async stopWatchSession(sessionId: number): Promise<boolean> {
      const now = new Date();
      const [res] = await db
        .update(watchSessions)
        .set({ isActive: false, isPlaying: false, updatedAt: now })
        .where(
          and(
            eq(watchSessions.tenantId, tid),
            eq(watchSessions.id, sessionId)
          )
        );
      await db
        .delete(watchStreamChunks)
        .where(
          and(
            eq(watchStreamChunks.tenantId, tid),
            eq(watchStreamChunks.sessionId, sessionId)
          )
        )
        .catch(() => {});
      return res.affectedRows > 0;
    },

    async insertWatchStreamChunk(input: {
      sessionId: number;
      seq: number;
      mimeType: string;
      durationMs: number;
      data: Buffer;
    }) {
      const now = new Date();
      const safeSeq = Math.max(0, Math.trunc(input.seq));
      const safeMime = input.mimeType.trim().slice(0, 96) || 'video/webm;codecs=vp8,opus';
      const safeDur = Math.max(500, Math.min(15_000, Math.trunc(input.durationMs || 4000)));

      await db
        .insert(watchStreamChunks)
        .values({
          tenantId: tid,
          sessionId: input.sessionId,
          seq: safeSeq,
          mimeType: safeMime,
          durationMs: safeDur,
          sizeBytes: input.data.length,
          data: input.data,
          createdAt: now,
        })
        .onDuplicateKeyUpdate({
          set: {
            mimeType: safeMime,
            durationMs: safeDur,
            sizeBytes: input.data.length,
            data: input.data,
            createdAt: now,
          },
        });

      // Advance session latest seq & keep session heartbeat fresh
      await db
        .update(watchSessions)
        .set({
          relayMimeType: safeMime,
          relayLatestSeq: sql`GREATEST(${watchSessions.relayLatestSeq}, ${safeSeq})`,
          updatedAt: now,
        })
        .where(
          and(
            eq(watchSessions.tenantId, tid),
            eq(watchSessions.id, input.sessionId)
          )
        );

      // Keep rolling temporary buffer window (~24 chunks = ~96s) ONLY for cloud_relay chunks (skip pruning when seq >= 0 is an uploaded static file part, controlled by opts)
      const pruneBeforeSeq = safeSeq - 24;
      if (pruneBeforeSeq >= 0) {
        await db
          .delete(watchStreamChunks)
          .where(
            and(
              eq(watchStreamChunks.tenantId, tid),
              eq(watchStreamChunks.sessionId, input.sessionId),
              lt(watchStreamChunks.seq, pruneBeforeSeq)
            )
          )
          .catch(() => {});
      }
      const expiredCutoff = new Date(now.getTime() - 5 * 60_000);
      await db
        .delete(watchStreamChunks)
        .where(lt(watchStreamChunks.createdAt, expiredCutoff))
        .catch(() => {});

      return { seq: safeSeq, sizeBytes: input.data.length, createdAt: now };
    },

    async listWatchStreamChunkMeta(sessionId: number) {
      return withDbRetry(() =>
        db
          .select({
            seq: watchStreamChunks.seq,
            mimeType: watchStreamChunks.mimeType,
            durationMs: watchStreamChunks.durationMs,
            sizeBytes: watchStreamChunks.sizeBytes,
            createdAt: watchStreamChunks.createdAt,
          })
          .from(watchStreamChunks)
          .where(
            and(
              eq(watchStreamChunks.tenantId, tid),
              eq(watchStreamChunks.sessionId, sessionId)
            )
          )
          .orderBy(asc(watchStreamChunks.seq))
      );
    },

    async getWatchStreamChunk(sessionId: number, seq: number) {
      const [row] = await withDbRetry(() =>
        db
          .select()
          .from(watchStreamChunks)
          .where(
            and(
              eq(watchStreamChunks.tenantId, tid),
              eq(watchStreamChunks.sessionId, sessionId),
              eq(watchStreamChunks.seq, seq)
            )
          )
          .limit(1)
      );
      return row ?? null;
    },

    async insertWatchUploadedMediaPart(input: {
      sessionId: number;
      partIndex: number;
      mimeType: string;
      data: Buffer;
    }) {
      const now = new Date();
      const seq = Math.max(0, Math.trunc(input.partIndex));
      const safeMime = input.mimeType.trim().slice(0, 96) || 'video/mp4';
      await db
        .insert(watchStreamChunks)
        .values({
          tenantId: tid,
          sessionId: input.sessionId,
          seq,
          mimeType: safeMime,
          durationMs: 0,
          sizeBytes: input.data.length,
          data: input.data,
          createdAt: now,
        })
        .onDuplicateKeyUpdate({
          set: {
            mimeType: safeMime,
            sizeBytes: input.data.length,
            data: input.data,
            createdAt: now,
          },
        });
      await db
        .update(watchSessions)
        .set({
          relayMimeType: safeMime,
          relayLatestSeq: sql`GREATEST(${watchSessions.relayLatestSeq}, ${seq})`,
          updatedAt: now,
        })
        .where(and(eq(watchSessions.tenantId, tid), eq(watchSessions.id, input.sessionId)));
      return { seq, sizeBytes: input.data.length };
    },

    async listWatchUploadedMediaParts(sessionId: number) {
      return withDbRetry(() =>
        db
          .select()
          .from(watchStreamChunks)
          .where(
            and(
              eq(watchStreamChunks.tenantId, tid),
              eq(watchStreamChunks.sessionId, sessionId)
            )
          )
          .orderBy(asc(watchStreamChunks.seq))
      );
    },

    // ========================
    // Points Economy, Daily Streak & Rewards Store
    // ========================
    async awardMemberPoints(memberId: number, deltaPoints: number): Promise<number | null> {
      const delta = Math.trunc(deltaPoints);
      if (!memberId || delta === 0) return null;
      await db
        .update(tenantMembers)
        .set({
          points: sql`GREATEST(0, ${tenantMembers.points} + ${delta})`,
        })
        .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.id, memberId)));
      const [m] = await db
        .select({ points: tenantMembers.points })
        .from(tenantMembers)
        .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.id, memberId)))
        .limit(1);
      return m ? Number(m.points ?? 0) : null;
    },

    async getOrCreateMemberStreak(memberId: number) {
      const today = getServerDayKey(0);
      const [existing] = await db
        .select()
        .from(memberStreaks)
        .where(
          and(
            eq(memberStreaks.tenantId, tid),
            eq(memberStreaks.memberId, memberId)
          )
        )
        .limit(1);

      const now = new Date();
      if (!existing) {
        await db
          .insert(memberStreaks)
          .values({
            tenantId: tid,
            memberId,
            currentStreak: 0,
            longestStreak: 0,
            lastCheckinDate: null,
            missionsDate: today,
            dailyMessagesCount: 0,
            dailyLikesGiven: 0,
            dailyWallPosts: 0,
            claimedMissionsJson: [],
            updatedAt: now,
          })
          .catch(() => {});
        const [created] = await db
          .select()
          .from(memberStreaks)
          .where(
            and(
              eq(memberStreaks.tenantId, tid),
              eq(memberStreaks.memberId, memberId)
            )
          )
          .limit(1);
        return created;
      }

      // Reset daily mission counters automatically when a new day starts
      if (existing.missionsDate !== today) {
        await db
          .update(memberStreaks)
          .set({
            missionsDate: today,
            dailyMessagesCount: 0,
            dailyLikesGiven: 0,
            dailyWallPosts: 0,
            claimedMissionsJson: [],
            updatedAt: now,
          })
          .where(and(eq(memberStreaks.tenantId, tid), eq(memberStreaks.id, existing.id)));
        return {
          ...existing,
          missionsDate: today,
          dailyMessagesCount: 0,
          dailyLikesGiven: 0,
          dailyWallPosts: 0,
          claimedMissionsJson: [] as string[],
          updatedAt: now,
        };
      }
      return existing;
    },

    async recordDailyActivity(memberId: number, kind: 'message' | 'like' | 'wall'): Promise<void> {
      try {
        const streak = await this.getOrCreateMemberStreak(memberId);
        if (!streak) return;
        const now = new Date();
        if (kind === 'message') {
          await db
            .update(memberStreaks)
            .set({
              dailyMessagesCount: sql`${memberStreaks.dailyMessagesCount} + 1`,
              updatedAt: now,
            })
            .where(and(eq(memberStreaks.tenantId, tid), eq(memberStreaks.id, streak.id)));
        } else if (kind === 'like') {
          await db
            .update(memberStreaks)
            .set({
              dailyLikesGiven: sql`${memberStreaks.dailyLikesGiven} + 1`,
              updatedAt: now,
            })
            .where(and(eq(memberStreaks.tenantId, tid), eq(memberStreaks.id, streak.id)));
        } else if (kind === 'wall') {
          await db
            .update(memberStreaks)
            .set({
              dailyWallPosts: sql`${memberStreaks.dailyWallPosts} + 1`,
              updatedAt: now,
            })
            .where(and(eq(memberStreaks.tenantId, tid), eq(memberStreaks.id, streak.id)));
        }
      } catch {
        // non-blocking telemetry
      }
    },

    async buildMemberStreakSummary(memberId: number) {
      const [settings, streak] = await Promise.all([
        this.getSettings(),
        this.getOrCreateMemberStreak(memberId),
      ]);
      const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
      const today = getServerDayKey(0);
      const yesterday = getServerDayKey(-1);

      const lastDate = streak?.lastCheckinDate ?? null;
      const checkedInToday = lastDate === today;
      const effectiveStreak =
        lastDate === today || lastDate === yesterday ? Number(streak?.currentStreak ?? 0) : 0;
      const claimed = new Set<string>(streak?.claimedMissionsJson ?? []);
      const msgs = Number(streak?.dailyMessagesCount ?? 0);
      const likes = Number(streak?.dailyLikesGiven ?? 0);
      const posts = Number(streak?.dailyWallPosts ?? 0);

      const missions: DailyMissionStatus[] = [
        {
          key: 'checkin',
          labelAr: 'تسجيل الحضور اليومي',
          progress: checkedInToday ? 1 : 0,
          target: 1,
          rewardPoints: economy.dailyCheckinPoints,
          completed: checkedInToday,
          claimed: checkedInToday,
        },
        {
          key: 'messages_5',
          labelAr: 'شارك بـ 5 رسائل في الدردشة اليوم',
          progress: Math.min(5, msgs),
          target: 5,
          rewardPoints: economy.dailyMissionPoints,
          completed: msgs >= 5,
          claimed: claimed.has('messages_5'),
        },
        {
          key: 'give_like',
          labelAr: 'أرسل إعجاباً (لايك) لعضو اليوم',
          progress: Math.min(1, likes),
          target: 1,
          rewardPoints: economy.dailyMissionPoints,
          completed: likes >= 1,
          claimed: claimed.has('give_like'),
        },
        {
          key: 'wall_post',
          labelAr: 'انشر مشاركة جديدة في الحائط اليوم',
          progress: Math.min(1, posts),
          target: 1,
          rewardPoints: economy.dailyMissionPoints,
          completed: posts >= 1,
          claimed: claimed.has('wall_post'),
        },
      ];

      return {
        currentStreak: effectiveStreak,
        longestStreak: Number(streak?.longestStreak ?? 0),
        checkedInToday,
        todayDate: today,
        dailyMessagesCount: msgs,
        dailyLikesGiven: likes,
        dailyWallPosts: posts,
        missions,
        economy,
      };
    },

    async performDailyCheckin(memberId: number) {
      const settings = await this.getSettings();
      const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
      if (!economy.streakEnabled) {
        throw new DalError('FORBIDDEN', 403, 'نظام الحضور اليومي متوقف حالياً من الإدارة');
      }

      const streak = await this.getOrCreateMemberStreak(memberId);
      const today = getServerDayKey(0);
      const yesterday = getServerDayKey(-1);

      if (streak.lastCheckinDate === today) {
        throw new DalError('CONFLICT', 409, 'لقد سجّلت حضورك اليومي بالفعل اليوم! عُد غداً لمواصلة السلسلة.');
      }

      const nextStreak =
        streak.lastCheckinDate === yesterday ? Number(streak.currentStreak ?? 0) + 1 : 1;
      const nextLongest = Math.max(Number(streak.longestStreak ?? 0), nextStreak);
      const hit7Milestone = nextStreak > 0 && nextStreak % 7 === 0;
      const pointsEarned =
        economy.dailyCheckinPoints + (hit7Milestone ? economy.streak7BonusPoints : 0);

      await db
        .update(memberStreaks)
        .set({
          currentStreak: nextStreak,
          longestStreak: nextLongest,
          lastCheckinDate: today,
          updatedAt: new Date(),
        })
        .where(and(eq(memberStreaks.tenantId, tid), eq(memberStreaks.id, streak.id)));

      const newPointsBalance =
        pointsEarned > 0 ? await this.awardMemberPoints(memberId, pointsEarned) : null;

      return {
        currentStreak: nextStreak,
        longestStreak: nextLongest,
        pointsEarned,
        hit7Milestone,
        newPointsBalance,
      };
    },

    async claimDailyMission(memberId: number, missionKey: 'messages_5' | 'give_like' | 'wall_post') {
      const summary = await this.buildMemberStreakSummary(memberId);
      if (!summary.economy.streakEnabled) {
        throw new DalError('FORBIDDEN', 403, 'نظام المهام اليومية متوقف حالياً من الإدارة');
      }
      const mission = summary.missions.find((m) => m.key === missionKey);
      if (!mission) {
        throw new DalError('NOT_FOUND', 404, 'المهمة غير موجودة');
      }
      if (!mission.completed) {
        throw new DalError('CONFLICT', 409, 'لم تكمل متطلبات هذه المهمة بعد');
      }
      if (mission.claimed) {
        throw new DalError('CONFLICT', 409, 'تم استلام مكافأة هذه المهمة بالفعل اليوم');
      }

      const streak = await this.getOrCreateMemberStreak(memberId);
      const nextClaimed = Array.from(new Set([...(streak.claimedMissionsJson ?? []), missionKey]));
      await db
        .update(memberStreaks)
        .set({
          claimedMissionsJson: nextClaimed,
          updatedAt: new Date(),
        })
        .where(and(eq(memberStreaks.tenantId, tid), eq(memberStreaks.id, streak.id)));

      const newPointsBalance =
        mission.rewardPoints > 0
          ? await this.awardMemberPoints(memberId, mission.rewardPoints)
          : null;

      return {
        missionKey,
        pointsEarned: mission.rewardPoints,
        newPointsBalance,
      };
    },

    async ensureDefaultStoreSeeded(): Promise<void> {
      if (seededStoreTenants.has(tid)) return;
      const [existing] = await db
        .select({ cnt: sql<number>`COUNT(*)` })
        .from(storeItems)
        .where(eq(storeItems.tenantId, tid));
      if (Number(existing?.cnt ?? 0) === 0) {
        const now = new Date();
        for (const item of DEFAULT_STORE_ITEMS) {
          try {
            await db.insert(storeItems).values({
              tenantId: tid,
              keyName: item.keyName,
              nameAr: item.nameAr,
              descriptionAr: item.descriptionAr,
              iconEmoji: item.iconEmoji,
              effectType: item.effectType,
              effectValue: item.effectValue,
              pricePoints: item.pricePoints,
              durationHours: item.durationHours,
              isActive: true,
              sortOrder: item.sortOrder,
              createdAt: now,
            });
          } catch {
            // ignore concurrent seed
          }
        }
      }
      seededStoreTenants.add(tid);
    },

    async restoreDefaultStoreItems(): Promise<number> {
      const now = new Date();
      let inserted = 0;
      for (const item of DEFAULT_STORE_ITEMS) {
        try {
          await db.insert(storeItems).values({
            tenantId: tid,
            keyName: item.keyName,
            nameAr: item.nameAr,
            descriptionAr: item.descriptionAr,
            iconEmoji: item.iconEmoji,
            effectType: item.effectType,
            effectValue: item.effectValue,
            pricePoints: item.pricePoints,
            durationHours: item.durationHours,
            isActive: true,
            sortOrder: item.sortOrder,
            createdAt: now,
          });
          inserted += 1;
        } catch {
          // already exists
        }
      }
      seededStoreTenants.add(tid);
      return inserted;
    },

    async listStoreItems(onlyActive = true) {
      await this.ensureDefaultStoreSeeded();
      const conds: SQL[] = [eq(storeItems.tenantId, tid)];
      if (onlyActive) conds.push(eq(storeItems.isActive, true));
      return db
        .select()
        .from(storeItems)
        .where(and(...conds))
        .orderBy(asc(storeItems.sortOrder), asc(storeItems.id));
    },

    async getStoreItemById(id: number) {
      const [row] = await db
        .select()
        .from(storeItems)
        .where(and(eq(storeItems.tenantId, tid), eq(storeItems.id, id)))
        .limit(1);
      return row ?? null;
    },

    async createStoreItem(input: {
      keyName?: string;
      nameAr: string;
      descriptionAr?: string;
      iconEmoji?: string;
      effectType: StoreEffectType;
      effectValue: string;
      pricePoints: number;
      durationHours: number;
      isActive?: boolean;
      sortOrder?: number;
    }) {
      const now = new Date();
      const safeKey =
        (input.keyName?.trim().replace(/[^a-zA-Z0-9_-]/g, '') ||
          `custom_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`).slice(0, 64);
      const [res] = await db.insert(storeItems).values({
        tenantId: tid,
        keyName: safeKey,
        nameAr: input.nameAr.trim().slice(0, 100),
        descriptionAr: (input.descriptionAr ?? '').trim().slice(0, 255),
        iconEmoji: (input.iconEmoji ?? '✨').trim().slice(0, 16) || '✨',
        effectType: input.effectType,
        effectValue: input.effectValue.trim().slice(0, 64),
        pricePoints: Math.max(0, Math.min(1_000_000, Math.trunc(input.pricePoints))),
        durationHours: Math.max(0, Math.min(8760, Math.trunc(input.durationHours))),
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? 50,
        createdAt: now,
      });
      seededStoreTenants.add(tid);
      return this.getStoreItemById(Number(res.insertId));
    },

    async updateStoreItem(
      id: number,
      patch: Partial<Omit<typeof storeItems.$inferInsert, 'id' | 'tenantId'>>
    ) {
      await db
        .update(storeItems)
        .set(patch)
        .where(and(eq(storeItems.tenantId, tid), eq(storeItems.id, id)));
      return this.getStoreItemById(id);
    },

    async deleteStoreItem(id: number): Promise<boolean> {
      const [res] = await db
        .delete(storeItems)
        .where(and(eq(storeItems.tenantId, tid), eq(storeItems.id, id)));
      return res.affectedRows > 0;
    },

    async listActiveMemberPurchases(memberId: number) {
      const now = new Date();
      return db
        .select()
        .from(memberPurchases)
        .where(
          and(
            eq(memberPurchases.tenantId, tid),
            eq(memberPurchases.memberId, memberId),
            isNotNull(memberPurchases.expiresAt),
            gt(memberPurchases.expiresAt, now)
          )
        )
        .orderBy(desc(memberPurchases.id))
        .limit(20);
    },

    async listActivePurchasesForMember(memberId: number) {
      const now = new Date();
      return db
        .select()
        .from(memberPurchases)
        .where(
          and(
            eq(memberPurchases.tenantId, tid),
            eq(memberPurchases.memberId, memberId),
            or(isNull(memberPurchases.expiresAt), gt(memberPurchases.expiresAt, now))
          )
        )
        .orderBy(desc(memberPurchases.id));
    },

    async hasActivePurchaseEffect(memberId: number, effectType: StoreEffectType): Promise<boolean> {
      const now = new Date();
      const [row] = await db
        .select({ id: memberPurchases.id })
        .from(memberPurchases)
        .where(
          and(
            eq(memberPurchases.tenantId, tid),
            eq(memberPurchases.memberId, memberId),
            eq(memberPurchases.effectType, effectType),
            isNotNull(memberPurchases.expiresAt),
            gt(memberPurchases.expiresAt, now)
          )
        )
        .limit(1);
      return Boolean(row);
    },

    async recordStorePurchase(input: {
      memberId: number;
      itemId: number;
      itemNameSnapshot: string;
      effectType: StoreEffectType;
      effectValue: string;
      pricePaid: number;
      durationHours: number;
    }) {
      const now = new Date();
      const expiresAt =
        input.durationHours > 0
          ? new Date(now.getTime() + input.durationHours * 3600_000)
          : null;
      const [res] = await db.insert(memberPurchases).values({
        tenantId: tid,
        memberId: input.memberId,
        itemId: input.itemId,
        itemNameSnapshot: input.itemNameSnapshot.slice(0, 100),
        effectType: input.effectType,
        effectValue: input.effectValue.slice(0, 64),
        pricePaid: input.pricePaid,
        expiresAt,
        createdAt: now,
      });
      const [row] = await db
        .select()
        .from(memberPurchases)
        .where(
          and(
            eq(memberPurchases.tenantId, tid),
            eq(memberPurchases.id, Number(res.insertId))
          )
        )
        .limit(1);
      return row ?? null;
    },
  };
}

export type TenantScope = ReturnType<typeof createTenantScope>;
