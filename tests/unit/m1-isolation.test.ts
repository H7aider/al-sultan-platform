import crypto from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDbPool, db, pool } from '@/db';
import {
  bans,
  memberAlerts,
  messages,
  privateMessages,
  tenantMedia,
  tenantMembers,
  tenantRanks,
  tenantSessions,
} from '@/db/schema';
import {
  isSafeRegexPattern,
  matchWordFilters,
  normalizeArabicIdentifier,
  normalizeArabicText,
} from '@/lib/arabic';
import {
  buildTenantPayloadFromRecord,
  extractClientIp,
  hashIp,
  requireTenantAuth,
  signPlatformToken,
  signTenantToken,
  tenantCookieName,
  verifyPlatformToken,
  verifyTenantToken,
} from '@/lib/auth';
import {
  buildMediaResponseHeaders,
  detectImageMimeType,
  fetchTenantMedia,
  MAX_MEDIA_BYTES,
  MediaError,
  uploadTenantMedia,
  validateMediaUpload,
} from '@/lib/media';
import {
  ALL_PERMISSIONS_MASK,
  canActOnTarget,
  decodePermissions,
  encodePermissions,
  getMemberClickMenu,
  hasPermission,
  isRegularMemberMenuOnly,
  OWNER_EXTENDED_MENU_GROUPS,
  PERMISSIONS,
  REGULAR_MEMBER_ACTIONS,
} from '@/lib/permissions';
import {
  createTenantScope,
  DalError,
  requireActiveTenantBySlug,
  resolveTenantBySlug,
  type ResolvedTenant,
  type TenantScope,
} from '@/lib/tenant-dal';

function makePngBytes(totalLength = 64): Buffer {
  const buf = Buffer.alloc(totalLength, 0x00);
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf[4] = 0x0d;
  buf[5] = 0x0a;
  buf[6] = 0x1a;
  buf[7] = 0x0a;
  return buf;
}

function makeJpegBytes(): Buffer {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
}

function makeWebpBytes(): Buffer {
  return Buffer.from([
    0x52, 0x49, 0x46, 0x46, // RIFF
    0x24, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, // WEBP
    0x56, 0x50, 0x38, 0x20,
  ]);
}

function makeGif89aBytes(): Buffer {
  return Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary');
}

