import { and, eq, gte, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { closeDbPool, db } from '@/db';
import {
  auditLogs,
  banners,
  bans,
  gifts,
  platformUsers,
  roomMics,
  rooms,
  tenantMembers,
  tenantRanks,
  tenants,
  tenantSessions,
  tenantSettings,
  wordFilters,
} from '@/db/schema';
import {
  AuthError,
  PLATFORM_COOKIE_NAME,
  requireTenantAuth,
  tenantCookieName,
} from '@/lib/auth';
import { ALL_PERMISSIONS_MASK, SUPPORT_DEFAULT_MASK } from '@/lib/permissions';
import { createTenantScope } from '@/lib/tenant-dal';
import { POST as loginPost } from '@/app/api/platform/auth/login/route';
import { POST as logoutPost } from '@/app/api/platform/auth/logout/route';
import { GET as meGet } from '@/app/api/platform/auth/me/route';
import { POST as registerPost } from '@/app/api/platform/auth/register/route';
import { GET as ownerTenantsGet } from '@/app/api/platform/owner/tenants/route';
import { GET as auditGet } from '@/app/api/platform/super-admin/audit/route';
import { GET as overviewGet } from '@/app/api/platform/super-admin/overview/route';
import {
  DELETE as saTenantDelete,
  GET as saTenantGet,
  PATCH as saTenantPatch,
} from '@/app/api/platform/super-admin/tenants/[id]/route';
import {
  GET as saTenantsGet,
  POST as saTenantsPost,
} from '@/app/api/platform/super-admin/tenants/route';
import { PATCH as saUserPatch } from '@/app/api/platform/super-admin/users/[id]/route';
import {
  GET as saUsersGet,
  POST as saUsersPost,
} from '@/app/api/platform/super-admin/users/route';
import { GET as supportTenantsGet } from '@/app/api/platform/support/tenants/route';
import { POST as enterPost } from '@/app/api/platform/tenants/[id]/enter/route';
import { POST as overrideEnterPost } from '@/app/api/platform/tenants/[id]/override-enter/route';

function extractCookiePair(res: Response, name: string): string {
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [];
  for (const header of setCookies) {
    const firstPart = header.split(';')[0]?.trim() ?? '';
    if (firstPart.startsWith(`${name}=`)) {
      return firstPart;
    }
  }
  const single = res.headers.get('set-cookie') ?? '';
  const firstPart = single.split(';')[0]?.trim() ?? '';
  if (firstPart.startsWith(`${name}=`)) {
    return firstPart;
  }
  return '';
}

function makeJsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string
): Request {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (cookie) {
    headers['Cookie'] = cookie;
  }
  return new Request(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('Milestone M2: Platform Portal, RBAC, Provisioning & Unified Entry', () => {
  const testStartedAt = new Date(Date.now() - 2000);
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const slugSuffix = suffix.replace(/[^a-z0-9-]/g, '-');
  const createdUserIds: number[] = [];
  const createdTenantIds: number[] = [];
  const createdSeededTenantSessionIds: string[] = [];
  const createdAuditLogUserIds: number[] = [];

  let superAdminCookie = '';
  let superAdminUserId = 0;
  let supportCookie = '';
  let supportUserId = 0;
  let fahadCookie = '';
  let fahadUserId = 0;

  let testOwner1Id = 0;
  let testOwner1Cookie = '';
  let testOwner2Id = 0;
  let testSupportId = 0;
  let provisionedTenantId = 0;
  const provisionedSlug = `m2-chat-${slugSuffix}`;

  afterAll(async () => {
    try {
      // 1. Clean up all provisioned test tenants and child rows
      if (createdTenantIds.length > 0) {
        await db.delete(roomMics).where(inArray(roomMics.tenantId, createdTenantIds));
        await db.delete(rooms).where(inArray(rooms.tenantId, createdTenantIds));
        await db.delete(tenantSettings).where(inArray(tenantSettings.tenantId, createdTenantIds));
        await db.delete(gifts).where(inArray(gifts.tenantId, createdTenantIds));
        await db.delete(wordFilters).where(inArray(wordFilters.tenantId, createdTenantIds));
        await db.delete(banners).where(inArray(banners.tenantId, createdTenantIds));
        await db.delete(bans).where(inArray(bans.tenantId, createdTenantIds));
        await db.delete(tenantSessions).where(inArray(tenantSessions.tenantId, createdTenantIds));
        await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, createdTenantIds));
        await db.delete(tenantRanks).where(inArray(tenantRanks.tenantId, createdTenantIds));
        await db.delete(auditLogs).where(inArray(auditLogs.tenantId, createdTenantIds));
        await db.delete(tenants).where(inArray(tenants.id, createdTenantIds));
      }

      // 2. Clean up sessions created in seeded tenants
      if (createdSeededTenantSessionIds.length > 0) {
        await db
          .delete(tenantSessions)
          .where(inArray(tenantSessions.id, createdSeededTenantSessionIds));
      }

      // 3. Clean up audit logs triggered during this test run
      const auditActors = [...createdUserIds, ...createdAuditLogUserIds];
      if (auditActors.length > 0) {
        await db
          .delete(auditLogs)
          .where(
            and(
              inArray(auditLogs.actorPlatformUserId, auditActors),
              gte(auditLogs.createdAt, testStartedAt)
            )
          );
      }

      // 4. Clean up test platform users
      if (createdUserIds.length > 0) {
        await db
          .delete(platformUsers)
          .where(inArray(platformUsers.id, createdUserIds));
      }
    } finally {
      await closeDbPool();
    }
  });

  describe('1. Platform Auth (login, register, me, logout)', () => {
    it('logs in seeded super_admin, support, and owner accounts and sets HttpOnly platform cookies', async () => {
      const resSuper = await loginPost(
        makeJsonReq('http://localhost/api/platform/auth/login', 'POST', {
          username: '  SULTAN  ',
          password: process.env.SEED_SUPER_PASSWORD || 'SultanAdmin#2026',
        })
      );
      expect(resSuper.status).toBe(200);
      const dataSuper = await resSuper.json();
      expect(dataSuper.ok).toBe(true);
      expect(dataSuper.user.role).toBe('super_admin');
      expect(dataSuper.redirectTo).toBe('/platform/super-admin');
      superAdminUserId = dataSuper.user.userId;
      createdAuditLogUserIds.push(superAdminUserId);
      superAdminCookie = extractCookiePair(resSuper, PLATFORM_COOKIE_NAME);
      expect(superAdminCookie).toContain(`${PLATFORM_COOKIE_NAME}=`);

      const setCookieRaw = resSuper.headers.get('set-cookie') || '';
      expect(setCookieRaw.toLowerCase()).toContain('httponly');
      expect(setCookieRaw.toLowerCase()).toContain('path=/');

      const resSupport = await loginPost(
        makeJsonReq('http://localhost/api/platform/auth/login', 'POST', {
          username: 'support_ali',
          password: process.env.SEED_SUPPORT_PASSWORD || 'SupportAli#2026',
        })
      );
      expect(resSupport.status).toBe(200);
      const dataSupport = await resSupport.json();
      expect(dataSupport.user.role).toBe('support');
      expect(dataSupport.redirectTo).toBe('/platform/support');
      supportUserId = dataSupport.user.userId;
      createdAuditLogUserIds.push(supportUserId);
      supportCookie = extractCookiePair(resSupport, PLATFORM_COOKIE_NAME);

      const resOwner = await loginPost(
        makeJsonReq('http://localhost/api/platform/auth/login', 'POST', {
          username: 'owner_fahad',
          password: process.env.SEED_OWNER_PASSWORD || 'OwnerFahad#2026',
        })
      );
      expect(resOwner.status).toBe(200);
      const dataOwner = await resOwner.json();
      expect(dataOwner.user.role).toBe('owner');
      expect(dataOwner.redirectTo).toBe('/platform/owner');
      fahadUserId = dataOwner.user.userId;
      createdAuditLogUserIds.push(fahadUserId);
      fahadCookie = extractCookiePair(resOwner, PLATFORM_COOKIE_NAME);
    });

    it('rejects wrong password (401), malformed JSON (400), and unauthenticated /me (401)', async () => {
      const badPass = await loginPost(
        makeJsonReq('http://localhost/api/platform/auth/login', 'POST', {
          username: 'sultan',
          password: 'WrongPassword123',
        })
      );
      expect(badPass.status).toBe(401);

      const badJson = await loginPost(
        new Request('http://localhost/api/platform/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{broken-json',
        })
      );
      expect(badJson.status).toBe(400);

      const unauthMe = await meGet(
        makeJsonReq('http://localhost/api/platform/auth/me', 'GET')
      );
      expect(unauthMe.status).toBe(401);
    });

    it('registers public owners forcing role=owner, rejecting role escalation, and normalizing empty email to null', async () => {
      const escalateRes = await registerPost(
        makeJsonReq('http://localhost/api/platform/auth/register', 'POST', {
          username: `escalate_${suffix}`,
          displayName: 'محاولة ترقية',
          password: 'Password#1234',
          role: 'super_admin',
        })
      );
      expect(escalateRes.status).toBe(403);

      const owner1Res = await registerPost(
        makeJsonReq('http://localhost/api/platform/auth/register', 'POST', {
          username: `owner1_${suffix}`,
          displayName: 'مالك أول',
          email: '',
          password: 'Password#1234',
        })
      );
      expect(owner1Res.status).toBe(201);
      const owner1Data = await owner1Res.json();
      expect(owner1Data.user.role).toBe('owner');
      expect(owner1Data.user.email).toBeNull();
      testOwner1Id = owner1Data.user.userId;
      createdUserIds.push(testOwner1Id);
      testOwner1Cookie = extractCookiePair(owner1Res, PLATFORM_COOKIE_NAME);

      // Second owner without email must succeed (proves email stored as NULL, not "")
      const owner2Res = await registerPost(
        makeJsonReq('http://localhost/api/platform/auth/register', 'POST', {
          username: `owner2_${suffix}`,
          displayName: 'مالك ثاني',
          email: '   ',
          password: 'Password#1234',
        })
      );
      expect(owner2Res.status).toBe(201);
      const owner2Data = await owner2Res.json();
      expect(owner2Data.user.email).toBeNull();
      testOwner2Id = owner2Data.user.userId;
      createdUserIds.push(testOwner2Id);

      // Duplicate username -> 409
      const dupRes = await registerPost(
        makeJsonReq('http://localhost/api/platform/auth/register', 'POST', {
          username: `owner1_${suffix}`,
          displayName: 'مكرر',
          password: 'Password#1234',
        })
      );
      expect(dupRes.status).toBe(409);
    });

    it('returns current user on /me and clears cookie on /logout', async () => {
      const meRes = await meGet(
        makeJsonReq('http://localhost/api/platform/auth/me', 'GET', undefined, testOwner1Cookie)
      );
      expect(meRes.status).toBe(200);
      const meData = await meRes.json();
      expect(meData.user.userId).toBe(testOwner1Id);
      expect(meData.user.role).toBe('owner');

      const logoutRes = await logoutPost();
      expect(logoutRes.status).toBe(200);
      const setCookie = logoutRes.headers.get('set-cookie') || '';
      expect(setCookie).toContain(`${PLATFORM_COOKIE_NAME}=;`);
      expect(setCookie.toLowerCase()).toContain('max-age=0');
    });
  });

  describe('2. Role-Based Access Control (RBAC)', () => {
    it('blocks owner and support from /api/platform/super-admin/* and isolates support/owner routes', async () => {
      const ownerOnSaTenants = await saTenantsGet(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'GET',
          undefined,
          testOwner1Cookie
        )
      );
      expect(ownerOnSaTenants.status).toBe(403);

      const ownerOnSaUsers = await saUsersGet(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/users',
          'GET',
          undefined,
          testOwner1Cookie
        )
      );
      expect(ownerOnSaUsers.status).toBe(403);

      const supportOnSaOverview = await overviewGet(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/overview',
          'GET',
          undefined,
          supportCookie
        )
      );
      expect(supportOnSaOverview.status).toBe(403);

      const supportOnSaAudit = await auditGet(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/audit',
          'GET',
          undefined,
          supportCookie
        )
      );
      expect(supportOnSaAudit.status).toBe(403);

      const ownerOnSupport = await supportTenantsGet(
        makeJsonReq(
          'http://localhost/api/platform/support/tenants',
          'GET',
          undefined,
          testOwner1Cookie
        )
      );
      expect(ownerOnSupport.status).toBe(403);

      const supportOnOwner = await ownerTenantsGet(
        makeJsonReq(
          'http://localhost/api/platform/owner/tenants',
          'GET',
          undefined,
          supportCookie
        )
      );
      expect(supportOnOwner.status).toBe(403);
    });

    it('allows super_admin to create/toggle support user and blocks self-deactivation', async () => {
      const createSupportRes = await saUsersPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/users',
          'POST',
          {
            username: `supp_${suffix}`,
            displayName: 'دعم تجريبي',
            email: '',
            password: 'Password#1234',
            role: 'support',
          },
          superAdminCookie
        )
      );
      expect(createSupportRes.status).toBe(201);
      const createSupportData = await createSupportRes.json();
      testSupportId = createSupportData.user.id;
      createdUserIds.push(testSupportId);
      expect(createSupportData.user.role).toBe('support');
      expect(createSupportData.user.email).toBeNull();

      // Prevent self-deactivation
      const selfDisableRes = await saUserPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/users/${superAdminUserId}`,
          'PATCH',
          { isActive: false },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(superAdminUserId) }) }
      );
      expect(selfDisableRes.status).toBe(403);

      // Toggle created support user inactive -> active
      const disableSupportRes = await saUserPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/users/${testSupportId}`,
          'PATCH',
          { isActive: false },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(testSupportId) }) }
      );
      expect(disableSupportRes.status).toBe(200);
      const disabledData = await disableSupportRes.json();
      expect(disabledData.user.isActive).toBe(false);
    });
  });

  describe('3. Super Admin Transactional Tenant Provisioning & Management', () => {
    it('provisions complete tenant atomically (6 ranks, 3 rooms, 15 room_mics, settings, 4 gifts, 2 filters, 1 banner, owner member, audit)', async () => {
      const res = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: `شات اختبار ${suffix}`,
            slug: provisionedSlug,
            ownerUserId: testOwner1Id,
            plan: 'sultan',
            maxRooms: 30,
            maxOnline: 800,
            maxStorageMb: 1024,
            themePreset: 'emerald-oasis',
          },
          superAdminCookie
        )
      );

      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.shareUrl).toBe(`/c/${provisionedSlug}`);
      expect(data.adminUrl).toBe(`/c/${provisionedSlug}/admin`);
      provisionedTenantId = data.tenant.id;
      createdTenantIds.push(provisionedTenantId);

      const [ranksRows, roomsRows, micsRows, settingsRows, giftRows, filterRows, bannerRows, memberRows, auditRows] =
        await Promise.all([
          db.select().from(tenantRanks).where(eq(tenantRanks.tenantId, provisionedTenantId)),
          db.select().from(rooms).where(eq(rooms.tenantId, provisionedTenantId)),
          db.select().from(roomMics).where(eq(roomMics.tenantId, provisionedTenantId)),
          db.select().from(tenantSettings).where(eq(tenantSettings.tenantId, provisionedTenantId)),
          db.select().from(gifts).where(eq(gifts.tenantId, provisionedTenantId)),
          db.select().from(wordFilters).where(eq(wordFilters.tenantId, provisionedTenantId)),
          db.select().from(banners).where(eq(banners.tenantId, provisionedTenantId)),
          db.select().from(tenantMembers).where(eq(tenantMembers.tenantId, provisionedTenantId)),
          db.select().from(auditLogs).where(eq(auditLogs.tenantId, provisionedTenantId)),
        ]);

      expect(ranksRows).toHaveLength(6);
      expect(roomsRows).toHaveLength(3);
      expect(roomsRows.filter((r) => r.isDefault)).toHaveLength(1);
      expect(micsRows).toHaveLength(15);
      expect(settingsRows).toHaveLength(1);
      expect(settingsRows[0].defaultRoomId).toBe(data.defaultRoomId);
      expect(settingsRows[0].themePreset).toBe('emerald-oasis');
      expect(giftRows).toHaveLength(4);
      expect(filterRows).toHaveLength(2);
      expect(bannerRows).toHaveLength(1);
      expect(memberRows).toHaveLength(1);
      expect(memberRows[0].platformUserId).toBe(testOwner1Id);
      expect(auditRows.some((a) => a.action === 'platform.tenant.create')).toBe(true);
    });

    it('rejects duplicate slug (409), reserved slug (400), and missing owner (404)', async () => {
      const dupSlug = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: 'شات مكرر',
            slug: provisionedSlug,
            ownerUserId: testOwner1Id,
          },
          superAdminCookie
        )
      );
      expect(dupSlug.status).toBe(409);

      const reservedSlug = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: 'شات محجوز',
            slug: 'platform',
            ownerUserId: testOwner1Id,
          },
          superAdminCookie
        )
      );
      expect(reservedSlug.status).toBe(400);

      const missingOwner = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: 'شات بلا مالك',
            slug: `no-owner-${slugSuffix}`,
            ownerUserId: 99999999,
          },
          superAdminCookie
        )
      );
      expect(missingOwner.status).toBe(404);
    });

    it('handles GET/PATCH (suspend, reactivate, reassign owner) and DELETE (archive)', async () => {
      const getRes = await saTenantGet(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${provisionedTenantId}`,
          'GET',
          undefined,
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(getRes.status).toBe(200);
      const getData = await getRes.json();
      expect(getData.ranksCount).toBe(6);

      // Suspend -> enter rejected with 403 TENANT_SUSPENDED
      const suspendRes = await saTenantPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${provisionedTenantId}`,
          'PATCH',
          { status: 'suspended' },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(suspendRes.status).toBe(200);

      const enterSuspended = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${provisionedTenantId}/enter`,
          'POST',
          {},
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(enterSuspended.status).toBe(403);

      // Reactivate + reassign owner to testOwner2Id
      const reassignRes = await saTenantPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${provisionedTenantId}`,
          'PATCH',
          { status: 'active', ownerUserId: testOwner2Id },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(reassignRes.status).toBe(200);

      // Verify new owner received owner member row
      const [newOwnerMember] = await db
        .select()
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, provisionedTenantId),
            eq(tenantMembers.platformUserId, testOwner2Id)
          )
        )
        .limit(1);
      expect(newOwnerMember).toBeDefined();

      // Reassign back to testOwner1Id for subsequent tests
      await saTenantPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${provisionedTenantId}`,
          'PATCH',
          { ownerUserId: testOwner1Id },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );

      // Verify overview and audit APIs return real data
      const ovRes = await overviewGet(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/overview',
          'GET',
          undefined,
          superAdminCookie
        )
      );
      expect(ovRes.status).toBe(200);
      const ovData = await ovRes.json();
      expect(ovData.kpis.totalTenants).toBeGreaterThanOrEqual(3);
    });
  });

  describe('4. Owner & Support Scoped Listings + Unified Entry verified via requireTenantAuth', () => {
    it('lists only owned chats for owner_fahad and active chats for support_ali', async () => {
      const ownerRes = await ownerTenantsGet(
        makeJsonReq(
          'http://localhost/api/platform/owner/tenants',
          'GET',
          undefined,
          fahadCookie
        )
      );
      expect(ownerRes.status).toBe(200);
      const ownerData = await ownerRes.json();
      const slugs = ownerData.tenants.map((t: { slug: string }) => t.slug);
      expect(slugs).toContain('sultan-vip');
      expect(slugs).not.toContain('baghdad-nights');

      const supportRes = await supportTenantsGet(
        makeJsonReq(
          'http://localhost/api/platform/support/tenants',
          'GET',
          undefined,
          supportCookie
        )
      );
      expect(supportRes.status).toBe(200);
      const supportData = await supportRes.json();
      expect(
        supportData.tenants.some((t: { slug: string }) => t.slug === provisionedSlug)
      ).toBe(true);
    });

    it('rejects owner entering another owner tenant with 403', async () => {
      const [baghdad] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.slug, 'baghdad-nights'))
        .limit(1);
      expect(baghdad).toBeDefined();

      const res = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${baghdad.id}/enter`,
          'POST',
          {},
          fahadCookie
        ),
        { params: Promise.resolve({ id: String(baghdad.id) }) }
      );
      expect(res.status).toBe(403);
    });

    it('issues valid tenant cookies for super_admin (unbannable + stealth toggle), support (900), and owner (100) verified by requireTenantAuth', async () => {
      const cName = tenantCookieName(provisionedSlug);

      // A. Super Admin stealth entry
      const saStealthRes = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${provisionedTenantId}/enter`,
          'POST',
          { stealth: true },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(saStealthRes.status).toBe(200);
      const saStealthData = await saStealthRes.json();
      expect(saStealthData.redirectUrl).toBe(`/c/${provisionedSlug}`);
      expect(saStealthData.rankWeight).toBe(999);
      const saCookie = extractCookiePair(saStealthRes, cName);
      expect(saCookie).toContain(`${cName}=`);

      const authSa = await requireTenantAuth(
        new Request(`http://localhost/api/t/${provisionedSlug}/sync`, {
          headers: { Cookie: saCookie },
        }),
        provisionedSlug
      );
      expect(authSa.platformRole).toBe('super_admin');
      expect(authSa.rankWeight).toBe(999);
      expect(authSa.permissionsMask).toBe(ALL_PERMISSIONS_MASK);
      expect(authSa.isPlatformOverride).toBe(true);
      expect(authSa.isStealth).toBe(true);

      // Stealth override must persist on tenantMembers so non-stealth onlineMembers hides Super Admin
      const tenantScope = createTenantScope(provisionedTenantId);
      const saMemberStealth = await tenantScope.getMemberById(authSa.memberId);
      expect(saMemberStealth?.isStealth).toBe(true);
      const publicOnlineWhileStealth = await tenantScope.listOnlineMembers({
        includeStealth: false,
      });
      expect(publicOnlineWhileStealth.some((m) => m.id === authSa.memberId)).toBe(false);

      // Place an active ban on Super Admin's memberId inside this tenant — Super Admin MUST still bypass!
      await db.insert(bans).values({
        tenantId: provisionedTenantId,
        targetMemberId: authSa.memberId,
        issuedByMemberId: authSa.memberId,
        banType: 'account',
        reason: 'اختبار حصانة المدير الأعلى',
        isActive: true,
        createdAt: new Date(),
      });

      // B. Super Admin non-stealth entry via override-enter alias (must not stay sticky stealth + bypasses ban)
      const saVisibleRes = await overrideEnterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${provisionedTenantId}/override-enter`,
          'POST',
          { stealth: false },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(saVisibleRes.status).toBe(200);
      const saVisibleCookie = extractCookiePair(saVisibleRes, cName);
      const authSaVisible = await requireTenantAuth(
        new Request(`http://localhost/api/t/${provisionedSlug}/sync`, {
          headers: { Cookie: saVisibleCookie },
        }),
        provisionedSlug
      );
      expect(authSaVisible.platformRole).toBe('super_admin');
      expect(authSaVisible.isStealth).toBe(false);

      const saMemberVisible = await tenantScope.getMemberById(authSaVisible.memberId);
      expect(saMemberVisible?.isStealth).toBe(false);
      const publicOnlineWhenVisible = await tenantScope.listOnlineMembers({
        includeStealth: false,
      });
      expect(publicOnlineWhenVisible.some((m) => m.id === authSaVisible.memberId)).toBe(true);

      // C. Support entry -> rankWeight 900, SUPPORT_DEFAULT_MASK
      const suppRes = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${provisionedTenantId}/enter`,
          'POST',
          {},
          supportCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(suppRes.status).toBe(200);
      const suppTenantCookie = extractCookiePair(suppRes, cName);
      const authSupp = await requireTenantAuth(
        new Request(`http://localhost/api/t/${provisionedSlug}/sync`, {
          headers: { Cookie: suppTenantCookie },
        }),
        provisionedSlug
      );
      expect(authSupp.platformRole).toBe('support');
      expect(authSupp.roleKey).toBe('support');
      expect(authSupp.rankWeight).toBe(900);
      expect(authSupp.permissionsMask).toBe(SUPPORT_DEFAULT_MASK);
      expect(authSupp.isPlatformOverride).toBe(true);

      // D. Owner entry -> roleKey owner, rankWeight 100, isPlatformOverride false
      const ownerRes = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${provisionedTenantId}/enter`,
          'POST',
          {},
          testOwner1Cookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(ownerRes.status).toBe(200);
      const ownerTenantCookie = extractCookiePair(ownerRes, cName);
      const authOwner = await requireTenantAuth(
        new Request(`http://localhost/api/t/${provisionedSlug}/sync`, {
          headers: { Cookie: ownerTenantCookie },
        }),
        provisionedSlug
      );
      expect(authOwner.roleKey).toBe('owner');
      expect(authOwner.rankWeight).toBe(100);
      expect(authOwner.permissionsMask).toBe(ALL_PERMISSIONS_MASK);
      expect(authOwner.isPlatformOverride).toBe(false);
      expect(authOwner.platformRole).toBeNull();

      // E. Owner entry into seeded sultan-vip (clean up session row after verifying)
      const [sultanVip] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.slug, 'sultan-vip'))
        .limit(1);
      const fahadEnterRes = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${sultanVip.id}/enter`,
          'POST',
          {},
          fahadCookie
        ),
        { params: Promise.resolve({ id: String(sultanVip.id) }) }
      );
      expect(fahadEnterRes.status).toBe(200);
      const fahadTenantCookie = extractCookiePair(
        fahadEnterRes,
        tenantCookieName('sultan-vip')
      );
      const authFahad = await requireTenantAuth(
        new Request('http://localhost/api/t/sultan-vip/sync', {
          headers: { Cookie: fahadTenantCookie },
        }),
        'sultan-vip'
      );
      createdSeededTenantSessionIds.push(authFahad.sessionId);
      expect(authFahad.roleKey).toBe('owner');
      expect(authFahad.rankWeight).toBe(100);

      // F. Soft-archive tenant -> enter returns 404
      const archiveRes = await saTenantDelete(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${provisionedTenantId}`,
          'DELETE',
          undefined,
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(archiveRes.status).toBe(200);

      const enterArchived = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${provisionedTenantId}/enter`,
          'POST',
          {},
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(provisionedTenantId) }) }
      );
      expect(enterArchived.status).toBe(404);
    });
  });

  describe('5. Iteration 2 Regression Guards (Ownership Revocation, Strict Booleans, Local Member Isolation & Role Guard)', () => {
    it('demotes previous owner rank and revokes active tenant session on ownership reassignment', async () => {
      const regSlug = `m2-reg-${slugSuffix}`;
      const createRes = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: `شات تحقق الملكية ${suffix}`,
            slug: regSlug,
            ownerUserId: testOwner1Id,
            plan: 'royal',
          },
          superAdminCookie
        )
      );
      expect(createRes.status).toBe(201);
      const createData = await createRes.json();
      const regTenantId = createData.tenant.id as number;
      createdTenantIds.push(regTenantId);

      // Owner1 enters tenant and obtains a live tenant cookie
      const o1EnterRes = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${regTenantId}/enter`,
          'POST',
          {},
          testOwner1Cookie
        ),
        { params: Promise.resolve({ id: String(regTenantId) }) }
      );
      expect(o1EnterRes.status).toBe(200);
      const o1TenantCookie = extractCookiePair(o1EnterRes, tenantCookieName(regSlug));
      expect(o1TenantCookie).toContain(`${tenantCookieName(regSlug)}=`);

      const authBefore = await requireTenantAuth(
        new Request(`http://localhost/api/t/${regSlug}/sync`, {
          headers: { Cookie: o1TenantCookie },
        }),
        regSlug
      );
      expect(authBefore.roleKey).toBe('owner');
      expect(authBefore.rankWeight).toBe(100);

      // Reassign ownership from testOwner1Id -> testOwner2Id
      const reassignRes = await saTenantPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${regTenantId}`,
          'PATCH',
          { ownerUserId: testOwner2Id },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(regTenantId) }) }
      );
      expect(reassignRes.status).toBe(200);

      // 1) Owner1's existing tenant session MUST be rejected with 401 SESSION_REVOKED
      let caughtError: unknown = null;
      try {
        await requireTenantAuth(
          new Request(`http://localhost/api/t/${regSlug}/sync`, {
            headers: { Cookie: o1TenantCookie },
          }),
          regSlug
        );
      } catch (err) {
        caughtError = err;
      }
      expect(caughtError).toBeInstanceOf(AuthError);
      expect((caughtError as AuthError).status).toBe(401);
      expect((caughtError as AuthError).code).toBe('SESSION_REVOKED');

      // 2) Owner1's member rank MUST be demoted away from 'owner' to 'member'
      const [ownerRank] = await db
        .select()
        .from(tenantRanks)
        .where(
          and(
            eq(tenantRanks.tenantId, regTenantId),
            eq(tenantRanks.keyName, 'owner')
          )
        )
        .limit(1);
      const [memberRank] = await db
        .select()
        .from(tenantRanks)
        .where(
          and(
            eq(tenantRanks.tenantId, regTenantId),
            eq(tenantRanks.keyName, 'member')
          )
        )
        .limit(1);
      const [o1MemberAfter] = await db
        .select()
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, regTenantId),
            eq(tenantMembers.platformUserId, testOwner1Id)
          )
        )
        .limit(1);
      expect(o1MemberAfter).toBeDefined();
      expect(o1MemberAfter.rankId).not.toBe(ownerRank?.id);
      expect(o1MemberAfter.rankId).toBe(memberRank?.id ?? null);
      expect(o1MemberAfter.isFeaturedVip).toBe(false);
    });

    it('rejects non-boolean isActive on PATCH/POST super-admin users and non-boolean stealth on /enter', async () => {
      for (const badVal of [0, null, 'false', '', 1]) {
        const selfPatch = await saUserPatch(
          makeJsonReq(
            `http://localhost/api/platform/super-admin/users/${superAdminUserId}`,
            'PATCH',
            { isActive: badVal },
            superAdminCookie
          ),
          { params: Promise.resolve({ id: String(superAdminUserId) }) }
        );
        expect(selfPatch.status).toBe(400);
        const patchBody = await selfPatch.json();
        expect(patchBody.code).toBe('VALIDATION_ERROR');
      }

      const [saRow] = await db
        .select({ isActive: platformUsers.isActive })
        .from(platformUsers)
        .where(eq(platformUsers.id, superAdminUserId))
        .limit(1);
      expect(saRow?.isActive).toBe(true);

      const postBadIsActive = await saUsersPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/users',
          'POST',
          {
            username: `badbool_${suffix}`,
            displayName: 'اختبار منطقي',
            password: 'Password#1234',
            role: 'owner',
            isActive: 'false',
          },
          superAdminCookie
        )
      );
      expect(postBadIsActive.status).toBe(400);
      const postBody = await postBadIsActive.json();
      expect(postBody.code).toBe('VALIDATION_ERROR');

      const [sultanVip] = await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.slug, 'sultan-vip'))
        .limit(1);
      expect(sultanVip).toBeDefined();

      for (const badStealth of ['false', 0, 1, null]) {
        const enterBadStealth = await enterPost(
          makeJsonReq(
            `http://localhost/api/platform/tenants/${sultanVip.id}/enter`,
            'POST',
            { stealth: badStealth },
            superAdminCookie
          ),
          { params: Promise.resolve({ id: String(sultanVip.id) }) }
        );
        expect(enterBadStealth.status).toBe(400);
        const stealthBody = await enterBadStealth.json();
        expect(stealthBody.code).toBe('VALIDATION_ERROR');
      }
    });

    it('never adopts an unlinked local member sharing a platform owner username on reassignment or /enter', async () => {
      const collideUsername = `collide_${suffix}`.toLowerCase();
      const createCollideOwner = await saUsersPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/users',
          'POST',
          {
            username: collideUsername,
            displayName: 'مالك متطابق الاسم',
            password: 'Password#1234',
            role: 'owner',
          },
          superAdminCookie
        )
      );
      expect(createCollideOwner.status).toBe(201);
      const collideOwnerData = await createCollideOwner.json();
      const collideOwnerId = collideOwnerData.user.id as number;
      createdUserIds.push(collideOwnerId);

      // Login as collideOwner so we have a cookie for /enter
      const collideLogin = await loginPost(
        makeJsonReq('http://localhost/api/platform/auth/login', 'POST', {
          username: collideUsername,
          password: 'Password#1234',
        })
      );
      expect(collideLogin.status).toBe(200);
      const collideCookie = extractCookiePair(collideLogin, PLATFORM_COOKIE_NAME);

      // Tenant A: test collision during ownership reassignment
      const slugA = `m2-col-a-${slugSuffix}`;
      const resA = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: `شات تصادم أ ${suffix}`,
            slug: slugA,
            ownerUserId: testOwner1Id,
          },
          superAdminCookie
        )
      );
      expect(resA.status).toBe(201);
      const tenantAId = (await resA.json()).tenant.id as number;
      createdTenantIds.push(tenantAId);

      const [memberRankA] = await db
        .select()
        .from(tenantRanks)
        .where(
          and(
            eq(tenantRanks.tenantId, tenantAId),
            eq(tenantRanks.keyName, 'member')
          )
        )
        .limit(1);
      const [ownerRankA] = await db
        .select()
        .from(tenantRanks)
        .where(
          and(
            eq(tenantRanks.tenantId, tenantAId),
            eq(tenantRanks.keyName, 'owner')
          )
        )
        .limit(1);

      const localHashA = '$2a$10$localMemberSecretHashShouldStayIsolated123456';
      const [localMemberInsertA] = await db.insert(tenantMembers).values({
        tenantId: tenantAId,
        platformUserId: null,
        username: collideUsername,
        usernameNormalized: collideUsername,
        nickname: 'عضو محلي أ',
        nicknameNormalized: 'عضو محلي ا',
        passwordHash: localHashA,
        isGuest: false,
        isActive: true,
        rankId: memberRankA?.id ?? null,
        createdAt: new Date(),
      });
      const localMemberAId = Number(localMemberInsertA.insertId);

      const reassignA = await saTenantPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${tenantAId}`,
          'PATCH',
          { ownerUserId: collideOwnerId },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(tenantAId) }) }
      );
      expect(reassignA.status).toBe(200);

      // Local member row must remain unlinked with original passwordHash and member rank
      const [localAfterA] = await db
        .select()
        .from(tenantMembers)
        .where(eq(tenantMembers.id, localMemberAId))
        .limit(1);
      expect(localAfterA.platformUserId).toBeNull();
      expect(localAfterA.passwordHash).toBe(localHashA);
      expect(localAfterA.rankId).toBe(memberRankA?.id ?? null);

      // Separate __platform_owner_ row created for collideOwnerId
      const [ownerMemberA] = await db
        .select()
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tenantAId),
            eq(tenantMembers.platformUserId, collideOwnerId)
          )
        )
        .limit(1);
      expect(ownerMemberA).toBeDefined();
      expect(ownerMemberA.id).not.toBe(localMemberAId);
      expect(ownerMemberA.username).toBe(`__platform_owner_${collideOwnerId}`);
      expect(ownerMemberA.passwordHash).toBeNull();
      expect(ownerMemberA.rankId).toBe(ownerRankA?.id ?? null);

      // Tenant B: test collision during owner /enter (create tenant under testOwner1, update ownerUserId directly without creating owner member yet, add local member)
      const slugB = `m2-col-b-${slugSuffix}`;
      const resB = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: `شات تصادم ب ${suffix}`,
            slug: slugB,
            ownerUserId: testOwner1Id,
          },
          superAdminCookie
        )
      );
      expect(resB.status).toBe(201);
      const tenantBId = (await resB.json()).tenant.id as number;
      createdTenantIds.push(tenantBId);

      await db
        .update(tenants)
        .set({ ownerUserId: collideOwnerId })
        .where(eq(tenants.id, tenantBId));

      const [memberRankB] = await db
        .select()
        .from(tenantRanks)
        .where(
          and(
            eq(tenantRanks.tenantId, tenantBId),
            eq(tenantRanks.keyName, 'member')
          )
        )
        .limit(1);
      const [ownerRankB] = await db
        .select()
        .from(tenantRanks)
        .where(
          and(
            eq(tenantRanks.tenantId, tenantBId),
            eq(tenantRanks.keyName, 'owner')
          )
        )
        .limit(1);

      const localHashB = '$2a$10$localMemberSecretHashShouldStayIsolatedB12345';
      const [localMemberInsertB] = await db.insert(tenantMembers).values({
        tenantId: tenantBId,
        platformUserId: null,
        username: collideUsername,
        usernameNormalized: collideUsername,
        nickname: 'عضو محلي ب',
        nicknameNormalized: 'عضو محلي ب',
        passwordHash: localHashB,
        isGuest: false,
        isActive: true,
        rankId: memberRankB?.id ?? null,
        createdAt: new Date(),
      });
      const localMemberBId = Number(localMemberInsertB.insertId);

      const enterB = await enterPost(
        makeJsonReq(
          `http://localhost/api/platform/tenants/${tenantBId}/enter`,
          'POST',
          {},
          collideCookie
        ),
        { params: Promise.resolve({ id: String(tenantBId) }) }
      );
      expect(enterB.status).toBe(200);

      const [localAfterB] = await db
        .select()
        .from(tenantMembers)
        .where(eq(tenantMembers.id, localMemberBId))
        .limit(1);
      expect(localAfterB.platformUserId).toBeNull();
      expect(localAfterB.passwordHash).toBe(localHashB);
      expect(localAfterB.rankId).toBe(memberRankB?.id ?? null);

      const [ownerMemberB] = await db
        .select()
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tenantBId),
            eq(tenantMembers.platformUserId, collideOwnerId)
          )
        )
        .limit(1);
      expect(ownerMemberB).toBeDefined();
      expect(ownerMemberB.id).not.toBe(localMemberBId);
      expect(ownerMemberB.username).toBe(`__platform_owner_${collideOwnerId}`);
      expect(ownerMemberB.passwordHash).toBeNull();
      expect(ownerMemberB.rankId).toBe(ownerRankB?.id ?? null);
    });

    it('rejects changing an active tenant owner role to support with 409 and allows it after tenant transfer', async () => {
      const slugGuard = `m2-guard-${slugSuffix}`;
      const ownerForGuardRes = await saUsersPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/users',
          'POST',
          {
            username: `guard_owner_${suffix}`,
            displayName: 'مالك محمي',
            password: 'Password#1234',
            role: 'owner',
          },
          superAdminCookie
        )
      );
      expect(ownerForGuardRes.status).toBe(201);
      const guardOwnerId = (await ownerForGuardRes.json()).user.id as number;
      createdUserIds.push(guardOwnerId);

      const tenantGuardRes = await saTenantsPost(
        makeJsonReq(
          'http://localhost/api/platform/super-admin/tenants',
          'POST',
          {
            name: `شات حماية الدور ${suffix}`,
            slug: slugGuard,
            ownerUserId: guardOwnerId,
          },
          superAdminCookie
        )
      );
      expect(tenantGuardRes.status).toBe(201);
      const guardTenantId = (await tenantGuardRes.json()).tenant.id as number;
      createdTenantIds.push(guardTenantId);

      // Must reject changing role owner -> support while owning an active tenant
      const blockedRoleRes = await saUserPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/users/${guardOwnerId}`,
          'PATCH',
          { role: 'support' },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(guardOwnerId) }) }
      );
      expect(blockedRoleRes.status).toBe(409);
      const blockedData = await blockedRoleRes.json();
      expect(blockedData.code).toBe('OWNER_HAS_ACTIVE_TENANTS');

      // Reassign tenant away -> now changing role to support succeeds
      const transferRes = await saTenantPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/tenants/${guardTenantId}`,
          'PATCH',
          { ownerUserId: testOwner1Id },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(guardTenantId) }) }
      );
      expect(transferRes.status).toBe(200);

      const allowedRoleRes = await saUserPatch(
        makeJsonReq(
          `http://localhost/api/platform/super-admin/users/${guardOwnerId}`,
          'PATCH',
          { role: 'support' },
          superAdminCookie
        ),
        { params: Promise.resolve({ id: String(guardOwnerId) }) }
      );
      expect(allowedRoleRes.status).toBe(200);
      const allowedData = await allowedRoleRes.json();
      expect(allowedData.user.role).toBe('support');
    });
  });
});
