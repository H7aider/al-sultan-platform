import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDbPool, db } from '@/db';
import {
  auditLogs,
  banners,
  bans,
  eventEntries,
  events,
  gifts,
  platformUsers,
  roomMics,
  rooms,
  tenantMedia,
  tenantMembers,
  tenantRanks,
  tenants,
  tenantSessions,
  tenantSettings,
  wordFilters,
} from '@/db/schema';
import {
  buildTenantPayloadFromRecord,
  hashPassword,
  PLATFORM_COOKIE_NAME,
  signPlatformToken,
  signTenantToken,
  tenantCookieName,
  verifyPassword,
} from '@/lib/auth';
import {
  ALL_PERMISSION_KEYS,
  ALL_PERMISSIONS_MASK,
  decodePermissions,
  DEFAULT_RANK_TIERS,
  encodePermissions,
  serializePermissionsMask,
} from '@/lib/permissions';
import {
  createTenantScope,
  resolveTenantBySlug,
  type ResolvedTenant,
  type TenantScope,
} from '@/lib/tenant-dal';

import { GET as getAnalytics } from '@/app/api/t/[slug]/admin/analytics/route';
import {
  DELETE as deleteAuditLogs,
  GET as getAuditLogs,
  PATCH as patchAuditLogs,
} from '@/app/api/t/[slug]/admin/audit-logs/route';
import {
  GET as getBanners,
  POST as postBanner,
} from '@/app/api/t/[slug]/admin/banners/route';
import {
  DELETE as deleteBanner,
  PATCH as patchBanner,
} from '@/app/api/t/[slug]/admin/banners/[bannerId]/route';
import {
  GET as getBans,
  POST as postBan,
} from '@/app/api/t/[slug]/admin/bans/route';
import { DELETE as deleteBan } from '@/app/api/t/[slug]/admin/bans/[banId]/route';
import {
  GET as getEvents,
  POST as postEvent,
} from '@/app/api/t/[slug]/admin/events/route';
import {
  DELETE as deleteEvent,
  PATCH as patchEvent,
} from '@/app/api/t/[slug]/admin/events/[eventId]/route';
import {
  GET as getGifts,
  POST as postGift,
} from '@/app/api/t/[slug]/admin/gifts/route';
import {
  DELETE as deleteGift,
  PATCH as patchGift,
} from '@/app/api/t/[slug]/admin/gifts/[giftId]/route';
import { POST as postAdminMedia } from '@/app/api/t/[slug]/admin/media/route';
import { GET as getAdminMedia } from '@/app/api/t/[slug]/admin/media/[mediaId]/route';
import { GET as getMembers } from '@/app/api/t/[slug]/admin/members/route';
import {
  DELETE as deleteMember,
  GET as getMemberDetail,
  PATCH as patchMember,
} from '@/app/api/t/[slug]/admin/members/[memberId]/route';
import {
  GET as getModerators,
  POST as postModerator,
} from '@/app/api/t/[slug]/admin/moderators/route';
import { PATCH as patchModerator } from '@/app/api/t/[slug]/admin/moderators/[memberId]/route';
import {
  GET as getRanks,
  POST as postRank,
} from '@/app/api/t/[slug]/admin/ranks/route';
import {
  DELETE as deleteRank,
  PATCH as patchRank,
} from '@/app/api/t/[slug]/admin/ranks/[rankId]/route';
import {
  GET as getRooms,
  POST as postRoom,
} from '@/app/api/t/[slug]/admin/rooms/route';
import {
  DELETE as deleteRoom,
  PATCH as patchRoom,
} from '@/app/api/t/[slug]/admin/rooms/[roomId]/route';
import {
  GET as getRules,
  PUT as putRules,
} from '@/app/api/t/[slug]/admin/rules/route';
import {
  GET as getStaffLogin,
  PUT as putStaffLogin,
} from '@/app/api/t/[slug]/admin/staff-login/route';
import {
  GET as getTheme,
  PUT as putTheme,
} from '@/app/api/t/[slug]/admin/theme/route';
import { PATCH as patchVipName } from '@/app/api/t/[slug]/admin/vip-names/[memberId]/route';
import {
  GET as getWordFilters,
  POST as postWordFilter,
} from '@/app/api/t/[slug]/admin/word-filters/route';
import { DELETE as deleteWordFilter } from '@/app/api/t/[slug]/admin/word-filters/[filterId]/route';
import { POST as testWordFilter } from '@/app/api/t/[slug]/admin/word-filters/test/route';