describe('Milestone M1 — TiDB Schema, Core Libs & Multi-Tenant Isolation', () => {
  let tenantA: ResolvedTenant;
  let tenantB: ResolvedTenant;
  let scopeA: TenantScope;
  let scopeB: TenantScope;

  const createdMemberIdsA: number[] = [];
  const createdMemberIdsB: number[] = [];
  const createdSessionIdsA: string[] = [];
  const createdSessionIdsB: string[] = [];
  const createdMessageIdsA: number[] = [];
  const createdBanIdsA: number[] = [];
  const createdMediaIdsA: string[] = [];
  const createdRankIdsA: number[] = [];

  beforeAll(async () => {
    const a = await resolveTenantBySlug('sultan-vip');
    const b = await resolveTenantBySlug('baghdad-nights');
    if (!a || !b) {
      throw new Error('Seeded tenants sultan-vip and baghdad-nights must exist before tests run.');
    }
    tenantA = a;
    tenantB = b;
    scopeA = createTenantScope(tenantA.id);
    scopeB = createTenantScope(tenantB.id);
  });

  afterAll(async () => {
    try {
      if (createdMediaIdsA.length > 0) {
        await db
          .delete(tenantMedia)
          .where(
            and(
              eq(tenantMedia.tenantId, tenantA.id),
              inArray(tenantMedia.id, createdMediaIdsA)
            )
          );
      }
      if (createdBanIdsA.length > 0) {
        await db
          .delete(bans)
          .where(
            and(eq(bans.tenantId, tenantA.id), inArray(bans.id, createdBanIdsA))
          );
      }
      if (createdMessageIdsA.length > 0) {
        await db
          .delete(messages)
          .where(
            and(
              eq(messages.tenantId, tenantA.id),
              inArray(messages.id, createdMessageIdsA)
            )
          );
      }
      if (createdSessionIdsA.length > 0) {
        await db
          .delete(tenantSessions)
          .where(
            and(
              eq(tenantSessions.tenantId, tenantA.id),
              inArray(tenantSessions.id, createdSessionIdsA)
            )
          );
      }
      if (createdSessionIdsB.length > 0) {
        await db
          .delete(tenantSessions)
          .where(
            and(
              eq(tenantSessions.tenantId, tenantB.id),
              inArray(tenantSessions.id, createdSessionIdsB)
            )
          );
      }
      if (createdMemberIdsA.length > 0) {
        await db
          .delete(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tenantA.id),
              inArray(tenantMembers.id, createdMemberIdsA)
            )
          );
      }
      if (createdMemberIdsB.length > 0) {
        await db
          .delete(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tenantB.id),
              inArray(tenantMembers.id, createdMemberIdsB)
            )
          );
      }
      if (createdRankIdsA.length > 0) {
        await db
          .delete(tenantRanks)
          .where(
            and(
              eq(tenantRanks.tenantId, tenantA.id),
              inArray(tenantRanks.id, createdRankIdsA)
            )
          );
      }
    } finally {
      await closeDbPool();
    }
  });

  // 1. TiDB Cloud TLS, Collation & Seeded Tenants
  describe('Suite 1: TiDB Cloud TLS, Collation & Seeded Tenants', () => {
    it('enforces active TLS cipher on TiDB Cloud connection', async () => {
      const [rows] = await pool.query<RowDataPacket[]>(
        "SHOW SESSION STATUS LIKE 'Ssl_cipher'"
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(String(rows[0].Value)).toBeTruthy();
      expect(String(rows[0].Value).length).toBeGreaterThan(0);
    });

    it('uses utf8mb4_unicode_ci on al_sultan database and verifies all 28 tables', async () => {
      const dbName = process.env.TIDB_DATABASE || 'al_sultan';
      const [schemaRows] = await pool.query<RowDataPacket[]>(
        'SELECT DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
        [dbName]
      );
      expect(schemaRows.length).toBe(1);
      expect(schemaRows[0].DEFAULT_CHARACTER_SET_NAME).toBe('utf8mb4');
      expect(schemaRows[0].DEFAULT_COLLATION_NAME).toBe('utf8mb4_unicode_ci');

      const [tableRows] = await pool.query<RowDataPacket[]>('SHOW TABLES');
      expect(tableRows.length).toBeGreaterThanOrEqual(28);
    });

    it('resolves seeded tenants case-insensitively and rejects unknown slug', async () => {
      const upperA = await resolveTenantBySlug('SULTAN-VIP');
      expect(upperA).not.toBeNull();
      expect(upperA?.id).toBe(tenantA.id);
      expect(upperA?.slug).toBe('sultan-vip');

      const roomsA = await scopeA.listRooms();
      const roomsB = await scopeB.listRooms();
      expect(roomsA.length).toBeGreaterThanOrEqual(3);
      expect(roomsB.length).toBeGreaterThanOrEqual(3);

      await expect(requireActiveTenantBySlug('nonexistent-chat-xyz')).rejects.toMatchObject({
        name: 'DalError',
        status: 404,
        code: 'TENANT_NOT_FOUND',
      });
      expect(() => createTenantScope(0)).toThrow(DalError);
    });
  });

  // 2. Arabic Normalizer & Word Filter Evasion Prevention
  describe('Suite 2: Arabic Normalizer & Word Filter Evasion Prevention', () => {
    it('normalizes Alef, Taa Marbuta, Ya, Waw, NFKC presentation forms, diacritics, tatweel, and ZWSP', () => {
      expect(normalizeArabicText('أَإِآٱلْقَـرْيَةُ')).toBe('اااالقريه');
      expect(normalizeArabicText('مُصْطَفىٰ وَمُؤْمِنٌ')).toBe('مصطفي ومومن');
      // NFKC presentation form Ligature + RLM/ZWSP
      expect(normalizeArabicText('\u200F\uFEFB\u200B \uFEDB\uFEE0\uFEE4\uFE94')).toBe('لا كلمه');
      expect(normalizeArabicIdentifier('  أحمد  الـسـلـطـان  ')).toBe('احمدالسلطان');
    });

    it('catches obfuscated word-filter evasion vectors while avoiding cross-word false positives', () => {
      const rules = [
        {
          id: 1,
          pattern: 'كلمة_بذيئة',
          matchType: 'substring' as const,
          action: 'replace' as const,
          isActive: true,
        },
        {
          id: 2,
          pattern: 'كلب',
          matchType: 'exact' as const,
          action: 'replace' as const,
          isActive: true,
        },
        {
          id: 3,
          pattern: 'احتيال',
          matchType: 'substring' as const,
          action: 'ban' as const,
          isActive: true,
        },
      ];

      // Obfuscation: diacritics + tatweel, dots, spaced single chars, repeated chars
      expect(
        matchWordFilters('هذه كـَلْـب', [
          { id: 10, pattern: 'كلب', matchType: 'exact', action: 'replace', isActive: true },
        ]).matched
      ).toBe(true);

      expect(
        matchWordFilters('هذا ك.ل.ب هنا', [
          { id: 11, pattern: 'كلب', matchType: 'exact', action: 'replace', isActive: true },
        ]).matched
      ).toBe(true);

      expect(
        matchWordFilters('يا ك ل ب الدار', [
          { id: 12, pattern: 'كلب', matchType: 'exact', action: 'replace', isActive: true },
        ]).matched
      ).toBe(true);

      expect(
        matchWordFilters('انت ككككلب', [
          { id: 13, pattern: 'كلب', matchType: 'exact', action: 'replace', isActive: true },
        ]).matched
      ).toBe(true);

      // Negative false-positive test across normal multi-letter Arabic words
      const safePhrase = matchWordFilters('أنا أحب الشات', [
        { id: 14, pattern: 'بش', matchType: 'substring', action: 'block', isActive: true },
        { id: 15, pattern: 'احا', matchType: 'substring', action: 'block', isActive: true },
      ]);
      expect(safePhrase.matched).toBe(false);
      expect(safePhrase.blocked).toBe(false);

      // Replace preserves surrounding text
      const masked = matchWordFilters('مرحباً يا كـَلْـب كيف حالك', [rules[1]]);
      expect(masked.matched).toBe(true);
      expect(masked.blocked).toBe(false);
      expect(masked.sanitizedText).toBe('مرحباً يا *** كيف حالك');

      // Highest severity wins (replace + ban => ban, blocked: true)
      const combined = matchWordFilters('كلب مع ا.ح.ت.ي.ا.ل خطير', rules);
      expect(combined.matched).toBe(true);
      expect(combined.highestAction).toBe('ban');
      expect(combined.blocked).toBe(true);
    });
  });

  // 3. Media Magic-Byte & 2MB Cap + Live TiDB Isolation
  describe('Suite 3: Media Magic-Byte, XSS Rejection, 2MB Cap & TiDB Isolation', () => {
    it('detects PNG, JPEG, WEBP, GIF89a and rejects SVG/AVI/empty', () => {
      expect(detectImageMimeType(makePngBytes())).toBe('image/png');
      expect(detectImageMimeType(makeJpegBytes())).toBe('image/jpeg');
      expect(detectImageMimeType(makeWebpBytes())).toBe('image/webp');
      expect(detectImageMimeType(makeGif89aBytes())).toBe('image/gif');

      expect(detectImageMimeType(Buffer.from('<svg onload="alert(1)"></svg>'))).toBeNull();
      expect(detectImageMimeType(Buffer.from('<?xml version="1.0"?><svg/>'))).toBeNull();
      expect(
        detectImageMimeType(
          Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20])
        )
      ).toBeNull();

      expect(() => validateMediaUpload(Buffer.alloc(0))).toThrowError(MediaError);
      expect(() => validateMediaUpload(Buffer.from('<svg onload=alert(1)>'))).toThrowError(
        MediaError
      );
    });

    it('enforces exact 2 MiB boundary and isolates TiDB tenant_media per tenant', async () => {
      const exactMax = makePngBytes(MAX_MEDIA_BYTES);
      const validMax = validateMediaUpload(exactMax);
      expect(validMax.sizeBytes).toBe(MAX_MEDIA_BYTES);

      const overMax = makePngBytes(MAX_MEDIA_BYTES + 1);
      try {
        validateMediaUpload(overMax);
        expect.unreachable('Expected FILE_TOO_LARGE error');
      } catch (err) {
        expect(err).toBeInstanceOf(MediaError);
        expect((err as MediaError).status).toBe(413);
        expect((err as MediaError).code).toBe('FILE_TOO_LARGE');
      }

      const tinyPng = makePngBytes(96);
      const uploaded = await uploadTenantMedia(scopeA, tenantA.slug, {
        uploaderMemberId: null,
        kind: 'chat',
        bytes: tinyPng,
      });
      createdMediaIdsA.push(uploaded.id);
      expect(uploaded.url).toBe(`/api/t/${tenantA.slug}/media/${uploaded.id}`);

      const fetchedSame = await fetchTenantMedia(scopeA, uploaded.id);
      expect(fetchedSame).not.toBeNull();
      expect(Buffer.compare(fetchedSame!.data, tinyPng)).toBe(0);

      const fetchedCross = await fetchTenantMedia(scopeB, uploaded.id);
      expect(fetchedCross).toBeNull();

      const headers = buildMediaResponseHeaders(uploaded.mimeType, uploaded.sizeBytes);
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['Content-Security-Policy']).toContain('sandbox');
    });
  });

  // 4. Permissions Matrix & 4x Menu
  describe('Suite 4: Permissions Bitmask & 4x Menu Matrix', () => {
    it('round-trips high bits (23, 24) losslessly and enforces regular 4-action vs 4x Owner menu', () => {
      const mask = encodePermissions([
        'KICK_ROOM',
        'BAN_USER',
        'MANAGE_WALL',
        'MANAGE_EVENTS',
      ]);
      expect(mask > 16_000_000n).toBe(true);
      const decoded = decodePermissions(mask.toString(10));
      expect(decoded).toEqual([
        'KICK_ROOM',
        'BAN_USER',
        'MANAGE_WALL',
        'MANAGE_EVENTS',
      ]);

      expect(REGULAR_MEMBER_ACTIONS).toHaveLength(4);
      const totalExtendedActions = OWNER_EXTENDED_MENU_GROUPS.reduce(
        (sum, g) => sum + g.actions.length,
        0
      );
      expect(OWNER_EXTENDED_MENU_GROUPS).toHaveLength(4);
      expect(totalExtendedActions).toBeGreaterThanOrEqual(19);

      const visitor = { rankWeight: 0, permissionsMask: 0n };
      const member = { rankWeight: 10, permissionsMask: '0' };
      const vip = { rankWeight: 20, permissionsMask: 0n };
      const mod = { rankWeight: 50, permissionsMask: PERMISSIONS.KICK_ROOM };
      const owner = { rankWeight: 100, permissionsMask: ALL_PERMISSIONS_MASK };
      const superAdmin = {
        rankWeight: 999,
        permissionsMask: ALL_PERMISSIONS_MASK,
        platformRole: 'super_admin' as const,
      };

      expect(isRegularMemberMenuOnly(visitor)).toBe(true);
      expect(isRegularMemberMenuOnly(member)).toBe(true);
      expect(isRegularMemberMenuOnly(vip)).toBe(true);
      expect(isRegularMemberMenuOnly(mod)).toBe(false);
      expect(isRegularMemberMenuOnly(owner)).toBe(false);
      expect(isRegularMemberMenuOnly(superAdmin)).toBe(false);

      const regularMenu = getMemberClickMenu({ memberId: 1, ...member }, { memberId: 2, ...vip });
      expect(regularMenu.mode).toBe('regular');
      expect(regularMenu.basicActions).toHaveLength(4);
      expect(regularMenu.extendedGroups).toHaveLength(0);

      const ownerMenu = getMemberClickMenu({ memberId: 10, ...owner }, { memberId: 2, ...vip });
      expect(ownerMenu.mode).toBe('extended');
      expect(ownerMenu.extendedGroups).toHaveLength(4);
      expect(
        ownerMenu.extendedGroups.reduce((sum, g) => sum + g.actions.length, 0)
      ).toBeGreaterThanOrEqual(19);
    });

    it('enforces rank hierarchy and protects Super Admin from lower-rank moderation', () => {
      const mod = { memberId: 10, rankWeight: 50, permissionsMask: ALL_PERMISSIONS_MASK };
      const otherMod = { memberId: 11, rankWeight: 50, permissionsMask: 0n };
      const superMod = { memberId: 12, rankWeight: 80, permissionsMask: 0n };
      const owner = { memberId: 13, rankWeight: 100, permissionsMask: ALL_PERMISSIONS_MASK };
      const superAdmin = {
        memberId: 14,
        rankWeight: 999,
        permissionsMask: ALL_PERMISSIONS_MASK,
        platformRole: 'super_admin' as const,
      };

      expect(canActOnTarget(mod, otherMod)).toBe(false);
      expect(canActOnTarget(mod, superMod)).toBe(false);
      expect(canActOnTarget(owner, superAdmin)).toBe(false);
      expect(canActOnTarget(superAdmin, owner)).toBe(true);
      expect(canActOnTarget(owner, mod)).toBe(true);
    });
  });

  // 5. Cryptographic Cross-Tenant Token Rejection, Revoked Session & Ban Exemption
  describe('Suite 5: Cryptographic Token Isolation, Session Revocation & Super Admin Ban Exemption', () => {
    it('strictly separates platform tokens and tenant tokens', async () => {
      const pToken = await signPlatformToken({
        scope: 'platform',
        userId: 1,
        username: 'sultan',
        displayName: 'السلطان',
        role: 'super_admin',
      });
      await expect(verifyTenantToken(pToken)).rejects.toMatchObject({
        name: 'AuthError',
        status: 401,
      });

      const tToken = await signTenantToken(
        buildTenantPayloadFromRecord({
          tenantId: tenantA.id,
          slug: tenantA.slug,
          sessionId: crypto.randomUUID(),
          memberId: 1,
          username: 'zaid_vip',
          nickname: 'زيد',
          roleKey: 'member',
          rankWeight: 10,
          permissionsMask: 0n,
          isStealth: false,
          isGuest: false,
        })
      );
      await expect(verifyPlatformToken(tToken)).rejects.toMatchObject({
        name: 'AuthError',
        status: 401,
      });
    });

    it('rejects valid tenant A JWT when presented to tenant B, handles session revocation and ban with super_admin exemption', async () => {
      const rankMemberA = await scopeA.getRankByKey('member');
      const uniqueSuffix = Date.now().toString(36);
      const ipHashVal = hashIp('198.51.100.77');
      const fpVal = `fp-test-${uniqueSuffix}`;

      const memberA = await scopeA.createMember({
        username: `m1_auth_${uniqueSuffix}`,
        nickname: `اختبار_مصادقة_${uniqueSuffix}`,
        rankId: rankMemberA?.id ?? null,
        lastIpHash: ipHashVal,
        deviceFingerprint: fpVal,
      });
      expect(memberA).not.toBeNull();
      createdMemberIdsA.push(memberA!.id);

      const sessionIdA = crypto.randomUUID();
      await scopeA.createSession({
        id: sessionIdA,
        memberId: memberA!.id,
        nicknameSnapshot: memberA!.nickname,
        ipHash: ipHashVal,
        deviceFingerprint: fpVal,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      createdSessionIdsA.push(sessionIdA);

      const tokenA = await signTenantToken(
        buildTenantPayloadFromRecord({
          tenantId: tenantA.id,
          slug: tenantA.slug,
          sessionId: sessionIdA,
          memberId: memberA!.id,
          username: memberA!.username,
          nickname: memberA!.nickname,
          roleKey: 'member',
          rankWeight: 10,
          permissionsMask: 0n,
          isStealth: false,
          isGuest: false,
        })
      );

      // Valid in Tenant A
      const reqValidA = new Request('https://alsultan.local/api/t/sultan-vip/sync', {
        headers: {
          cookie: `${tenantCookieName(tenantA.slug)}=${tokenA}`,
          'x-forwarded-for': '198.51.100.77',
          'x-device-fingerprint': fpVal,
        },
      });
      const authCtxA = await requireTenantAuth(reqValidA, tenantA.slug);
      expect(authCtxA.tenant.id).toBe(tenantA.id);
      expect(authCtxA.memberId).toBe(memberA!.id);

      // Cross-tenant rejection via cookie slot of Tenant B
      const reqCrossCookie = new Request('https://alsultan.local/api/t/baghdad-nights/sync', {
        headers: {
          cookie: `${tenantCookieName(tenantB.slug)}=${tokenA}`,
        },
      });
      await expect(requireTenantAuth(reqCrossCookie, tenantB.slug)).rejects.toMatchObject({
        name: 'AuthError',
        status: 403,
        code: 'CROSS_TENANT_TOKEN',
      });

      // Cross-tenant rejection via Bearer header
      const reqCrossBearer = new Request('https://alsultan.local/api/t/baghdad-nights/sync', {
        headers: {
          authorization: `Bearer ${tokenA}`,
        },
      });
      await expect(requireTenantAuth(reqCrossBearer, tenantB.slug)).rejects.toMatchObject({
        name: 'AuthError',
        status: 403,
        code: 'CROSS_TENANT_TOKEN',
      });

      // Ban memberA => regular member rejected with 403 TENANT_BANNED
      const banRecord = await scopeA.createBan({
        targetMemberId: memberA!.id,
        targetUsername: memberA!.username,
        targetNickname: memberA!.nickname,
        banIpHash: ipHashVal,
        banFingerprint: fpVal,
        banType: 'combined',
        reason: 'اختبار الحظر',
      });
      createdBanIdsA.push(banRecord.id);

      await expect(requireTenantAuth(reqValidA, tenantA.slug)).rejects.toMatchObject({
        name: 'AuthError',
        status: 403,
        code: 'TENANT_BANNED',
      });

      // Super Admin override token bypasses ban
      const superSessionId = crypto.randomUUID();
      await scopeA.createSession({
        id: superSessionId,
        memberId: memberA!.id,
        platformUserId: 1,
        nicknameSnapshot: 'المدير الأعلى',
        ipHash: ipHashVal,
        deviceFingerprint: fpVal,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      createdSessionIdsA.push(superSessionId);

      const superToken = await signTenantToken(
        buildTenantPayloadFromRecord({
          tenantId: tenantA.id,
          slug: tenantA.slug,
          sessionId: superSessionId,
          memberId: memberA!.id,
          username: memberA!.username,
          nickname: 'المدير الأعلى',
          roleKey: 'super_admin',
          rankWeight: 999,
          permissionsMask: ALL_PERMISSIONS_MASK,
          isStealth: true,
          isGuest: false,
          isPlatformOverride: true,
          platformUserId: 1,
          platformRole: 'super_admin',
        })
      );

      const reqSuperOverride = new Request('https://alsultan.local/api/t/sultan-vip/sync', {
        headers: {
          cookie: `${tenantCookieName(tenantA.slug)}=${superToken}`,
          'x-forwarded-for': '198.51.100.77',
          'x-device-fingerprint': fpVal,
        },
      });
      const superCtx = await requireTenantAuth(reqSuperOverride, tenantA.slug);
      expect(superCtx.platformRole).toBe('super_admin');
      expect(superCtx.rankWeight).toBe(999);

      // Session revocation test
      await scopeA.revokeSession(superSessionId);
      await expect(requireTenantAuth(reqSuperOverride, tenantA.slug)).rejects.toMatchObject({
        name: 'AuthError',
        status: 401,
        code: 'SESSION_REVOKED',
      });
    });
  });

  // 6. createTenantScope Cross-Tenant Isolation (Live TiDB)
  describe('Suite 6: createTenantScope Cross-Tenant Isolation (Live TiDB)', () => {
    it('prevents any cross-tenant leakage of members, messages, bans, or alias history', async () => {
      const unique = Date.now().toString(36);
      const sharedIpHash = hashIp('203.0.113.55');
      const deviceFpA = `fp-iso-a-${unique}`;

      const rankA = await scopeA.getRankByKey('member');
      const rankB = await scopeB.getRankByKey('member');
      const roomsA = await scopeA.listRooms();
      const roomsB = await scopeB.listRooms();
      const roomA = roomsA[0];
      const roomB = roomsB[0];

      const memA = await scopeA.createMember({
        username: `iso_a_${unique}`,
        nickname: `معزول_سلطان_${unique}`,
        rankId: rankA?.id ?? null,
        currentRoomId: roomA.id,
        lastIpHash: sharedIpHash,
        deviceFingerprint: deviceFpA,
      });
      createdMemberIdsA.push(memA!.id);

      const sessAId = crypto.randomUUID();
      await scopeA.createSession({
        id: sessAId,
        memberId: memA!.id,
        nicknameSnapshot: `لقب_سابق_سلطان_${unique}`,
        ipHash: sharedIpHash,
        deviceFingerprint: deviceFpA,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      createdSessionIdsA.push(sessAId);

      const memB = await scopeB.createMember({
        username: `iso_b_${unique}`,
        nickname: `معزول_بغداد_${unique}`,
        rankId: rankB?.id ?? null,
        currentRoomId: roomB.id,
        lastIpHash: sharedIpHash,
        deviceFingerprint: `fp-iso-b-${unique}`,
      });
      createdMemberIdsB.push(memB!.id);

      const sessBId = crypto.randomUUID();
      await scopeB.createSession({
        id: sessBId,
        memberId: memB!.id,
        nicknameSnapshot: `لقب_سابق_بغداد_${unique}`,
        ipHash: sharedIpHash,
        deviceFingerprint: `fp-iso-b-${unique}`,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      createdSessionIdsB.push(sessBId);

      const msgA = await scopeA.insertMessage({
        roomId: roomA.id,
        senderMemberId: memA!.id,
        senderNickSnapshot: memA!.nickname,
        content: `رسالة معزولة خاصة بالسلطان ${unique}`,
      });
      createdMessageIdsA.push(msgA.id);

      const banA = await scopeA.createBan({
        targetMemberId: memA!.id,
        targetUsername: memA!.username,
        targetNickname: memA!.nickname,
        banIpHash: sharedIpHash,
        banFingerprint: deviceFpA,
        banType: 'combined',
        reason: 'حظر معزول في المستأجر أ',
      });
      createdBanIdsA.push(banA.id);

      // Verify Tenant B scope cannot see Tenant A's member, online user, message, ban, or aliases
      expect(await scopeB.getMemberById(memA!.id)).toBeNull();
      expect(await scopeB.getMemberByUsername(memA!.username)).toBeNull();

      const onlineB = await scopeB.listOnlineMembers({ includeStealth: true });
      expect(onlineB.some((m) => m.id === memA!.id)).toBe(false);
      expect(onlineB.some((m) => m.id === memB!.id)).toBe(true);

      const msgsB = await scopeB.listMessagesAfter(roomA.id, 0);
      expect(msgsB.some((m) => m.id === msgA.id)).toBe(false);

      const deletedByB = await scopeB.softDeleteMessage(msgA.id, memB!.id);
      expect(deletedByB).toBe(false);

      const msgsA = await scopeA.listMessagesAfter(roomA.id, 0);
      expect(msgsA.some((m) => m.id === msgA.id && !m.isDeleted)).toBe(true);

      // Shared IP banned in Tenant A must NOT affect Tenant B
      const banMatchA = await scopeA.checkActiveBan({
        ipHash: sharedIpHash,
        deviceFingerprint: deviceFpA,
      });
      expect(banMatchA).not.toBeNull();

      const banMatchB = await scopeB.checkActiveBan({
        ipHash: sharedIpHash,
        deviceFingerprint: deviceFpA,
      });
      expect(banMatchB).toBeNull();

      // Alias reveal on shared IP must return ONLY Tenant B aliases in Tenant B
      const aliasesB = await scopeB.revealAliases({ ipHash: sharedIpHash });
      expect(aliasesB).toContain(`معزول_بغداد_${unique}`);
      expect(aliasesB).toContain(`لقب_سابق_بغداد_${unique}`);
      expect(aliasesB).not.toContain(`معزول_سلطان_${unique}`);
      expect(aliasesB).not.toContain(`لقب_سابق_سلطان_${unique}`);
    });

    it('returns the latest limit rows in ascending id order when afterId <= 0 and increments when afterId > 0', async () => {
      const unique = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const rankA = await scopeA.getRankByKey('member');
      const roomsA = await scopeA.listRooms();
      const roomA = roomsA[0];

      const insertedMemberIds: number[] = [];
      const insertedMessageIds: number[] = [];
      const insertedPmIds: number[] = [];
      const insertedAlertIds: number[] = [];

      try {
        const sender = await scopeA.createMember({
          username: `win_sender_${unique}`,
          nickname: `مرسل_${unique}`,
          rankId: rankA?.id ?? null,
          currentRoomId: roomA.id,
        });
        const receiver = await scopeA.createMember({
          username: `win_recv_${unique}`,
          nickname: `مستلم_${unique}`,
          rankId: rankA?.id ?? null,
          currentRoomId: roomA.id,
        });
        insertedMemberIds.push(sender!.id, receiver!.id);

        // Messages: insert 3 active + 1 soft-deleted message
        const m1 = await scopeA.insertMessage({
          roomId: roomA.id,
          senderMemberId: sender!.id,
          senderNickSnapshot: sender!.nickname,
          content: `رسالة-نافذة-1-${unique}`,
        });
        const m2 = await scopeA.insertMessage({
          roomId: roomA.id,
          senderMemberId: sender!.id,
          senderNickSnapshot: sender!.nickname,
          content: `رسالة-نافذة-2-${unique}`,
        });
        const m3 = await scopeA.insertMessage({
          roomId: roomA.id,
          senderMemberId: sender!.id,
          senderNickSnapshot: sender!.nickname,
          content: `رسالة-نافذة-3-${unique}`,
        });
        const mDeleted = await scopeA.insertMessage({
          roomId: roomA.id,
          senderMemberId: sender!.id,
          senderNickSnapshot: sender!.nickname,
          content: `رسالة-محذوفة-${unique}`,
        });
        insertedMessageIds.push(m1.id, m2.id, m3.id, mDeleted.id);
        await scopeA.softDeleteMessage(mDeleted.id, sender!.id);

        const latestMsgs = await scopeA.listMessagesAfter(roomA.id, 0, 2);
        expect(latestMsgs.map((m) => m.id)).toEqual([m2.id, m3.id]);
        expect(latestMsgs[0].id).toBeLessThan(latestMsgs[1].id);

        const nextMsgs = await scopeA.listMessagesAfter(roomA.id, m2.id, 2);
        expect(nextMsgs.map((m) => m.id)).toEqual([m3.id]);

        // Private messages: insert 3 PMs
        const pm1 = await scopeA.insertPrivateMessage({
          fromMemberId: sender!.id,
          toMemberId: receiver!.id,
          content: `خاص-1-${unique}`,
        });
        const pm2 = await scopeA.insertPrivateMessage({
          fromMemberId: sender!.id,
          toMemberId: receiver!.id,
          content: `خاص-2-${unique}`,
        });
        const pm3 = await scopeA.insertPrivateMessage({
          fromMemberId: sender!.id,
          toMemberId: receiver!.id,
          content: `خاص-3-${unique}`,
        });
        insertedPmIds.push(pm1.id, pm2.id, pm3.id);

        const latestPms = await scopeA.listPrivateMessagesAfter(receiver!.id, 0, 2);
        expect(latestPms.map((p) => p.id)).toEqual([pm2.id, pm3.id]);

        const nextPms = await scopeA.listPrivateMessagesAfter(receiver!.id, pm2.id, 2);
        expect(nextPms.map((p) => p.id)).toEqual([pm3.id]);

        // Alerts: insert 3 alerts
        const a1Id = await scopeA.createAlert({
          fromMemberId: sender!.id,
          toMemberId: receiver!.id,
          message: `تنبيه-1-${unique}`,
        });
        const a2Id = await scopeA.createAlert({
          fromMemberId: sender!.id,
          toMemberId: receiver!.id,
          message: `تنبيه-2-${unique}`,
        });
        const a3Id = await scopeA.createAlert({
          fromMemberId: sender!.id,
          toMemberId: receiver!.id,
          message: `تنبيه-3-${unique}`,
        });
        insertedAlertIds.push(a1Id, a2Id, a3Id);

        const latestAlerts = await scopeA.listAlertsAfter(receiver!.id, 0, 2);
        expect(latestAlerts.map((a) => a.id)).toEqual([a2Id, a3Id]);

        const nextAlerts = await scopeA.listAlertsAfter(receiver!.id, a2Id, 2);
        expect(nextAlerts.map((a) => a.id)).toEqual([a3Id]);
      } finally {
        if (insertedAlertIds.length > 0) {
          await db
            .delete(memberAlerts)
            .where(
              and(
                eq(memberAlerts.tenantId, tenantA.id),
                inArray(memberAlerts.id, insertedAlertIds)
              )
            );
        }
        if (insertedPmIds.length > 0) {
          await db
            .delete(privateMessages)
            .where(
              and(
                eq(privateMessages.tenantId, tenantA.id),
                inArray(privateMessages.id, insertedPmIds)
              )
            );
        }
        if (insertedMessageIds.length > 0) {
          await db
            .delete(messages)
            .where(
              and(
                eq(messages.tenantId, tenantA.id),
                inArray(messages.id, insertedMessageIds)
              )
            );
        }
        if (insertedMemberIds.length > 0) {
          await db
            .delete(tenantMembers)
            .where(
              and(
                eq(tenantMembers.tenantId, tenantA.id),
                inArray(tenantMembers.id, insertedMemberIds)
              )
            );
        }
      }
    });
  });

  // 7. Iteration 2/3 Security & Filter Hardening Regression Suite
  describe('Suite 7: Iteration 2/3 Security & Filter Hardening Regressions', () => {
    it('rejects unsupported/oversized/repeat-bomb regexes and validates safe RE2 patterns', () => {
      // Unsupported RE2 constructs (backreferences, lookarounds, possessive quantifiers, invalid syntax, repeat bombs, oversized/empty)
      expect(isSafeRegexPattern('(a)\\1')).toBe(false);
      expect(isSafeRegexPattern('(?<g>a)\\k<g>')).toBe(false);
      expect(isSafeRegexPattern('(?<g>a)\\K<g>')).toBe(false);
      expect(isSafeRegexPattern('a\\8')).toBe(false);
      expect(isSafeRegexPattern('a\\9')).toBe(false);
      expect(isSafeRegexPattern('(?=a)a')).toBe(false);
      expect(isSafeRegexPattern('(?!a)b')).toBe(false);
      expect(isSafeRegexPattern('(?<=a)b')).toBe(false);
      expect(isSafeRegexPattern('(?<!a)b')).toBe(false);
      expect(isSafeRegexPattern('(a+){1,5}+')).toBe(false);
      expect(isSafeRegexPattern('[unclosed(')).toBe(false);
      expect(isSafeRegexPattern('a{1000}')).toBe(false);
      expect(isSafeRegexPattern('a{100}{100}')).toBe(false);
      expect(isSafeRegexPattern('((((a{10}){10}){10}){10})')).toBe(false);
      expect(isSafeRegexPattern('a'.repeat(201))).toBe(false);
      expect(isSafeRegexPattern('')).toBe(false);

      // Valid linear-time RE2 patterns (including escaped literal \\k<)
      expect(isSafeRegexPattern('ك[\\s._-]*ل[\\s._-]*ب')).toBe(true);
      expect(isSafeRegexPattern('(spam|phish)+')).toBe(true);
      expect(isSafeRegexPattern('(spam|scam)')).toBe(true);
      expect(isSafeRegexPattern('https?://[^\\s]+')).toBe(true);
      expect(isSafeRegexPattern('\\b(?:spam|scam)\\b')).toBe(true);
      expect(isSafeRegexPattern('[كـ]+لب')).toBe(true);
      expect(isSafeRegexPattern('[\\u0621-\\u064a]+')).toBe(true);
      expect(isSafeRegexPattern('(a+)+$')).toBe(true);
      expect(isSafeRegexPattern('\\\\k<literal>')).toBe(true);
      expect(isSafeRegexPattern('\\\\K<literal>')).toBe(true);
    });

    it('executes all Iteration 1 & 2 adversarial ReDoS payloads in linear time (< 50 ms) on 2,000-char inputs', () => {
      const noBang2000 = 'a'.repeat(1999) + '?';
      const withBang2000 = 'a'.repeat(1999) + '!';

      const adversarialVectors: Array<{
        pattern: string;
        expectedOnNoBang: boolean;
        expectedOnWithBang: boolean;
      }> = [
        { pattern: '(a+)+$', expectedOnNoBang: false, expectedOnWithBang: false },
        { pattern: '([^]a+)+$', expectedOnNoBang: false, expectedOnWithBang: false },
        { pattern: '([]a+)+$', expectedOnNoBang: false, expectedOnWithBang: false },
        { pattern: '(.*)*', expectedOnNoBang: true, expectedOnWithBang: true },
        { pattern: '(a|aa)+', expectedOnNoBang: true, expectedOnWithBang: true },
        { pattern: '([a-z]+)*', expectedOnNoBang: true, expectedOnWithBang: true },
        { pattern: '.*.*!$', expectedOnNoBang: false, expectedOnWithBang: true },
        { pattern: '(a+)(a+)(a+)(a+)(a+)(a+)!$', expectedOnNoBang: false, expectedOnWithBang: true },
        { pattern: '.*a.*a.*a.*a.*a.*a!$', expectedOnNoBang: false, expectedOnWithBang: true },
        { pattern: `${'[a-z]+a'.repeat(6)}!$`, expectedOnNoBang: false, expectedOnWithBang: true },
        { pattern: `${'(?:a|b)+a'.repeat(6)}!$`, expectedOnNoBang: false, expectedOnWithBang: true },
        { pattern: 'a{1000}'.repeat(20), expectedOnNoBang: false, expectedOnWithBang: false },
      ];

      for (const [idx, vec] of adversarialVectors.entries()) {
        const rule = [
          {
            id: 100 + idx,
            pattern: vec.pattern,
            matchType: 'regex' as const,
            action: 'block' as const,
            isActive: true,
          },
        ];

        const t0 = performance.now();
        const resNoBang = matchWordFilters(noBang2000, rule);
        const elapsedNoBang = performance.now() - t0;
        expect(resNoBang.matched).toBe(vec.expectedOnNoBang);
        expect(elapsedNoBang).toBeLessThan(50);

        const t1 = performance.now();
        const resWithBang = matchWordFilters(withBang2000, rule);
        const elapsedWithBang = performance.now() - t1;
        expect(resWithBang.matched).toBe(vec.expectedOnWithBang);
        expect(elapsedWithBang).toBeLessThan(50);
      }
    });

    it('handles Arabic, URL, word-boundary, and surrogate-emoji regex replacements accurately', () => {
      const emojiRes = matchWordFilters('😀 تحذير: ك _ ل - ب هنا', [
        {
          id: 150,
          pattern: 'ك[\\s._-]*ل[\\s._-]*ب',
          matchType: 'regex',
          action: 'replace',
          replacement: '[محذوف]',
          isActive: true,
        },
      ]);
      expect(emojiRes.matched).toBe(true);
      expect(emojiRes.sanitizedText).toBe('😀 تحذير: [محذوف] هنا');

      const defaultReplRes = matchWordFilters('تحذير: ك _ ل - ب هنا', [
        {
          id: 151,
          pattern: 'ك[\\s._-]*ل[\\s._-]*ب',
          matchType: 'regex',
          action: 'replace',
          isActive: true,
        },
      ]);
      expect(defaultReplRes.matched).toBe(true);
      expect(defaultReplRes.sanitizedText).toBe('تحذير: *** هنا');

      const urlRes = matchWordFilters('تفضل https://evil.com/spam الآن', [
        {
          id: 152,
          pattern: 'https?://[^\\s]+',
          matchType: 'regex',
          action: 'replace',
          replacement: '[رابط]',
          isActive: true,
        },
      ]);
      expect(urlRes.matched).toBe(true);
      expect(urlRes.sanitizedText).toBe('تفضل [رابط] الآن');

      const wordBoundaryRule = [
        {
          id: 153,
          pattern: '\\b(?:spam|scam)\\b',
          matchType: 'regex' as const,
          action: 'block' as const,
          isActive: true,
        },
      ];
      expect(matchWordFilters('this is SPAM here', wordBoundaryRule).matched).toBe(true);
      expect(matchWordFilters('antispam', wordBoundaryRule).matched).toBe(false);

      const arabicClassRes = matchWordFilters('يا كـلب هنا', [
        {
          id: 154,
          pattern: '[كـ]+لب',
          matchType: 'regex',
          action: 'block',
          isActive: true,
        },
      ]);
      expect(arabicClassRes.matched).toBe(true);

      const arabicUnicodeEscapeRes = matchWordFilters('😀 كلمة عربية', [
        {
          id: 155,
          pattern: '[\\u0621-\\u064a]+',
          matchType: 'regex',
          action: 'replace',
          replacement: '[عربي]',
          isActive: true,
        },
      ]);
      expect(arabicUnicodeEscapeRes.matched).toBe(true);
      expect(arabicUnicodeEscapeRes.sanitizedText).toBe('😀 [عربي] [عربي]');

      // Diacritic/tatweel-stripped fallback via standardView
      const normalizedFallbackRes = matchWordFilters('أَهْلاً كَـلْب هنا', [
        {
          id: 156,
          pattern: 'كلب',
          matchType: 'regex',
          action: 'replace',
          replacement: '[محذوف]',
          isActive: true,
        },
      ]);
      expect(normalizedFallbackRes.matched).toBe(true);
      expect(normalizedFallbackRes.sanitizedText).toBe('أَهْلاً [محذوف] هنا');
    });

    it('aligns UTF-16 surrogate-pair emojis accurately across exact, substring, and regex standardView fallback modes', () => {
      // Seeded-style block / mute rules with leading surrogate emojis
      const fraudBlockRes = matchWordFilters('🔥 احتيال مالي', [
        {
          id: 160,
          pattern: 'احتيال مالي',
          matchType: 'substring',
          action: 'block',
          isActive: true,
        },
      ]);
      expect(fraudBlockRes.matched).toBe(true);
      expect(fraudBlockRes.blocked).toBe(true);
      expect(fraudBlockRes.highestAction).toBe('block');
      expect(fraudBlockRes.sanitizedText).toBe('🔥 احتيال مالي');

      const spamMuteRes = matchWordFilters('👍 عرض خاص: سبام اعلاني', [
        {
          id: 161,
          pattern: 'سبام اعلاني',
          matchType: 'substring',
          action: 'mute',
          muteDurationMinutes: 30,
          isActive: true,
        },
      ]);
      expect(spamMuteRes.matched).toBe(true);
      expect(spamMuteRes.blocked).toBe(true);
      expect(spamMuteRes.highestAction).toBe('mute');
      expect(spamMuteRes.muteDurationMinutes).toBe(30);
      expect(spamMuteRes.sanitizedText).toBe('👍 عرض خاص: سبام اعلاني');

      // Exact mode with leading emojis, ZWJ sequence, spaced & dotted obfuscation
      const exactBlockCases = [
        '😀 كلب',
        '😀 هنا كلب',
        '👨‍👩‍👧‍👦 هنا كلب',
        '😀 ك ل ب',
        '😀 ك.ل.ب',
      ];
      for (const sample of exactBlockCases) {
        const res = matchWordFilters(sample, [
          {
            id: 162,
            pattern: 'كلب',
            matchType: 'exact',
            action: 'block',
            isActive: true,
          },
        ]);
        expect(res.matched).toBe(true);
        expect(res.blocked).toBe(true);
        expect(res.sanitizedText).toBe(sample);
      }

      // Exact + Substring + Regex (standardView fallback) replace preservation
      const exactReplaceCases: Array<{ input: string; expected: string }> = [
        { input: '😀 كلب', expected: '😀 [محذوف]' },
        { input: '😀 هنا كلب', expected: '😀 هنا [محذوف]' },
        { input: '👨‍👩‍👧‍👦 هنا كلب', expected: '👨‍👩‍👧‍👦 هنا [محذوف]' },
        { input: '😀 ك ل ب', expected: '😀 [محذوف]' },
        { input: '😀 ك.ل.ب', expected: '😀 [محذوف]' },
        { input: '😀😀😀 كَـلْب هنا', expected: '😀😀😀 [محذوف] هنا' },
        { input: '😀🎉 كَـلْب هنا', expected: '😀🎉 [محذوف] هنا' },
        { input: '😀🔥 كلب 😀🔥', expected: '😀🔥 [محذوف] 😀🔥' },
      ];
      for (const { input, expected } of exactReplaceCases) {
        const res = matchWordFilters(input, [
          {
            id: 163,
            pattern: 'كلب',
            matchType: 'exact',
            action: 'replace',
            replacement: '[محذوف]',
            isActive: true,
          },
        ]);
        expect(res.matched).toBe(true);
        expect(res.blocked).toBe(false);
        expect(res.sanitizedText).toBe(expected);
      }

      // Substring & regex modes including attached emojis ('😀كلب', '😀 كلب😀')
      const substringAndRegexCases: Array<{ input: string; expected: string }> = [
        { input: '😀 كلب', expected: '😀 ***' },
        { input: '😀 هنا كلب', expected: '😀 هنا ***' },
        { input: '👨‍👩‍👧‍👦 هنا كلب', expected: '👨‍👩‍👧‍👦 هنا ***' },
        { input: '😀كلب', expected: '😀***' },
        { input: '😀😀😀 كَـلْب هنا', expected: '😀😀😀 *** هنا' },
        { input: '😀🎉 كَـلْب هنا', expected: '😀🎉 *** هنا' },
        { input: '😀🔥 كلب 😀🔥', expected: '😀🔥 *** 😀🔥' },
        { input: '😀 كلب😀', expected: '😀 ***😀' },
      ];
      for (const { input, expected } of substringAndRegexCases) {
        const subRes = matchWordFilters(input, [
          {
            id: 164,
            pattern: 'كلب',
            matchType: 'substring',
            action: 'replace',
            isActive: true,
          },
        ]);
        expect(subRes.matched).toBe(true);
        expect(subRes.blocked).toBe(false);
        expect(subRes.sanitizedText).toBe(expected);

        const regexRes = matchWordFilters(input, [
          {
            id: 165,
            pattern: 'كلب',
            matchType: 'regex',
            action: 'replace',
            isActive: true,
          },
        ]);
        expect(regexRes.matched).toBe(true);
        expect(regexRes.blocked).toBe(false);
        expect(regexRes.sanitizedText).toBe(expected);
      }

      // Deobfuscated cases via regex standardView fallback & substring
      const spacedRegexRes = matchWordFilters('😀 ك ل ب', [
        {
          id: 166,
          pattern: 'ك[\\s._-]*ل[\\s._-]*ب',
          matchType: 'regex',
          action: 'replace',
          replacement: '[محذوف]',
          isActive: true,
        },
      ]);
      expect(spacedRegexRes.matched).toBe(true);
      expect(spacedRegexRes.sanitizedText).toBe('😀 [محذوف]');

      const dottedRegexRes = matchWordFilters('😀 ك.ل.ب', [
        {
          id: 167,
          pattern: 'ك[\\s._-]*ل[\\s._-]*ب',
          matchType: 'regex',
          action: 'replace',
          replacement: '[محذوف]',
          isActive: true,
        },
      ]);
      expect(dottedRegexRes.matched).toBe(true);
      expect(dottedRegexRes.sanitizedText).toBe('😀 [محذوف]');

      // Verify exact mode does not falsely split attached emoji tokens
      const attachedExact = matchWordFilters('😀كلب', [
        {
          id: 168,
          pattern: 'كلب',
          matchType: 'exact',
          action: 'block',
          isActive: true,
        },
      ]);
      expect(attachedExact.matched).toBe(false);
      expect(attachedExact.blocked).toBe(false);
    });

    it('catches >2,000-char regex tail payloads up to MAX_REGEX_INPUT_LENGTH (8,000) without ReDoS slowdown', () => {
      const longUrlPayload = `${'x'.repeat(2005)} https://phish.example`;
      const urlBlockRes = matchWordFilters(longUrlPayload, [
        {
          id: 170,
          pattern: 'https?://[^\\s]+',
          matchType: 'regex',
          action: 'block',
          isActive: true,
        },
      ]);
      expect(urlBlockRes.matched).toBe(true);
      expect(urlBlockRes.blocked).toBe(true);
      expect(urlBlockRes.highestAction).toBe('block');
      expect(urlBlockRes.sanitizedText).toBe(longUrlPayload);

      const urlReplaceRes = matchWordFilters(longUrlPayload, [
        {
          id: 171,
          pattern: 'https?://[^\\s]+',
          matchType: 'regex',
          action: 'replace',
          replacement: '[رابط]',
          isActive: true,
        },
      ]);
      expect(urlReplaceRes.matched).toBe(true);
      expect(urlReplaceRes.sanitizedText).toBe(`${'x'.repeat(2005)} [رابط]`);

      // Also verify standardView fallback works past 2,000 chars
      const longStandardFallback = `${'x'.repeat(2005)} كَـلْب`;
      const fallbackTailRes = matchWordFilters(longStandardFallback, [
        {
          id: 172,
          pattern: 'كلب',
          matchType: 'regex',
          action: 'replace',
          replacement: '[محذوف]',
          isActive: true,
        },
      ]);
      expect(fallbackTailRes.matched).toBe(true);
      expect(fallbackTailRes.sanitizedText).toBe(`${'x'.repeat(2005)} [محذوف]`);

      // Ensure linear-time execution on 8,000-char ReDoS payload (< 50 ms)
      const reDos8000 = 'a'.repeat(7999) + '?';
      const t0 = performance.now();
      const reDosRes = matchWordFilters(reDos8000, [
        {
          id: 173,
          pattern: '(a+)+$',
          matchType: 'regex',
          action: 'block',
          isActive: true,
        },
      ]);
      const elapsed = performance.now() - t0;
      expect(reDosRes.matched).toBe(false);
      expect(elapsed).toBeLessThan(50);
    });

    it('catches seeded سبام_اعلاني / سبام اعلاني, punctuation & digit obfuscation, 2-char spaced evasions, and custom replacement without false positives', () => {
      const seededRules = [
        {
          id: 201,
          pattern: 'سبام_اعلاني',
          normalizedPattern: 'سبام_اعلاني',
          matchType: 'substring' as const,
          action: 'replace' as const,
          replacement: '[إعلان]',
          isActive: true,
        },
        {
          id: 202,
          pattern: 'احتيال_مالي',
          normalizedPattern: 'احتيال_مالي',
          matchType: 'substring' as const,
          action: 'block' as const,
          isActive: true,
        },
        {
          id: 203,
          pattern: 'كلب',
          matchType: 'exact' as const,
          action: 'replace' as const,
          replacement: '[ممنوع]',
          isActive: true,
        },
        {
          id: 204,
          pattern: 'سب',
          matchType: 'exact' as const,
          action: 'replace' as const,
          isActive: true,
        },
      ];

      expect(matchWordFilters('هذا سبام اعلاني هنا', seededRules).matched).toBe(true);
      expect(matchWordFilters('هذا سبام اعلاني هنا', seededRules).sanitizedText).toBe(
        'هذا [إعلان] هنا'
      );
      expect(matchWordFilters('هذا سبام_اعلاني هنا', seededRules).matched).toBe(true);
      expect(matchWordFilters('هذا سباماعلاني هنا', seededRules).matched).toBe(true);
      expect(matchWordFilters('احذر احتيال مالي خطير', seededRules).blocked).toBe(true);

      // Punctuation & sandwiched-digit evasions + 2-char spaced evasion
      for (const evasion of ['ك,ل,ب', 'ك:ل:ب', 'ك•ل•ب', 'ك—ل—ب', 'ك1ل2ب']) {
        const res = matchWordFilters(`يا ${evasion} هنا`, seededRules);
        expect(res.matched).toBe(true);
        expect(res.sanitizedText).toBe('يا [ممنوع] هنا');
      }

      const twoCharSpaced = matchWordFilters('بلاش س ب لو سمحت', seededRules);
      expect(twoCharSpaced.matched).toBe(true);
      expect(twoCharSpaced.sanitizedText).toBe('بلاش *** لو سمحت');

      // Zero false positives on benign Arabic sentences and standalone numbers
      const benignRules = [
        ...seededRules,
        { id: 205, pattern: 'بش', matchType: 'substring' as const, action: 'block' as const, isActive: true },
        { id: 206, pattern: 'احا', matchType: 'substring' as const, action: 'block' as const, isActive: true },
      ];
      for (const sentence of [
        'أنا أحب الشات كثيراً',
        'أهلاً بكم في مكتبة السلام',
        'كل بناء جميل في بغداد',
        'رقم 123 جميل في عام 2026',
      ]) {
        const res = matchWordFilters(sentence, benignRules);
        expect(res.matched).toBe(false);
        expect(res.blocked).toBe(false);
      }
    });

    it('detects an active ban even when >= 5 newer room_kick rows exist in live TiDB', async () => {
      const unique = Date.now().toString(36);
      const rankMemberA = await scopeA.getRankByKey('member');
      const target = await scopeA.createMember({
        username: `m1_kickshadow_${unique}`,
        nickname: `طرد_متكرر_${unique}`,
        rankId: rankMemberA?.id ?? null,
      });
      createdMemberIdsA.push(target!.id);

      const accountBan = await scopeA.createBan({
        targetMemberId: target!.id,
        targetUsername: target!.username,
        targetNickname: target!.nickname,
        banType: 'account',
        reason: 'حظر دائم يجب ألا يُحجب',
      });
      createdBanIdsA.push(accountBan.id);

      for (let i = 0; i < 6; i++) {
        const kick = await scopeA.createBan({
          targetMemberId: target!.id,
          targetUsername: target!.username,
          targetNickname: target!.nickname,
          banType: 'room_kick',
          reason: `طرد من غرفة رقم ${i + 1}`,
        });
        createdBanIdsA.push(kick.id);
      }

      const found = await scopeA.checkActiveBan({
        memberId: target!.id,
        username: target!.username,
        nickname: target!.nickname,
      });
      expect(found).not.toBeNull();
      expect(found?.ban.id).toBe(accountBan.id);
      expect(found?.ban.banType).toBe('account');
    });

    it('immediately revokes elevated JWT permissions when the assigned rank is deleted', async () => {
      const unique = Date.now().toString(36);
      const customRank = await scopeA.upsertRank({
        keyName: `temp_mod_${unique}`,
        nameAr: 'مراقب مؤقت للاختبار',
        weight: 65,
        color: '#22c55e',
        badgeIcon: 'shield',
        permissionsMask: PERMISSIONS.BAN_USER.toString(10),
      });
      expect(customRank).not.toBeNull();
      createdRankIdsA.push(customRank!.id);

      const member = await scopeA.createMember({
        username: `m1_delrank_${unique}`,
        nickname: `عضو_رتبة_${unique}`,
        rankId: customRank!.id,
      });
      createdMemberIdsA.push(member!.id);

      const sessionId = crypto.randomUUID();
      await scopeA.createSession({
        id: sessionId,
        memberId: member!.id,
        nicknameSnapshot: member!.nickname,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      createdSessionIdsA.push(sessionId);

      const token = await signTenantToken(
        buildTenantPayloadFromRecord({
          tenantId: tenantA.id,
          slug: tenantA.slug,
          sessionId,
          memberId: member!.id,
          username: member!.username,
          nickname: member!.nickname,
          roleKey: customRank!.keyName,
          rankWeight: customRank!.weight,
          permissionsMask: PERMISSIONS.BAN_USER,
          isStealth: false,
          isGuest: false,
        })
      );

      const req = new Request('https://alsultan.local/api/t/sultan-vip/sync', {
        headers: {
          cookie: `${tenantCookieName(tenantA.slug)}=${token}`,
        },
      });

      const beforeDelete = await requireTenantAuth(req, tenantA.slug);
      expect(beforeDelete.roleKey).toBe(customRank!.keyName);
      expect(beforeDelete.rankWeight).toBe(65);
      expect(beforeDelete.permissionsMask).toBe(PERMISSIONS.BAN_USER);

      const deleted = await scopeA.deleteRank(customRank!.id);
      expect(deleted).toBe(true);

      const refreshedMember = await scopeA.getMemberById(member!.id);
      expect(refreshedMember?.rankId).toBeNull();

      const afterDelete = await requireTenantAuth(req, tenantA.slug);
      expect(afterDelete.roleKey).toBe('member');
      expect(afterDelete.rankWeight).toBe(10);
      expect(afterDelete.permissionsMask).toBe(0n);
      expect(hasPermission(afterDelete, 'BAN_USER')).toBe(false);
    });

    it('returns null from extractClientIp when IP headers are absent and prevents shared IP-ban collisions', async () => {
      const headerlessReq = new Request('https://alsultan.local/api/t/sultan-vip/sync');
      expect(extractClientIp(headerlessReq)).toBeNull();

      const unknownReq = new Request('https://alsultan.local/api/t/sultan-vip/sync', {
        headers: { 'x-forwarded-for': 'unknown', 'x-real-ip': '  ' },
      });
      expect(extractClientIp(unknownReq)).toBeNull();

      const forwardedReq = new Request('https://alsultan.local/api/t/sultan-vip/sync', {
        headers: { 'x-forwarded-for': '198.51.100.99, 10.0.0.1' },
      });
      expect(extractClientIp(forwardedReq)).toBe('198.51.100.99');

      // Even if a legacy '0.0.0.0' IP ban row existed, headerless users do not collide with it
      const unique = Date.now().toString(36);
      const legacyZeroIpBan = await scopeA.createBan({
        banIpHash: hashIp('0.0.0.0'),
        banType: 'ip',
        reason: 'حظر قديم لا ينبغي أن يصيب الطلبات بدون ترويسة IP',
      });
      createdBanIdsA.push(legacyZeroIpBan.id);

      const member = await scopeA.createMember({
        username: `m1_noip_${unique}`,
        nickname: `بدون_ايبي_${unique}`,
      });
      createdMemberIdsA.push(member!.id);

      const sessionId = crypto.randomUUID();
      await scopeA.createSession({
        id: sessionId,
        memberId: member!.id,
        nicknameSnapshot: member!.nickname,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      createdSessionIdsA.push(sessionId);

      const token = await signTenantToken(
        buildTenantPayloadFromRecord({
          tenantId: tenantA.id,
          slug: tenantA.slug,
          sessionId,
          memberId: member!.id,
          username: member!.username,
          nickname: member!.nickname,
          roleKey: 'member',
          rankWeight: 10,
          permissionsMask: 0n,
          isStealth: false,
          isGuest: false,
        })
      );

      const reqNoIp = new Request('https://alsultan.local/api/t/sultan-vip/sync', {
        headers: { cookie: `${tenantCookieName(tenantA.slug)}=${token}` },
      });
      const ctx = await requireTenantAuth(reqNoIp, tenantA.slug);
      expect(ctx.memberId).toBe(member!.id);
    });

    it('restricts Super Admin permission bypass and immunity strictly to platformRole === super_admin', () => {
      const fake999ZeroMask = {
        memberId: 901,
        rankWeight: 999,
        permissionsMask: 0n,
        platformRole: null,
      };
      const fake999AllMask = {
        memberId: 902,
        rankWeight: 999,
        permissionsMask: ALL_PERMISSIONS_MASK,
        platformRole: null,
      };
      const realSuperAdmin = {
        memberId: 903,
        rankWeight: 999,
        permissionsMask: 0n,
        platformRole: 'super_admin' as const,
      };
      const regularTarget = {
        memberId: 904,
        rankWeight: 10,
        permissionsMask: 0n,
        platformRole: null,
      };

      expect(hasPermission(fake999ZeroMask, 'BAN_USER')).toBe(false);
      expect(hasPermission(fake999ZeroMask, 'ADMIN_PANEL')).toBe(false);
      expect(hasPermission(realSuperAdmin, 'BAN_USER')).toBe(true);
      expect(hasPermission(realSuperAdmin, 'ADMIN_PANEL')).toBe(true);

      const fakeMenu = getMemberClickMenu(fake999ZeroMask, regularTarget);
      expect(fakeMenu.mode).toBe('regular');
      expect(fakeMenu.extendedGroups).toHaveLength(0);

      // Non-super_admin weight 999 cannot act on equal weight or on real Super Admin
      expect(canActOnTarget(fake999AllMask, fake999ZeroMask)).toBe(false);
      expect(canActOnTarget(fake999AllMask, realSuperAdmin)).toBe(false);
      // Real Super Admin can act on non-super_admin weight 999
      expect(canActOnTarget(realSuperAdmin, fake999AllMask)).toBe(true);
    });
  });
});