function makePngBytes(size = 128): Buffer {
  const buf = Buffer.alloc(size, 0x00);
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

function slugCtx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function jsonReq(
  url: string,
  method: string,
  cookieHeader: string,
  body?: unknown
): Request {
  return new Request(url, {
    method,
    headers: {
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('Milestone M4 — Owner Internal Admin Panel (/c/[slug]/admin & /api/t/[slug]/admin)', () => {
  const runSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const testSlug = `m4-admin-${runSuffix}`;

  let seededSultan: ResolvedTenant;
  let seededBaghdad: ResolvedTenant;
  let testTenant!: ResolvedTenant;
  let testScope!: TenantScope;

  let testOwnerUserId = 0;
  let superAdminUserId = 0;
  let supportUserId = 0;

  let ownerCookie = '';
  let superOverrideCookie = '';
  let regularCookie = '';
  let ownerPlatformCookie = '';
  let baghdadOwnerPlatformCookie = '';
  let superPlatformCookie = '';
  let supportPlatformCookie = '';

  let ownerMemberId = 0;
  let regularMemberId = 0;

  const createdMediaIdsBaghdad: string[] = [];

  beforeAll(async () => {
    const a = await resolveTenantBySlug('sultan-vip');
    const b = await resolveTenantBySlug('baghdad-nights');
    if (!a || !b) {
      throw new Error('Seeded tenants sultan-vip and baghdad-nights are required');
    }
    seededSultan = a;
    seededBaghdad = b;

    const pUsers = await db.select().from(platformUsers);
    const superUser = pUsers.find((u) => u.role === 'super_admin')!;
    const supportUser = pUsers.find((u) => u.role === 'support')!;
    const baghdadOwnerUser = pUsers.find((u) => u.id === seededBaghdad.ownerUserId)!;
    superAdminUserId = superUser.id;
    supportUserId = supportUser.id;

    // Create isolated ephemeral owner user + tenant for M4 tests (zero collision with M2/M3)
    const now = new Date();
    const [ownerRes] = await db.insert(platformUsers).values({
      username: `m4_owner_${runSuffix}`.slice(0, 60),
      displayName: 'مالك اختبار م4',
      email: `m4_owner_${runSuffix}@test.local`,
      passwordHash: await hashPassword('OwnerTest#2026'),
      role: 'owner',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    testOwnerUserId = Number(ownerRes.insertId);

    const [tRes] = await db.insert(tenants).values({
      slug: testSlug,
      name: 'شات اختبار الإدارة م4',
      ownerUserId: testOwnerUserId,
      status: 'active',
      plan: 'royal',
      maxRooms: 25,
      maxOnline: 500,
      maxStorageMb: 512,
      createdAt: now,
      updatedAt: now,
    });
    const testTenantId = Number(tRes.insertId);
    const resolved = await resolveTenantBySlug(testSlug);
    if (!resolved) throw new Error('Failed to resolve ephemeral M4 test tenant');
    testTenant = resolved;
    testScope = createTenantScope(testTenant.id);

    // Seed default 6 ranks in ephemeral tenant
    const rankMap = new Map<string, number>();
    for (const tier of DEFAULT_RANK_TIERS) {
      const [rRes] = await db.insert(tenantRanks).values({
        tenantId: testTenantId,
        keyName: tier.keyName,
        nameAr: tier.nameAr,
        weight: tier.weight,
        color: tier.color,
        badgeIcon: tier.badgeIcon,
        permissionsMask: serializePermissionsMask(tier.mask),
        permissionsJson: decodePermissions(tier.mask),
        isSystem: tier.isSystem,
        createdAt: now,
      });
      rankMap.set(tier.keyName, Number(rRes.insertId));
    }

    // Seed default room + mics
    const defRoom = await testScope.createRoom({
      name: 'الغرفة العامة',
      isDefault: true,
      maxUsers: 100,
    });

    await db.insert(tenantSettings).values({
      tenantId: testTenantId,
      chatTitle: testTenant.name,
      welcomeMessage: 'أهلاً بكم',
      themePreset: 'royal-dark',
      primaryColor: '#d97706',
      accentColor: '#6366f1',
      bgColor: '#0f172a',
      allowGuests: true,
      allowRegistration: true,
      defaultRoomId: defRoom?.id ?? null,
      rulesJson: { sections: [] },
      staffLoginTitle: 'بوابة الإدارة',
      staffLoginSubtitle: 'للمشرفين فقط',
      staffLoginShowRoster: true,
      likeCooldownHours: 24,
      updatedAt: now,
    });

    // Platform cookies
    ownerPlatformCookie = `${PLATFORM_COOKIE_NAME}=${await signPlatformToken({
      scope: 'platform',
      userId: testOwnerUserId,
      username: `m4_owner_${runSuffix}`,
      displayName: 'مالك اختبار م4',
      role: 'owner',
    })}`;
    baghdadOwnerPlatformCookie = `${PLATFORM_COOKIE_NAME}=${await signPlatformToken({
      scope: 'platform',
      userId: baghdadOwnerUser.id,
      username: baghdadOwnerUser.username,
      displayName: baghdadOwnerUser.displayName,
      role: 'owner',
    })}`;
    superPlatformCookie = `${PLATFORM_COOKIE_NAME}=${await signPlatformToken({
      scope: 'platform',
      userId: superUser.id,
      username: superUser.username,
      displayName: superUser.displayName,
      role: 'super_admin',
    })}`;
    supportPlatformCookie = `${PLATFORM_COOKIE_NAME}=${await signPlatformToken({
      scope: 'platform',
      userId: supportUser.id,
      username: supportUser.username,
      displayName: supportUser.displayName,
      role: 'support',
    })}`;

    // Owner member + tenant cookie
    const ownerMem = await testScope.createMember({
      platformUserId: testOwnerUserId,
      username: `m4_owner_${runSuffix}`.slice(0, 60),
      nickname: 'فهد_المالك',
      passwordHash: await hashPassword('OwnerTest#2026'),
      rankId: rankMap.get('owner') ?? null,
      currentRoomId: defRoom?.id ?? null,
    });
    ownerMemberId = ownerMem!.id;

    const ownerSessId = crypto.randomUUID();
    await testScope.createSession({
      id: ownerSessId,
      memberId: ownerMemberId,
      platformUserId: testOwnerUserId,
      nicknameSnapshot: ownerMem!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    ownerCookie = `${tenantCookieName(testSlug)}=${await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: testTenant.id,
        slug: testSlug,
        sessionId: ownerSessId,
        memberId: ownerMemberId,
        username: ownerMem!.username,
        nickname: ownerMem!.nickname,
        roleKey: 'owner',
        rankWeight: 100,
        permissionsMask: ALL_PERMISSIONS_MASK,
        isStealth: false,
        isGuest: false,
        platformUserId: testOwnerUserId,
        platformRole: 'owner',
      })
    )}`;

    // Super Admin override tenant cookie
    const superSessId = crypto.randomUUID();
    await testScope.createSession({
      id: superSessId,
      memberId: ownerMemberId,
      platformUserId: superAdminUserId,
      nicknameSnapshot: superUser.displayName,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    superOverrideCookie = `${tenantCookieName(testSlug)}=${await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: testTenant.id,
        slug: testSlug,
        sessionId: superSessId,
        memberId: ownerMemberId,
        username: superUser.username,
        nickname: superUser.displayName,
        roleKey: 'super_admin',
        rankWeight: 999,
        permissionsMask: ALL_PERMISSIONS_MASK,
        isStealth: true,
        isGuest: false,
        isPlatformOverride: true,
        platformUserId: superAdminUserId,
        platformRole: 'super_admin',
      })
    )}`;

    // Regular member + tenant cookie
    const regMem = await testScope.createMember({
      username: `m4_reg_${runSuffix}`.slice(0, 60),
      nickname: 'عضو_مختبر',
      passwordHash: await hashPassword('Secret#123'),
      rankId: rankMap.get('member') ?? null,
      currentRoomId: defRoom?.id ?? null,
    });
    regularMemberId = regMem!.id;

    const regSessId = crypto.randomUUID();
    await testScope.createSession({
      id: regSessId,
      memberId: regularMemberId,
      nicknameSnapshot: regMem!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    regularCookie = `${tenantCookieName(testSlug)}=${await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: testTenant.id,
        slug: testSlug,
        sessionId: regSessId,
        memberId: regularMemberId,
        username: regMem!.username,
        nickname: regMem!.nickname,
        roleKey: 'member',
        rankWeight: 10,
        permissionsMask: 0n,
        isStealth: false,
        isGuest: false,
      })
    )}`;
  }, 60_000);

  afterAll(async () => {
    try {
      if (createdMediaIdsBaghdad.length > 0) {
        await db
          .delete(tenantMedia)
          .where(
            and(
              eq(tenantMedia.tenantId, seededBaghdad.id),
              inArray(tenantMedia.id, createdMediaIdsBaghdad)
            )
          );
      }

      if (testTenant?.id) {
        const tid = testTenant.id;
        await db.delete(eventEntries).where(eq(eventEntries.tenantId, tid));
        await db.delete(events).where(eq(events.tenantId, tid));
        await db.delete(gifts).where(eq(gifts.tenantId, tid));
        await db.delete(banners).where(eq(banners.tenantId, tid));
        await db.delete(wordFilters).where(eq(wordFilters.tenantId, tid));
        await db.delete(bans).where(eq(bans.tenantId, tid));
        await db.delete(tenantMedia).where(eq(tenantMedia.tenantId, tid));
        await db.delete(roomMics).where(eq(roomMics.tenantId, tid));
        await db.delete(rooms).where(eq(rooms.tenantId, tid));
        await db.delete(tenantSessions).where(eq(tenantSessions.tenantId, tid));
        await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tid));
        await db.delete(tenantRanks).where(eq(tenantRanks.tenantId, tid));
        await db.delete(tenantSettings).where(eq(tenantSettings.tenantId, tid));
        await db.delete(auditLogs).where(eq(auditLogs.tenantId, tid));
        await db.delete(tenants).where(eq(tenants.id, tid));
      }

      if (testOwnerUserId > 0) {
        await db.delete(platformUsers).where(eq(platformUsers.id, testOwnerUserId));
      }
      void seededSultan;
      void supportUserId;
    } finally {
      await closeDbPool();
    }
  }, 60_000);

  // Suite 1: Auth Matrix & Cross-Tenant Isolation
  describe('Suite 1: Auth Matrix (4 Paths) & Cross-Tenant Isolation', () => {
    it('allows Owner, Super Admin override, Platform Owner, and Platform Super Admin; rejects cross-tenant & non-admin', async () => {
      const unauth = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', ''),
        slugCtx({ slug: testSlug })
      );
      expect(unauth.status).toBe(401);

      const regRes = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', regularCookie),
        slugCtx({ slug: testSlug })
      );
      expect(regRes.status).toBe(403);

      const ownerRes = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(ownerRes.status).toBe(200);

      const superRes = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', superOverrideCookie),
        slugCtx({ slug: testSlug })
      );
      expect(superRes.status).toBe(200);

      const pOwnerRes = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', ownerPlatformCookie),
        slugCtx({ slug: testSlug })
      );
      expect(pOwnerRes.status).toBe(200);

      const pSuperRes = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', superPlatformCookie),
        slugCtx({ slug: testSlug })
      );
      expect(pSuperRes.status).toBe(200);

      // Browser fallback: regular member chat cookie + valid owner platform cookie -> 200
      const fallbackRes = await getAnalytics(
        jsonReq(
          `https://alsultan.local/api/t/${testSlug}/admin/analytics`,
          'GET',
          `${regularCookie}; ${ownerPlatformCookie}`
        ),
        slugCtx({ slug: testSlug })
      );
      expect(fallbackRes.status).toBe(200);

      // Cross-tenant platform owner (baghdad-nights owner on testSlug) -> 403
      const crossPlatformOwner = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', baghdadOwnerPlatformCookie),
        slugCtx({ slug: testSlug })
      );
      expect(crossPlatformOwner.status).toBe(403);

      // Support without tenant override token -> 403
      const supportNoOverride = await getAnalytics(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/analytics`, 'GET', supportPlatformCookie),
        slugCtx({ slug: testSlug })
      );
      expect(supportNoOverride.status).toBe(403);

      // Cross-tenant JWT -> 403 CROSS_TENANT_TOKEN
      const rawOwnerJwt = ownerCookie.split('=')[1];
      const crossJwtRes = await getAnalytics(
        new Request('https://alsultan.local/api/t/baghdad-nights/admin/analytics', {
          method: 'GET',
          headers: { authorization: `Bearer ${rawOwnerJwt}` },
        }),
        slugCtx({ slug: 'baghdad-nights' })
      );
      expect(crossJwtRes.status).toBe(403);
      const crossBody = (await crossJwtRes.json()) as { code: string };
      expect(crossBody.code).toBe('CROSS_TENANT_TOKEN');
    }, 150_000);
  });

  // Suite 2: Rank & Tier Builder + Delegated ADMIN_PANEL Auth
  describe('Suite 2: Rank Builder (25-bit mask, escalation guard, system rank protection)', () => {
    it('creates custom ADMIN_PANEL rank, authenticates delegated holder, blocks escalation & system deletion', async () => {
      const createRes = await postRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', ownerCookie, {
          keyName: 'm4_admin_helper',
          nameAr: 'مساعد إداري اختباري',
          weight: 65,
          color: '#22d3ee',
          badgeIcon: 'award',
          permissions: ['ADMIN_PANEL', 'MANAGE_WALL', 'MANAGE_EVENTS'],
        }),
        slugCtx({ slug: testSlug })
      );
      expect(createRes.status).toBe(201);
      const { rank } = (await createRes.json()) as {
        rank: { id: number; permissionsMask: string; permissionsJson: string[] };
      };
      const expectedMask = serializePermissionsMask(
        encodePermissions(['ADMIN_PANEL', 'MANAGE_WALL', 'MANAGE_EVENTS'])
      );
      expect(rank.permissionsMask).toBe(expectedMask);
      expect(rank.permissionsJson).toEqual(['ADMIN_PANEL', 'MANAGE_WALL', 'MANAGE_EVENTS']);

      await testScope.updateMember(regularMemberId, { rankId: rank.id });
      const delegatedRes = await getRanks(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'GET', regularCookie),
        slugCtx({ slug: testSlug })
      );
      expect(delegatedRes.status).toBe(200);

      const patchRes = await patchRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${rank.id}`, 'PATCH', ownerCookie, {
          nameAr: 'مساعد إداري محدث',
          permissions: ['ADMIN_PANEL', 'CHANGE_RANK'],
        }),
        slugCtx({ slug: testSlug, rankId: String(rank.id) })
      );
      expect(patchRes.status).toBe(200);

      // Rank escalation denied (weight 80 >= 65)
      const escalateRes = await postRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', regularCookie, {
          keyName: 'esc_rank',
          nameAr: 'رتبة تصعيد',
          weight: 80,
          permissions: ['ADMIN_PANEL'],
        }),
        slugCtx({ slug: testSlug })
      );
      expect(escalateRes.status).toBe(403);

      // Weight >= 100 blocked even for owner
      const overWeightRes = await postRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', ownerCookie, {
          keyName: 'over_rank',
          nameAr: 'رتبة مبالغ بها',
          weight: 100,
          permissions: [],
        }),
        slugCtx({ slug: testSlug })
      );
      expect(overWeightRes.status).toBe(400);

      // System rank protected
      const ownerRank = await testScope.getRankByKey('owner');
      const delSysRes = await deleteRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${ownerRank!.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, rankId: String(ownerRank!.id) })
      );
      expect(delSysRes.status).toBe(403);

      // Deleting custom rank clears rankId & revokes access immediately
      const delRes = await deleteRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${rank.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, rankId: String(rank.id) })
      );
      expect(delRes.status).toBe(200);

      const postDeleteAuth = await getRanks(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'GET', regularCookie),
        slugCtx({ slug: testSlug })
      );
      expect(postDeleteAuth.status).toBe(403);

      const memberRank = await testScope.getRankByKey('member');
      await testScope.updateMember(regularMemberId, { rankId: memberRank?.id ?? null });
    }, 150_000);
  });

  // Suite 3: Member Registry & Moderator Registry
  describe('Suite 3: Member Registry & Moderator Registry', () => {
    it('searches members, omits passwordHash, resets password, tracks moderator actions & expiry', async () => {
      const listRes = await getMembers(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members?search=عضو_مختبر`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { members: Array<Record<string, unknown>> };
      expect(listBody.members.length).toBeGreaterThanOrEqual(1);
      expect(listBody.members[0]).not.toHaveProperty('passwordHash');

      const detailRes = await getMemberDetail(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${regularMemberId}`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
      );
      expect(detailRes.status).toBe(200);
      const detailBody = (await detailRes.json()) as { member: Record<string, unknown> };
      expect(detailBody.member).not.toHaveProperty('passwordHash');

      const updateRes = await patchMember(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${regularMemberId}`, 'PATCH', ownerCookie, {
          nickname: 'نك_محدث_م4',
          points: 333,
          newPassword: 'NewPass#2026',
        }),
        slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
      );
      expect(updateRes.status).toBe(200);
      const updatedMember = await testScope.getMemberById(regularMemberId);
      expect(updatedMember?.points).toBe(333);
      expect(updatedMember?.previousNicksJson).toContain('عضو_مختبر');
      expect(await verifyPassword('NewPass#2026', updatedMember!.passwordHash!)).toBe(true);

      // Protect tenant owner from deletion
      const delOwnerRes = await deleteMember(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${ownerMemberId}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, memberId: String(ownerMemberId) })
      );
      expect(delOwnerRes.status).toBe(403);

      // Promote to moderator for 7 days & record audit log action
      const modRank = await testScope.getRankByKey('moderator');
      const promoteRes = await postModerator(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/moderators`, 'POST', ownerCookie, {
          memberId: regularMemberId,
          rankId: modRank!.id,
          durationDays: 7,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(promoteRes.status).toBe(200);

      await testScope.writeAuditLog({
        actorMemberId: regularMemberId,
        actorLabel: 'نك_محدث_م4',
        action: 'm4.test.kick',
        targetType: 'member',
        targetId: '999',
      });

      const modsRes = await getModerators(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/moderators`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(modsRes.status).toBe(200);
      const modsBody = (await modsRes.json()) as {
        moderators: Array<{
          memberId: number;
          remainingDays: number | null;
          actionCounts: { totalActions: number; kicksCount: number };
        }>;
      };
      const foundMod = modsBody.moderators.find((m) => m.memberId === regularMemberId);
      expect(foundMod).toBeDefined();
      expect(foundMod!.remainingDays).toBeGreaterThanOrEqual(6);
      expect(foundMod!.remainingDays).toBeLessThanOrEqual(7);
      expect(foundMod!.actionCounts.totalActions).toBeGreaterThanOrEqual(1);
      expect(foundMod!.actionCounts.kicksCount).toBeGreaterThanOrEqual(1);

      const demoteRes = await patchModerator(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/moderators/${regularMemberId}`, 'PATCH', ownerCookie, {
          demote: true,
        }),
        slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
      );
      expect(demoteRes.status).toBe(200);

      const disposable = await testScope.createMember({
        username: `m4_disp_${Date.now().toString(36)}`,
        nickname: 'عضو_للحذف',
      });
      const delDispRes = await deleteMember(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${disposable!.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, memberId: String(disposable!.id) })
      );
      expect(delDispRes.status).toBe(200);
      expect(await testScope.getMemberById(disposable!.id)).toBeNull();
    }, 150_000);
  });

  // Suite 4: Banner Manager, Media Quota & Cross-Tenant Media Isolation
  describe('Suite 4: Banner Manager, Media Upload & Storage Quota', () => {
    it('uploads isolated media, lists inactive banners, rejects unsafe URL/SVG/quota overflow/cross-tenant media', async () => {
      const fd = new FormData();
      fd.append('file', new File([new Uint8Array(makePngBytes(256))], 'banner.png', { type: 'image/png' }));
      fd.append('kind', 'banner');
      const uploadRes = await postAdminMedia(
        new Request(`https://alsultan.local/api/t/${testSlug}/admin/media`, {
          method: 'POST',
          headers: { cookie: ownerCookie },
          body: fd,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(uploadRes.status).toBe(201);
      const uploadBody = (await uploadRes.json()) as { id: string; url: string };
      expect(uploadBody.url).toBe(`/api/t/${testSlug}/media/${uploadBody.id}`);

      const previewSame = await getAdminMedia(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/media/${uploadBody.id}`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug, mediaId: uploadBody.id })
      );
      expect(previewSame.status).toBe(200);
      expect(previewSame.headers.get('X-Content-Type-Options')).toBe('nosniff');

      const previewCross = await getAdminMedia(
        jsonReq(`https://alsultan.local/api/t/baghdad-nights/admin/media/${uploadBody.id}`, 'GET', baghdadOwnerPlatformCookie),
        slugCtx({ slug: 'baghdad-nights', mediaId: uploadBody.id })
      );
      expect(previewCross.status).toBe(404);

      const svgFd = new FormData();
      svgFd.append('file', new File(['<svg onload="alert(1)"/>'], 'xss.svg', { type: 'image/svg+xml' }));
      svgFd.append('kind', 'banner');
      const svgRes = await postAdminMedia(
        new Request(`https://alsultan.local/api/t/${testSlug}/admin/media`, {
          method: 'POST',
          headers: { cookie: ownerCookie },
          body: svgFd,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(svgRes.status).toBe(415);

      const unsafeBannerRes = await postBanner(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/banners`, 'POST', ownerCookie, {
          title: 'بنر غير آمن',
          placement: 'login_top',
          linkUrl: 'javascript:alert(1)',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(unsafeBannerRes.status).toBe(400);

      // Cross-tenant mediaId rejection
      const fdB = new FormData();
      fdB.append('file', new File([new Uint8Array(makePngBytes(64))], 'b.png', { type: 'image/png' }));
      fdB.append('kind', 'banner');
      const uploadB = await postAdminMedia(
        new Request('https://alsultan.local/api/t/baghdad-nights/admin/media', {
          method: 'POST',
          headers: { cookie: baghdadOwnerPlatformCookie },
          body: fdB,
        }),
        slugCtx({ slug: 'baghdad-nights' })
      );
      const uploadBBody = (await uploadB.json()) as { id: string };
      createdMediaIdsBaghdad.push(uploadBBody.id);

      const crossMediaBanner = await postBanner(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/banners`, 'POST', ownerCookie, {
          title: 'بنر عابر للمستأجر',
          placement: 'login_top',
          mediaId: uploadBBody.id,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(crossMediaBanner.status).toBe(404);

      const bannerRes = await postBanner(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/banners`, 'POST', ownerCookie, {
          title: 'بنر إداري مجدول',
          placement: 'chat_top',
          mediaId: uploadBody.id,
          linkUrl: `/c/${testSlug}/rules`,
          sortOrder: 5,
          isActive: false,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(bannerRes.status).toBe(201);
      const { banner } = (await bannerRes.json()) as { banner: { id: number; mediaUrl: string } };
      expect(banner.mediaUrl).toBe(`/api/t/${testSlug}/media/${uploadBody.id}`);

      const listBanners = await getBanners(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/banners`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      const listBody = (await listBanners.json()) as { banners: Array<{ id: number; isActive: boolean }> };
      expect(listBody.banners.some((b) => b.id === banner.id && b.isActive === false)).toBe(true);

      await patchBanner(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/banners/${banner.id}`, 'PATCH', ownerCookie, {
          isActive: true,
        }),
        slugCtx({ slug: testSlug, bannerId: String(banner.id) })
      );

      // Storage quota enforcement (maxStorageMb = 0 -> 413)
      await db.update(tenants).set({ maxStorageMb: 0 }).where(eq(tenants.id, testTenant.id));
      try {
        const overQuotaFd = new FormData();
        overQuotaFd.append(
          'file',
          new File([new Uint8Array(makePngBytes(128))], 'over.png', { type: 'image/png' })
        );
        overQuotaFd.append('kind', 'banner');
        const quotaRes = await postAdminMedia(
          new Request(`https://alsultan.local/api/t/${testSlug}/admin/media`, {
            method: 'POST',
            headers: { cookie: ownerCookie },
            body: overQuotaFd,
          }),
          slugCtx({ slug: testSlug })
        );
        expect(quotaRes.status).toBe(413);
        const qBody = (await quotaRes.json()) as { code: string };
        expect(qBody.code).toBe('STORAGE_QUOTA_EXCEEDED');
      } finally {
        await db.update(tenants).set({ maxStorageMb: 512 }).where(eq(tenants.id, testTenant.id));
      }

      const delBannerRes = await deleteBanner(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/banners/${banner.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, bannerId: String(banner.id) })
      );
      expect(delBannerRes.status).toBe(200);
    }, 150_000);
  });

  // Suite 5: VIP Names Studio
  describe('Suite 5: VIP & Featured Names Studio', () => {
    it('sets isFeaturedVip & vipStyleJson and pins featured member to top of online list', async () => {
      await testScope.touchPresence(regularMemberId);
      const vipRes = await patchVipName(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/vip-names/${regularMemberId}`, 'PATCH', ownerCookie, {
          decoratedNick: '👑 نك مميز ذهبي 👑',
          isFeaturedVip: true,
          vipStyleJson: {
            gradientFrom: '#f59e0b',
            gradientTo: '#ec4899',
            glowColor: '#f59e0b',
            glowIntensity: 12,
            frameStyle: 'royal',
            pinToTop: true,
          },
        }),
        slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
      );
      expect(vipRes.status).toBe(200);
      const online = await testScope.listOnlineMembers();
      expect(online[0]?.id).toBe(regularMemberId);
      expect(online[0]?.isFeaturedVip).toBe(true);
    }, 150_000);
  });

  // Suite 6: Word Filters & isSafeRegexPattern
  describe('Suite 6: Word Filter & isSafeRegexPattern Validation', () => {
    it('rejects empty patterns, unsupported actions, unsafe regexes; accepts RE2 regex & catches evasion', async () => {
      const emptyRes = await postWordFilter(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/word-filters`, 'POST', ownerCookie, {
          pattern: '   ',
          matchType: 'substring',
          action: 'block',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(emptyRes.status).toBe(400);

      const badActionRes = await postWordFilter(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/word-filters`, 'POST', ownerCookie, {
          pattern: 'سبام',
          matchType: 'substring',
          action: 'kick',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(badActionRes.status).toBe(400);

      for (const unsafe of ['(a)\\1', '(?=a)a', 'a{1000}']) {
        const badRe = await postWordFilter(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/word-filters`, 'POST', ownerCookie, {
            pattern: unsafe,
            matchType: 'regex',
            action: 'block',
          }),
          slugCtx({ slug: testSlug })
        );
        expect(badRe.status).toBe(400);
        const body = (await badRe.json()) as { code: string };
        expect(body.code).toBe('INVALID_REGEX');
      }

      const safeReRes = await postWordFilter(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/word-filters`, 'POST', ownerCookie, {
          pattern: 'ك[\\s._-]*ل[\\s._-]*ب',
          matchType: 'regex',
          action: 'block',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(safeReRes.status).toBe(201);
      const { filter } = (await safeReRes.json()) as { filter: { id: number } };

      const listRes = await getWordFilters(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/word-filters`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(listRes.status).toBe(200);

      const testRes = await testWordFilter(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/word-filters/test`, 'POST', ownerCookie, {
          text: 'هذا النص يحتوي كـَلْـب مخفي',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(testRes.status).toBe(200);
      const testBody = (await testRes.json()) as {
        result: { matched: boolean; blocked: boolean; highestAction: string };
      };
      expect(testBody.result.matched).toBe(true);
      expect(testBody.result.blocked).toBe(true);
      expect(testBody.result.highestAction).toBe('block');

      await deleteWordFilter(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/word-filters/${filter.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, filterId: String(filter.id) })
      );
    }, 150_000);
  });

  // Suite 7: Rules Builder & Staff Login Builder
  describe('Suite 7: Rules Builder & Staff Login Builder', () => {
    it('persists structured Arabic rulesJson and staffLogin settings', async () => {
      const putRulesRes = await putRules(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/rules`, 'PUT', ownerCookie, {
          intro: 'مرحباً بكم في قوانين الشات',
          updatedNote: 'تحديث م4',
          sections: [
            { title: 'القوانين العامة', items: ['احترام الجميع'] },
            { title: 'قوانين المراقبين', items: ['التدرج بالعقوبة'] },
            { title: 'قوانين السوابر', items: ['متابعة البلاغات'] },
            { title: 'آلية المخالفات', items: ['تنبيه ثم كتم ثم طرد'] },
          ],
        }),
        slugCtx({ slug: testSlug })
      );
      expect(putRulesRes.status).toBe(200);

      const getRulesRes = await getRules(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/rules`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      const rulesBody = (await getRulesRes.json()) as {
        rules: { sections: Array<{ title: string; items: string[] }> };
      };
      expect(rulesBody.rules.sections).toHaveLength(4);

      const putStaffRes = await putStaffLogin(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/staff-login`, 'PUT', ownerCookie, {
          staffLoginTitle: 'بوابة إدارة السلطان المخصصة',
          staffLoginWelcome: 'أهلاً بطاقم الإشراف',
          staffLoginNotice: 'الدخول مراقب أمنياً',
          staffLoginShowRoster: false,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(putStaffRes.status).toBe(200);

      const getStaffRes = await getStaffLogin(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/staff-login`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      const staffBody = (await getStaffRes.json()) as {
        staffLogin: { staffLoginTitle: string; staffLoginSubtitle: string; staffLoginShowRoster: boolean };
      };
      expect(staffBody.staffLogin.staffLoginTitle).toBe('بوابة إدارة السلطان المخصصة');
      expect(staffBody.staffLogin.staffLoginSubtitle).toContain('أهلاً بطاقم الإشراف');
      expect(staffBody.staffLogin.staffLoginShowRoster).toBe(false);
    }, 150_000);
  });

  // Suite 8: 10x Modules (Audit Log Immutability, Analytics, Theme, Rooms, Bans, Gifts & Events)
  describe('Suite 8: 10x Modules (Audit Log, Analytics, Theme, Rooms, Bans, Gifts & Events)', () => {
    it('enforces Audit Log immutability (405) & CSV export and Theme normalization', async () => {
      const delAudit = await deleteAuditLogs();
      expect(delAudit.status).toBe(405);
      const patchAudit = await patchAuditLogs();
      expect(patchAudit.status).toBe(405);

      const csvRes = await getAuditLogs(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/audit-logs?format=csv`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get('Content-Type')).toContain('text/csv');

      const badTheme = await putTheme(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/theme`, 'PUT', ownerCookie, {
          primaryColor: 'not-a-hex',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(badTheme.status).toBe(400);

      const okTheme = await putTheme(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/theme`, 'PUT', ownerCookie, {
          tenantName: 'شات السلطان المحدث',
          chatTitle: 'شات السلطان المحدث',
          themePreset: 'royal_dark',
          primaryColor: '#eab308',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(okTheme.status).toBe(200);
      const getThemeRes = await getTheme(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/theme`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      const themeBody = (await getThemeRes.json()) as {
        theme: { themePreset: string; primaryColor: string };
      };
      expect(themeBody.theme.themePreset).toBe('royal-dark');
      expect(themeBody.theme.primaryColor).toBe('#eab308');
    }, 150_000);

    it('manages Rooms (password stripping, default room guard) and Bans (session revocation & unban)', async () => {
      // Room Manager
      const createRoomRes = await postRoom(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/rooms`, 'POST', ownerCookie, {
          name: 'غرفة اختبار م4',
          password: 'RoomPass#123',
          maxUsers: 40,
          voiceEnabled: false,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(createRoomRes.status).toBe(201);
      const { room } = (await createRoomRes.json()) as {
        room: { id: number; isPasswordProtected: boolean } & Record<string, unknown>;
      };
      expect(room.isPasswordProtected).toBe(true);
      expect(room).not.toHaveProperty('passwordHash');

      const roomsListRes = await getRooms(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/rooms`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      const roomsBody = (await roomsListRes.json()) as {
        rooms: Array<{ id: number; isDefault: boolean } & Record<string, unknown>>;
      };
      const defaultRoom = roomsBody.rooms.find((r) => r.isDefault)!;
      expect(roomsBody.rooms.every((r) => !('passwordHash' in r))).toBe(true);

      const delDefaultRes = await deleteRoom(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/rooms/${defaultRoom.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, roomId: String(defaultRoom.id) })
      );
      expect(delDefaultRes.status).toBe(400);

      await patchRoom(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/rooms/${room.id}`, 'PATCH', ownerCookie, {
          isFrozen: true,
        }),
        slugCtx({ slug: testSlug, roomId: String(room.id) })
      );
      await deleteRoom(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/rooms/${room.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, roomId: String(room.id) })
      );

      // Ban Center
      const banTargetSess = crypto.randomUUID();
      await testScope.createSession({
        id: banTargetSess,
        memberId: regularMemberId,
        nicknameSnapshot: 'هدف_الحظر',
        expiresAt: new Date(Date.now() + 3_600_000),
      });

      const createBanRes = await postBan(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/bans`, 'POST', ownerCookie, {
          targetMemberId: regularMemberId,
          banType: 'account',
          durationHours: 12,
          reason: 'اختبار مركز الحظر',
        }),
        slugCtx({ slug: testSlug })
      );
      expect(createBanRes.status).toBe(201);
      const { ban } = (await createBanRes.json()) as { ban: { id: number } };

      expect(await testScope.getActiveSession(banTargetSess)).toBeNull();
      expect(await testScope.checkActiveBan({ memberId: regularMemberId })).not.toBeNull();

      const listBansRes = await getBans(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/bans?status=active`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(listBansRes.status).toBe(200);

      const unbanRes = await deleteBan(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/bans/${ban.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, banId: String(ban.id) })
      );
      expect(unbanRes.status).toBe(200);
      expect(await testScope.checkActiveBan({ memberId: regularMemberId })).toBeNull();
    }, 150_000);

    it('manages Gifts (including inactive & aliases) and Events (create & end)', async () => {
      // Gifts & Events Manager
      const createGiftRes = await postGift(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/gifts`, 'POST', ownerCookie, {
          name: 'سيف السلطان',
          icon: '⚔️',
          pointsCost: 150,
          isActive: false,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(createGiftRes.status).toBe(201);
      const { gift } = (await createGiftRes.json()) as {
        gift: { id: number; pointsValue: number; isActive: boolean };
      };
      expect(gift.pointsValue).toBe(150);

      const listGiftsRes = await getGifts(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/gifts`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      const giftsBody = (await listGiftsRes.json()) as {
        gifts: Array<{ id: number; isActive: boolean }>;
      };
      expect(giftsBody.gifts.some((g) => g.id === gift.id && !g.isActive)).toBe(true);

      await patchGift(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/gifts/${gift.id}`, 'PATCH', ownerCookie, {
          isActive: true,
        }),
        slugCtx({ slug: testSlug, giftId: String(gift.id) })
      );
      await deleteGift(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/gifts/${gift.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, giftId: String(gift.id) })
      );

      const createEventRes = await postEvent(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events`, 'POST', ownerCookie, {
          kind: 'quiz',
          title: 'مسابقة السلطان السريعة',
          durationMinutes: 10,
          payloadJson: { question: 'ما هي عاصمة العراق؟', answer: 'بغداد', rewardPoints: 50 },
        }),
        slugCtx({ slug: testSlug })
      );
      expect(createEventRes.status).toBe(201);
      const { event } = (await createEventRes.json()) as {
        event: { id: number; status: string };
      };
      expect(event.status).toBe('active');

      const listEventsRes = await getEvents(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(listEventsRes.status).toBe(200);

      const endEventRes = await patchEvent(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events/${event.id}`, 'PATCH', ownerCookie, {
          status: 'ended',
        }),
        slugCtx({ slug: testSlug, eventId: String(event.id) })
      );
      expect(endEventRes.status).toBe(200);
      const endedBody = (await endEventRes.json()) as { event: { status: string } };
      expect(endedBody.event.status).toBe('ended');

      await deleteEvent(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events/${event.id}`, 'DELETE', ownerCookie),
        slugCtx({ slug: testSlug, eventId: String(event.id) })
      );
    }, 150_000);
  });

  // Suite 9: Challenger M4-R3 Security & Validation Regressions
  describe('Suite 9: Challenger M4-R3 Security & Validation Regressions', () => {
    it('P2.1 & P2.2: blocks permission-bit escalation and system rank tampering by delegated moderators', async () => {
      // Create delegated rank_mgr_mod (weight 60, ONLY ADMIN_PANEL + CHANGE_RANK)
      const mgrRankRes = await postRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', ownerCookie, {
          keyName: 'm4_rank_mgr_mod',
          nameAr: 'مدير رتب محدود',
          weight: 60,
          permissions: ['ADMIN_PANEL', 'CHANGE_RANK'],
        }),
        slugCtx({ slug: testSlug })
      );
      expect(mgrRankRes.status).toBe(201);
      const { rank: mgrRank } = (await mgrRankRes.json()) as { rank: { id: number } };

      const modUser = await testScope.createMember({
        username: `m4_mgr_${runSuffix}`.slice(0, 60),
        nickname: 'مشرف_محدود_رتب',
        rankId: mgrRank.id,
      });
      const modSessId = crypto.randomUUID();
      await testScope.createSession({
        id: modSessId,
        memberId: modUser!.id,
        nicknameSnapshot: modUser!.nickname,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      const mgrCookie = `${tenantCookieName(testSlug)}=${await signTenantToken(
        buildTenantPayloadFromRecord({
          tenantId: testTenant.id,
          slug: testSlug,
          sessionId: modSessId,
          memberId: modUser!.id,
          username: modUser!.username,
          nickname: modUser!.nickname,
          roleKey: 'm4_rank_mgr_mod',
          rankWeight: 60,
          permissionsMask: encodePermissions(['ADMIN_PANEL', 'CHANGE_RANK']),
          isStealth: false,
          isGuest: false,
        })
      )}`;

      try {
        // P2.1: Delegated mod attempts to create rank (weight 55 < 60) with ALL_PERMISSION_KEYS -> 403
        const p21Res = await postRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', mgrCookie, {
            keyName: 'esc_perms_rank',
            nameAr: 'رتبة تصعيد صلاحيات',
            weight: 55,
            permissions: ALL_PERMISSION_KEYS,
          }),
          slugCtx({ slug: testSlug })
        );
        expect(p21Res.status).toBe(403);

        // Subset permissions <= actor mask succeeds (201)
        const okSubRes = await postRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', mgrCookie, {
            keyName: 'ok_sub_rank',
            nameAr: 'رتبة فرعية مسموحة',
            weight: 55,
            permissions: ['ADMIN_PANEL'],
          }),
          slugCtx({ slug: testSlug })
        );
        expect(okSubRes.status).toBe(201);
        const { rank: okSubRank } = (await okSubRes.json()) as { rank: { id: number } };

        // P2.1b: Delegated mod attempts to PATCH okSubRank with BAN_USER (unheld bit) -> 403
        const p21PatchRes = await patchRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${okSubRank.id}`, 'PATCH', mgrCookie, {
            permissions: ['ADMIN_PANEL', 'BAN_USER'],
          }),
          slugCtx({ slug: testSlug, rankId: String(okSubRank.id) })
        );
        expect(p21PatchRes.status).toBe(403);
        await deleteRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${okSubRank.id}`, 'DELETE', ownerCookie),
          slugCtx({ slug: testSlug, rankId: String(okSubRank.id) })
        );

        // P2.2: Delegated mod attempts to tamper with system rank 'visitor' -> 403
        const visitorRank = await testScope.getRankByKey('visitor');
        const p22Res = await patchRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${visitorRank!.id}`, 'PATCH', mgrCookie, {
            weight: 59,
            permissions: ['ADMIN_PANEL', 'BAN_USER', 'KICK_GLOBAL'],
          }),
          slugCtx({ slug: testSlug, rankId: String(visitorRank!.id) })
        );
        expect(p22Res.status).toBe(403);

        // Owner cannot grant ADMIN_PANEL or weight >= 50 to 'visitor' -> 403
        const ownerEscVisitor = await patchRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${visitorRank!.id}`, 'PATCH', ownerCookie, {
            weight: 55,
            permissions: ['ADMIN_PANEL'],
          }),
          slugCtx({ slug: testSlug, rankId: String(visitorRank!.id) })
        );
        expect(ownerEscVisitor.status).toBe(403);

        // P2.3: Delegated mod (weight 60) attempts to demote SuperMod (weight 80) via POST /moderators -> 403
        const superRank = await testScope.getRankByKey('super');
        const memberRank = await testScope.getRankByKey('member');
        const superMod = await testScope.createMember({
          username: `m4_super_${runSuffix}`.slice(0, 60),
          nickname: 'سوبر_اختباري',
          rankId: superRank!.id,
        });
        const p23Res = await postModerator(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/moderators`, 'POST', mgrCookie, {
            memberId: superMod!.id,
            rankId: memberRank!.id,
          }),
          slugCtx({ slug: testSlug })
        );
        expect(p23Res.status).toBe(403);
        const superAfter = await testScope.getMemberById(superMod!.id);
        expect(superAfter?.rankId).toBe(superRank!.id);

        await db
          .delete(tenantMembers)
          .where(and(eq(tenantMembers.tenantId, testTenant.id), eq(tenantMembers.id, superMod!.id)));
      } finally {
        await db
          .delete(tenantSessions)
          .where(and(eq(tenantSessions.tenantId, testTenant.id), eq(tenantSessions.memberId, modUser!.id)));
        await db
          .delete(tenantMembers)
          .where(and(eq(tenantMembers.tenantId, testTenant.id), eq(tenantMembers.id, modUser!.id)));
        await deleteRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${mgrRank.id}`, 'DELETE', ownerCookie),
          slugCtx({ slug: testSlug, rankId: String(mgrRank.id) })
        );
      }
    }, 150_000);

    it('P2.4 & P2.5: enforces rank hierarchy & permission guards on PATCH /members/[memberId] and PATCH /vip-names/[memberId]', async () => {
      // Create low-rank delegated moderator holding ONLY ADMIN_PANEL (weight 50)
      const limitedRankRes = await postRank(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', ownerCookie, {
          keyName: 'm4_limited_admin',
          nameAr: 'مشرف لوحة فقط',
          weight: 50,
          permissions: ['ADMIN_PANEL'],
        }),
        slugCtx({ slug: testSlug })
      );
      expect(limitedRankRes.status).toBe(201);
      const { rank: limitedRank } = (await limitedRankRes.json()) as { rank: { id: number } };

      const limitedMod = await testScope.createMember({
        username: `m4_lim_${runSuffix}`.slice(0, 60),
        nickname: 'مشرف_محدود_لوحة',
        rankId: limitedRank.id,
      });
      const limSessId = crypto.randomUUID();
      await testScope.createSession({
        id: limSessId,
        memberId: limitedMod!.id,
        nicknameSnapshot: limitedMod!.nickname,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      const limitedCookie = `${tenantCookieName(testSlug)}=${await signTenantToken(
        buildTenantPayloadFromRecord({
          tenantId: testTenant.id,
          slug: testSlug,
          sessionId: limSessId,
          memberId: limitedMod!.id,
          username: limitedMod!.username,
          nickname: limitedMod!.nickname,
          roleKey: 'm4_limited_admin',
          rankWeight: 50,
          permissionsMask: encodePermissions(['ADMIN_PANEL']),
          isStealth: false,
          isGuest: false,
        })
      )}`;

      // Also keep a live owner session to verify revokeSessions is NOT executed
      const ownerProbeSessId = crypto.randomUUID();
      await testScope.createSession({
        id: ownerProbeSessId,
        memberId: ownerMemberId,
        platformUserId: testOwnerUserId,
        nicknameSnapshot: 'فهد_المالك',
        expiresAt: new Date(Date.now() + 3_600_000),
      });

      try {
        // P2.4: Limited mod attempts to rename, watch, disable PM, and revoke sessions of Owner -> 403
        const p24Owner = await patchMember(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${ownerMemberId}`, 'PATCH', limitedCookie, {
            nickname: 'HackedOwnerNick',
            isWatched: true,
            pmDisabled: true,
            revokeSessions: true,
          }),
          slugCtx({ slug: testSlug, memberId: String(ownerMemberId) })
        );
        expect(p24Owner.status).toBe(403);
        expect(await testScope.getActiveSession(ownerProbeSessId)).not.toBeNull();
        const ownerAfter = await testScope.getMemberById(ownerMemberId);
        expect(ownerAfter?.nickname).toBe('فهد_المالك');

        // P2.4b: Limited mod without CHANGE_NICK / WATCH_USER / KICK_GLOBAL targeting regular member -> 403
        const p24NoNick = await patchMember(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${regularMemberId}`, 'PATCH', limitedCookie, {
            nickname: 'UnauthorizedRename',
          }),
          slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
        );
        expect(p24NoNick.status).toBe(403);

        const p24NoWatch = await patchMember(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${regularMemberId}`, 'PATCH', limitedCookie, {
            isWatched: true,
          }),
          slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
        );
        expect(p24NoWatch.status).toBe(403);

        const p24NoRevoke = await patchMember(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${regularMemberId}`, 'PATCH', limitedCookie, {
            revokeSessions: true,
          }),
          slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
        );
        expect(p24NoRevoke.status).toBe(403);

        // P2.5: Limited mod attempts to modify Owner VIP name -> 403
        const p25Owner = await patchVipName(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/vip-names/${ownerMemberId}`, 'PATCH', limitedCookie, {
            decoratedNick: 'HackedOwnerVIP',
            isFeaturedVip: false,
          }),
          slugCtx({ slug: testSlug, memberId: String(ownerMemberId) })
        );
        expect(p25Owner.status).toBe(403);

        // Even WITH CHANGE_NICK + WATCH_USER + KICK_GLOBAL (weight 60), targeting Owner (100) or Super (80) -> 403; targeting regular (10) -> 200
        const nickModRankRes = await postRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks`, 'POST', ownerCookie, {
            keyName: 'm4_nick_mod',
            nameAr: 'مشرف نكات',
            weight: 60,
            permissions: ['ADMIN_PANEL', 'CHANGE_NICK', 'WATCH_USER', 'KICK_GLOBAL'],
          }),
          slugCtx({ slug: testSlug })
        );
        expect(nickModRankRes.status).toBe(201);
        const { rank: nickModRank } = (await nickModRankRes.json()) as { rank: { id: number } };
        const nickMod = await testScope.createMember({
          username: `m4_nmod_${runSuffix}`.slice(0, 60),
          nickname: 'مشرف_نكات',
          rankId: nickModRank.id,
        });
        const nickSessId = crypto.randomUUID();
        await testScope.createSession({
          id: nickSessId,
          memberId: nickMod!.id,
          nicknameSnapshot: nickMod!.nickname,
          expiresAt: new Date(Date.now() + 3_600_000),
        });
        const nickModCookie = `${tenantCookieName(testSlug)}=${await signTenantToken(
          buildTenantPayloadFromRecord({
            tenantId: testTenant.id,
            slug: testSlug,
            sessionId: nickSessId,
            memberId: nickMod!.id,
            username: nickMod!.username,
            nickname: nickMod!.nickname,
            roleKey: 'm4_nick_mod',
            rankWeight: 60,
            permissionsMask: encodePermissions(['ADMIN_PANEL', 'CHANGE_NICK', 'WATCH_USER', 'KICK_GLOBAL']),
            isStealth: false,
            isGuest: false,
          })
        )}`;
        try {
          const p24OwnerFullPerms = await patchMember(
            jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/members/${ownerMemberId}`, 'PATCH', nickModCookie, {
              nickname: 'HackedOwnerNick2',
              isWatched: true,
              revokeSessions: true,
            }),
            slugCtx({ slug: testSlug, memberId: String(ownerMemberId) })
          );
          expect(p24OwnerFullPerms.status).toBe(403);

          const p25OwnerWithNick = await patchVipName(
            jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/vip-names/${ownerMemberId}`, 'PATCH', nickModCookie, {
              decoratedNick: 'HackedOwnerVIP2',
            }),
            slugCtx({ slug: testSlug, memberId: String(ownerMemberId) })
          );
          expect(p25OwnerWithNick.status).toBe(403);

          const p25LowerOk = await patchVipName(
            jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/vip-names/${regularMemberId}`, 'PATCH', nickModCookie, {
              decoratedNick: '✨ نك_عضو_محدث ✨',
            }),
            slugCtx({ slug: testSlug, memberId: String(regularMemberId) })
          );
          expect(p25LowerOk.status).toBe(200);
        } finally {
          await db
            .delete(tenantSessions)
            .where(and(eq(tenantSessions.tenantId, testTenant.id), eq(tenantSessions.memberId, nickMod!.id)));
          await db
            .delete(tenantMembers)
            .where(and(eq(tenantMembers.tenantId, testTenant.id), eq(tenantMembers.id, nickMod!.id)));
          await deleteRank(
            jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${nickModRank.id}`, 'DELETE', ownerCookie),
            slugCtx({ slug: testSlug, rankId: String(nickModRank.id) })
          );
        }
      } finally {
        await testScope.revokeSession(ownerProbeSessId);
        await db
          .delete(tenantSessions)
          .where(and(eq(tenantSessions.tenantId, testTenant.id), eq(tenantSessions.memberId, limitedMod!.id)));
        await db
          .delete(tenantMembers)
          .where(and(eq(tenantMembers.tenantId, testTenant.id), eq(tenantMembers.id, limitedMod!.id)));
        await deleteRank(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/ranks/${limitedRank.id}`, 'DELETE', ownerCookie),
          slugCtx({ slug: testSlug, rankId: String(limitedRank.id) })
        );
      }
    }, 150_000);

    it('P3.1a, P3.1b & P3.5a: validates winnerMemberId (404 cross-tenant / 400 NaN), rejects //evil.com, escapes CSV formulas, and aligns theme presets', async () => {
      // P3.1: Event winnerMemberId validation
      const evRes = await postEvent(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events`, 'POST', ownerCookie, {
          kind: 'quiz',
          title: 'اختبار تحقق الفائز',
          durationMinutes: 5,
        }),
        slugCtx({ slug: testSlug })
      );
      expect(evRes.status).toBe(201);
      const { event } = (await evRes.json()) as { event: { id: number } };

      try {
        // P3.1b: NaN / non-integer / <= 0 -> 400
        for (const badId of ['not-a-number', 0, -1, true]) {
          const badRes = await patchEvent(
            jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events/${event.id}`, 'PATCH', ownerCookie, {
              winnerMemberId: badId,
            }),
            slugCtx({ slug: testSlug, eventId: String(event.id) })
          );
          expect(badRes.status).toBe(400);
        }

        // P3.1a: Cross-tenant memberId from baghdad-nights -> 404
        const baghdadScope = createTenantScope(seededBaghdad.id);
        const baghdadMembers = await baghdadScope.listMembers({ limit: 1 });
        const crossMemberId = baghdadMembers[0]?.id ?? 999_999_999;
        const crossRes = await patchEvent(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events/${event.id}`, 'PATCH', ownerCookie, {
            winnerMemberId: crossMemberId,
          }),
          slugCtx({ slug: testSlug, eventId: String(event.id) })
        );
        expect(crossRes.status).toBe(404);

        // Valid same-tenant winnerMemberId -> 200
        const validWinnerRes = await patchEvent(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events/${event.id}`, 'PATCH', ownerCookie, {
            winnerMemberId: regularMemberId,
          }),
          slugCtx({ slug: testSlug, eventId: String(event.id) })
        );
        expect(validWinnerRes.status).toBe(200);
      } finally {
        await deleteEvent(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/events/${event.id}`, 'DELETE', ownerCookie),
          slugCtx({ slug: testSlug, eventId: String(event.id) })
        );
      }

      // P3.5a: Reject protocol-relative URLs in banners
      for (const badUrl of ['//evil.com/phish', '/\\evil.com/phish']) {
        const badBanner = await postBanner(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/banners`, 'POST', ownerCookie, {
            title: 'بنر إعادة توجيه',
            placement: 'login_top',
            linkUrl: badUrl,
          }),
          slugCtx({ slug: testSlug })
        );
        expect(badBanner.status).toBe(400);
      }

      // CSV formula injection escaping
      await testScope.writeAuditLog({
        actorLabel: '=CMD|calc!A0',
        action: 'm4.csv.probe',
        targetType: 'member',
        targetLabel: '+SUM(1+1)',
        reason: '@evil',
      });
      const csvRes = await getAuditLogs(
        jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/audit-logs?format=csv&action=m4.csv.probe`, 'GET', ownerCookie),
        slugCtx({ slug: testSlug })
      );
      expect(csvRes.status).toBe(200);
      const csvText = await csvRes.text();
      expect(csvText).toContain('"\'=CMD|calc!A0"');
      expect(csvText).toContain('"\'+SUM(1+1)"');
      expect(csvText).toContain('"\'@evil"');

      // Theme preset alignment with M3 layout.tsx (light-classic, emerald-night, legacy pearl-light -> light-classic)
      for (const [inputPreset, expectedPreset] of [
        ['light-classic', 'light-classic'],
        ['emerald-night', 'emerald-night'],
        ['pearl-light', 'light-classic'],
      ] as const) {
        const tRes = await putTheme(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/theme`, 'PUT', ownerCookie, {
            themePreset: inputPreset,
          }),
          slugCtx({ slug: testSlug })
        );
        expect(tRes.status).toBe(200);
        const gRes = await getTheme(
          jsonReq(`https://alsultan.local/api/t/${testSlug}/admin/theme`, 'GET', ownerCookie),
          slugCtx({ slug: testSlug })
        );
        const gBody = (await gRes.json()) as { theme: { themePreset: string } };
        expect(gBody.theme.themePreset).toBe(expectedPreset);
      }
    }, 150_000);
  });
});
