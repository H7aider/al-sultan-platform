import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDbPool,
  db,
  isTransientDbError,
  resolveTiDbPoolLimit,
} from '@/db';
import {
  auditLogs,
  banners,
  bans,
  messages,
  platformUsers,
  roomMics,
  rooms,
  tenantMedia,
  tenantMembers,
  tenantRanks,
  tenants,
  tenantSessions,
  tenantSettings,
  watchLogs,
  wordFilters,
} from '@/db/schema';
import { matchWordFilters } from '@/lib/arabic';
import {
  buildTenantPayloadFromRecord,
  hashPassword,
  signTenantToken,
  tenantCookieName,
} from '@/lib/auth';
import {
  ALL_PERMISSIONS_MASK,
  canActOnTarget,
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

import { POST as postBanner } from '@/app/api/t/[slug]/admin/banners/route';
import { POST as postBan } from '@/app/api/t/[slug]/admin/bans/route';
import { POST as postAdminMedia } from '@/app/api/t/[slug]/admin/media/route';
import {
  DELETE as deleteMember,
  PATCH as patchMember,
} from '@/app/api/t/[slug]/admin/members/[memberId]/route';
import { PATCH as patchModerator } from '@/app/api/t/[slug]/admin/moderators/[memberId]/route';
import { POST as postRank } from '@/app/api/t/[slug]/admin/ranks/route';
import { PUT as putRules } from '@/app/api/t/[slug]/admin/rules/route';
import { PUT as putStaffLogin } from '@/app/api/t/[slug]/admin/staff-login/route';
import { PUT as putTheme } from '@/app/api/t/[slug]/admin/theme/route';
import { POST as postWordFilter } from '@/app/api/t/[slug]/admin/word-filters/route';
import {
  DELETE as deleteWordFilter,
  PATCH as patchWordFilter,
} from '@/app/api/t/[slug]/admin/word-filters/[filterId]/route';
import { POST as postLogout } from '@/app/api/t/[slug]/auth/logout/route';
import { POST as postMessages } from '@/app/api/t/[slug]/messages/route';
import { POST as postModAction } from '@/app/api/t/[slug]/moderation/action/route';
import { GET as getSync } from '@/app/api/t/[slug]/sync/route';

function slugCtx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function jsonReq(
  url: string,
  method: string,
  cookieOrBearer: { cookie?: string; token?: string },
  body?: unknown
): Request {
  return new Request(url, {
    method,
    headers: {
      ...(cookieOrBearer.cookie ? { cookie: cookieOrBearer.cookie } : {}),
      ...(cookieOrBearer.token ? { authorization: `Bearer ${cookieOrBearer.token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function makePngBytes(size = 96): Uint8Array {
  const buf = new Uint8Array(size);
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

async function seedTestTenant(opts: {
  slug: string;
  name: string;
  ownerUserId: number;
}) {
  const now = new Date();
  const [tRes] = await db.insert(tenants).values({
    slug: opts.slug,
    name: opts.name,
    ownerUserId: opts.ownerUserId,
    status: 'active',
    plan: 'royal',
    maxRooms: 25,
    maxOnline: 500,
    maxStorageMb: 512,
    createdAt: now,
    updatedAt: now,
  });
  const tenantId = Number(tRes.insertId);
  const tenant = await resolveTenantBySlug(opts.slug);
  if (!tenant) throw new Error(`Failed to resolve tenant ${opts.slug}`);
  const scope = createTenantScope(tenantId);

  const rankMap = new Map<string, number>();
  for (const tier of DEFAULT_RANK_TIERS) {
    const [rRes] = await db.insert(tenantRanks).values({
      tenantId,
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

  const defRoom = await scope.createRoom({
    name: 'الغرفة العامة',
    isDefault: true,
    maxUsers: 100,
  });

  await db.insert(tenantSettings).values({
    tenantId,
    chatTitle: opts.name,
    welcomeMessage: 'مرحباً',
    themePreset: 'royal-dark',
    primaryColor: '#d97706',
    accentColor: '#6366f1',
    bgColor: '#0f172a',
    allowGuests: true,
    allowRegistration: true,
    defaultRoomId: defRoom?.id ?? null,
    rulesJson: { sections: [] },
    staffLoginTitle: 'بوابة الإدارة',
    staffLoginSubtitle: 'للمشرفين',
    staffLoginShowRoster: true,
    likeCooldownHours: 24,
    updatedAt: now,
  });

  return { tenant, scope, rankMap, defaultRoomId: defRoom!.id };
}

describe('Tier 5 — White-Box Adversarial Resilience & Security Hardening', () => {
  const runSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const slugA = `t5-adv-a-${runSuffix}`;
  const slugB = `t5-adv-b-${runSuffix}`;

  let ownerUserId = 0;
  let supportUserId = 0;

  let tenantA!: ResolvedTenant;
  let tenantB!: ResolvedTenant;
  let scopeA!: TenantScope;
  let scopeB!: TenantScope;
  let rankMapA!: Map<string, number>;
  let rankMapB!: Map<string, number>;
  let defaultRoomAId = 0;
  let defaultRoomBId = 0;

  let ownerMemberId = 0;
  let ownerCookie = '';
  let ownerToken = '';

  let regularMemberId = 0;
  let regularToken = '';

  let supportMemberId = 0;

  beforeAll(async () => {
    const now = new Date();
    const passHash = await hashPassword('Tier5Pass#2026');

    const [ownerRes] = await db.insert(platformUsers).values({
      username: `t5_owner_${runSuffix}`.slice(0, 60),
      displayName: 'مالك_ت5',
      email: `t5_owner_${runSuffix}@test.local`,
      passwordHash: passHash,
      role: 'owner',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    ownerUserId = Number(ownerRes.insertId);

    const [supRes] = await db.insert(platformUsers).values({
      username: `t5_sup_${runSuffix}`.slice(0, 60),
      displayName: 'دعم_ت5',
      email: `t5_sup_${runSuffix}@test.local`,
      passwordHash: passHash,
      role: 'support',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    supportUserId = Number(supRes.insertId);

    const seededA = await seedTestTenant({
      slug: slugA,
      name: 'شات_اختبار_ت5_أ',
      ownerUserId,
    });
    tenantA = seededA.tenant;
    scopeA = seededA.scope;
    rankMapA = seededA.rankMap;
    defaultRoomAId = seededA.defaultRoomId;

    const seededB = await seedTestTenant({
      slug: slugB,
      name: 'شات_اختبار_ت5_ب',
      ownerUserId,
    });
    tenantB = seededB.tenant;
    scopeB = seededB.scope;
    rankMapB = seededB.rankMap;
    defaultRoomBId = seededB.defaultRoomId;

    const ownerMem = await scopeA.createMember({
      platformUserId: ownerUserId,
      username: `owner_a_${runSuffix}`.slice(0, 60),
      nickname: 'مالك_ت5',
      passwordHash: passHash,
      rankId: rankMapA.get('owner') ?? null,
      currentRoomId: defaultRoomAId,
    });
    ownerMemberId = ownerMem!.id;

    const ownerSessId = crypto.randomUUID();
    await scopeA.createSession({
      id: ownerSessId,
      memberId: ownerMemberId,
      platformUserId: ownerUserId,
      nicknameSnapshot: ownerMem!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    ownerToken = await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantA.id,
        slug: slugA,
        sessionId: ownerSessId,
        memberId: ownerMemberId,
        username: ownerMem!.username,
        nickname: ownerMem!.nickname,
        roleKey: 'owner',
        rankWeight: 100,
        permissionsMask: ALL_PERMISSIONS_MASK,
        isStealth: false,
        isGuest: false,
        platformUserId: ownerUserId,
        platformRole: 'owner',
      })
    );
    ownerCookie = `${tenantCookieName(slugA)}=${ownerToken}`;

    const regMem = await scopeA.createMember({
      username: `reg_a_${runSuffix}`.slice(0, 60),
      nickname: 'عضو_عادي_ت5',
      passwordHash: passHash,
      rankId: rankMapA.get('member') ?? null,
      currentRoomId: defaultRoomAId,
    });
    regularMemberId = regMem!.id;

    const regSessId = crypto.randomUUID();
    await scopeA.createSession({
      id: regSessId,
      memberId: regularMemberId,
      nicknameSnapshot: regMem!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    regularToken = await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantA.id,
        slug: slugA,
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
    );

    const supMem = await scopeA.createMember({
      platformUserId: supportUserId,
      username: `__platform_support_${supportUserId}`,
      nickname: 'دعم_فني_ت5',
      passwordHash: passHash,
      rankId: rankMapA.get('super') ?? null,
      currentRoomId: defaultRoomAId,
    });
    supportMemberId = supMem!.id;
  }, 60_000);

  afterAll(async () => {
    try {
      const tenantIds = [tenantA?.id, tenantB?.id].filter(
        (id): id is number => typeof id === 'number' && id > 0
      );
      if (tenantIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.tenantId, tenantIds));
        await db.delete(watchLogs).where(inArray(watchLogs.tenantId, tenantIds));
        await db.delete(banners).where(inArray(banners.tenantId, tenantIds));
        await db.delete(wordFilters).where(inArray(wordFilters.tenantId, tenantIds));
        await db.delete(bans).where(inArray(bans.tenantId, tenantIds));
        await db.delete(messages).where(inArray(messages.tenantId, tenantIds));
        await db.delete(tenantMedia).where(inArray(tenantMedia.tenantId, tenantIds));
        await db.delete(roomMics).where(inArray(roomMics.tenantId, tenantIds));
        await db.delete(rooms).where(inArray(rooms.tenantId, tenantIds));
        await db.delete(tenantSessions).where(inArray(tenantSessions.tenantId, tenantIds));
        await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, tenantIds));
        await db.delete(tenantRanks).where(inArray(tenantRanks.tenantId, tenantIds));
        await db.delete(tenantSettings).where(inArray(tenantSettings.tenantId, tenantIds));
        await db.delete(tenants).where(inArray(tenants.id, tenantIds));
      }

      const pIds = [ownerUserId, supportUserId].filter((id) => id > 0);
      if (pIds.length > 0) {
        await db.delete(platformUsers).where(inArray(platformUsers.id, pIds));
      }
    } finally {
      await closeDbPool();
    }
  }, 60_000);

  it('T5-U1: blocks delegated ADMIN_PANEL escalation, protects Platform Support from Owner, and enforces rankExpiresAt expiry', async () => {
    // 1. Create custom rank with ONLY ADMIN_PANEL (weight 65)
    const rankRes = await postRank(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/ranks`, 'POST', { cookie: ownerCookie }, {
        keyName: 't5_admin_only',
        nameAr: 'لوحة_فقط',
        weight: 65,
        permissions: ['ADMIN_PANEL'],
      }),
      slugCtx({ slug: slugA })
    );
    expect(rankRes.status).toBe(201);
    const { rank: adminOnlyRank } = (await rankRes.json()) as { rank: { id: number } };

    const delegatedMem = await scopeA.createMember({
      username: `del_admin_${runSuffix}`.slice(0, 60),
      nickname: 'مفوض_لوحة_فقط',
      rankId: adminOnlyRank.id,
      currentRoomId: defaultRoomAId,
    });
    const delSessId = crypto.randomUUID();
    await scopeA.createSession({
      id: delSessId,
      memberId: delegatedMem!.id,
      nicknameSnapshot: delegatedMem!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const delCookie = `${tenantCookieName(slugA)}=${await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantA.id,
        slug: slugA,
        sessionId: delSessId,
        memberId: delegatedMem!.id,
        username: delegatedMem!.username,
        nickname: delegatedMem!.nickname,
        roleKey: 't5_admin_only',
        rankWeight: 65,
        permissionsMask: encodePermissions(['ADMIN_PANEL']),
        isStealth: false,
        isGuest: false,
      })
    )}`;

    // Seed an existing word filter by Owner so PATCH/DELETE can be tested
    const ownerFilterRes = await postWordFilter(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/word-filters`, 'POST', { cookie: ownerCookie }, {
        pattern: 'اختبار_ت5',
        matchType: 'substring',
        action: 'block',
      }),
      slugCtx({ slug: slugA })
    );
    expect(ownerFilterRes.status).toBe(201);
    const { filter: ownerFilter } = (await ownerFilterRes.json()) as { filter: { id: number } };

    // Assert 403 FORBIDDEN_ROLE across all unprivileged admin mutations
    const forbiddenChecks: Array<{ label: string; res: Response }> = [
      {
        label: 'POST word-filters',
        res: await postWordFilter(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/word-filters`, 'POST', { cookie: delCookie }, {
            pattern: 'ا',
            matchType: 'substring',
            action: 'ban',
          }),
          slugCtx({ slug: slugA })
        ),
      },
      {
        label: 'PATCH word-filters/[id]',
        res: await patchWordFilter(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/word-filters/${ownerFilter.id}`, 'PATCH', { cookie: delCookie }, {
            action: 'ban',
          }),
          slugCtx({ slug: slugA, filterId: String(ownerFilter.id) })
        ),
      },
      {
        label: 'DELETE word-filters/[id]',
        res: await deleteWordFilter(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/word-filters/${ownerFilter.id}`, 'DELETE', { cookie: delCookie }),
          slugCtx({ slug: slugA, filterId: String(ownerFilter.id) })
        ),
      },
      {
        label: 'PUT theme',
        res: await putTheme(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/theme`, 'PUT', { cookie: delCookie }, {
            allowGuests: false,
          }),
          slugCtx({ slug: slugA })
        ),
      },
      {
        label: 'PUT rules',
        res: await putRules(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/rules`, 'PUT', { cookie: delCookie }, {
            intro: 'تعديل غير مصرح',
            sections: [{ title: 'قسم', items: ['بند'] }],
          }),
          slugCtx({ slug: slugA })
        ),
      },
      {
        label: 'PUT staff-login',
        res: await putStaffLogin(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/staff-login`, 'PUT', { cookie: delCookie }, {
            staffLoginTitle: 'بوابة مخترقة',
          }),
          slugCtx({ slug: slugA })
        ),
      },
      {
        label: 'POST banners',
        res: await postBanner(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/banners`, 'POST', { cookie: delCookie }, {
            title: 'بنر غير مصرح',
            placement: 'login_top',
          }),
          slugCtx({ slug: slugA })
        ),
      },
      {
        label: 'PATCH members newPassword',
        res: await patchMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: delCookie }, {
            newPassword: 'HijackPass#999',
          }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
      {
        label: 'PATCH members isActive',
        res: await patchMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: delCookie }, {
            isActive: false,
          }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
      {
        label: 'PATCH members badgesJson+pmDisabled',
        res: await patchMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: delCookie }, {
            badgesJson: ['عضو موثوق'],
            pmDisabled: true,
          }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
      {
        label: 'PATCH members statusBio+country+alertsDisabled',
        res: await patchMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: delCookie }, {
            statusBio: 'نبذة غير مصرحة',
            country: 'SA',
            alertsDisabled: true,
          }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
      {
        label: 'PATCH members pmDisabled alone',
        res: await patchMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: delCookie }, {
            pmDisabled: true,
          }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
      {
        label: 'PATCH members alertsDisabled alone',
        res: await patchMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: delCookie }, {
            alertsDisabled: true,
          }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
      {
        label: 'PATCH members country alone',
        res: await patchMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: delCookie }, {
            country: 'SA',
          }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
      {
        label: 'DELETE members',
        res: await deleteMember(
          jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'DELETE', { cookie: delCookie }),
          slugCtx({ slug: slugA, memberId: String(regularMemberId) })
        ),
      },
    ];

    const mediaFd = new FormData();
    mediaFd.append('file', new File([new Uint8Array(makePngBytes())], 'unauth.png', { type: 'image/png' }));
    mediaFd.append('kind', 'banner');
    forbiddenChecks.push({
      label: 'POST admin/media',
      res: await postAdminMedia(
        new Request(`https://alsultan.local/api/t/${slugA}/admin/media`, {
          method: 'POST',
          headers: { cookie: delCookie },
          body: mediaFd,
        }),
        slugCtx({ slug: slugA })
      ),
    });

    for (const item of forbiddenChecks) {
      expect(item.res.status, `Expected 403 for ${item.label}`).toBe(403);
      const body = (await item.res.json()) as { code: string };
      expect(body.code, `Expected FORBIDDEN_ROLE for ${item.label}`).toBe('FORBIDDEN_ROLE');
    }

    // 2. Owner (100) CANNOT ban, mutate, or delete Platform Support member
    expect(
      canActOnTarget(
        { memberId: ownerMemberId, rankWeight: 100, permissionsMask: ALL_PERMISSIONS_MASK, platformRole: 'owner' },
        { memberId: supportMemberId, rankWeight: 80, permissionsMask: 0n, platformRole: 'support' }
      )
    ).toBe(false);

    const ownerBanSupport = await postBan(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/bans`, 'POST', { cookie: ownerCookie }, {
        targetMemberId: supportMemberId,
        banType: 'account',
      }),
      slugCtx({ slug: slugA })
    );
    expect(ownerBanSupport.status).toBe(403);

    const ownerDeleteSupport = await deleteMember(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${supportMemberId}`, 'DELETE', { cookie: ownerCookie }),
      slugCtx({ slug: slugA, memberId: String(supportMemberId) })
    );
    expect(ownerDeleteSupport.status).toBe(403);

    const ownerModBanSupport = await postModAction(
      jsonReq(`https://alsultan.local/api/t/${slugA}/moderation/action`, 'POST', { token: ownerToken }, {
        action: 'ban_user',
        targetMemberId: supportMemberId,
      }),
      slugCtx({ slug: slugA })
    );
    expect(ownerModBanSupport.status).toBe(403);

    const ownerDemoteSupport = await patchModerator(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/moderators/${supportMemberId}`, 'PATCH', { cookie: ownerCookie }, {
        demote: true,
      }),
      slugCtx({ slug: slugA, memberId: String(supportMemberId) })
    );
    expect(ownerDemoteSupport.status).toBe(403);
    const ownerDemoteSupportBody = (await ownerDemoteSupport.json()) as { code: string };
    expect(ownerDemoteSupportBody.code).toBe('PROTECTED_SUPPORT');

    // 3. Expired-rank moderator (rankExpiresAt in past) is treated as weight 10
    const superRankId = rankMapA.get('super')!;
    const modRankId = rankMapA.get('moderator')!;

    const expiredMod = await scopeA.createMember({
      username: `exp_mod_${runSuffix}`.slice(0, 60),
      nickname: 'مشرف_منتهي',
      rankId: superRankId,
      currentRoomId: defaultRoomAId,
    });
    await scopeA.updateMember(expiredMod!.id, {
      rankExpiresAt: new Date(Date.now() - 120_000),
    });
    const expSessId = crypto.randomUUID();
    await scopeA.createSession({
      id: expSessId,
      memberId: expiredMod!.id,
      nicknameSnapshot: expiredMod!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const expToken = await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantA.id,
        slug: slugA,
        sessionId: expSessId,
        memberId: expiredMod!.id,
        username: expiredMod!.username,
        nickname: expiredMod!.nickname,
        roleKey: 'super',
        rankWeight: 80,
        permissionsMask: ALL_PERMISSIONS_MASK,
        isStealth: false,
        isGuest: false,
      })
    );

    const activeMod = await scopeA.createMember({
      username: `act_mod_${runSuffix}`.slice(0, 60),
      nickname: 'مشرف_نشط_50',
      rankId: modRankId,
      currentRoomId: defaultRoomAId,
    });

    // Expired-rank moderator gets 403 trying to kick active weight-50 moderator (resolved weight 10, mask 0n)
    const expKickActive = await postModAction(
      jsonReq(`https://alsultan.local/api/t/${slugA}/moderation/action`, 'POST', { token: expToken }, {
        action: 'kick_room',
        targetMemberId: activeMod!.id,
      }),
      slugCtx({ slug: slugA })
    );
    expect(expKickActive.status).toBe(403);

    // Weight-50 rank with BAN_USER + CHANGE_RANK CAN mute/ban and demote the expired-rank super (treated as weight 10, not 80)
    const banModRankRes = await postRank(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/ranks`, 'POST', { cookie: ownerCookie }, {
        keyName: 't5_mod50_ban',
        nameAr: 'مراقب_50_مع_حظر',
        weight: 50,
        permissions: ['ADMIN_PANEL', 'BAN_USER', 'CHANGE_RANK'],
      }),
      slugCtx({ slug: slugA })
    );
    expect(banModRankRes.status).toBe(201);
    const { rank: mod50BanRank } = (await banModRankRes.json()) as { rank: { id: number } };
    await scopeA.updateMember(activeMod!.id, { rankId: mod50BanRank.id });
    const actSessId = crypto.randomUUID();
    await scopeA.createSession({
      id: actSessId,
      memberId: activeMod!.id,
      nicknameSnapshot: activeMod!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const actModCookie = `${tenantCookieName(slugA)}=${await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantA.id,
        slug: slugA,
        sessionId: actSessId,
        memberId: activeMod!.id,
        username: activeMod!.username,
        nickname: activeMod!.nickname,
        roleKey: 't5_mod50_ban',
        rankWeight: 50,
        permissionsMask: encodePermissions(['ADMIN_PANEL', 'BAN_USER', 'CHANGE_RANK']),
        isStealth: false,
        isGuest: false,
      })
    )}`;

    const mod50MuteExpired = await patchMember(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${expiredMod!.id}`, 'PATCH', { cookie: actModCookie }, {
        isActive: false,
      }),
      slugCtx({ slug: slugA, memberId: String(expiredMod!.id) })
    );
    expect(mod50MuteExpired.status).toBe(200);

    const mod50DemoteExpired = await patchModerator(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/moderators/${expiredMod!.id}`, 'PATCH', { cookie: actModCookie }, {
        demote: true,
      }),
      slugCtx({ slug: slugA, memberId: String(expiredMod!.id) })
    );
    expect(mod50DemoteExpired.status).toBe(200);
  }, 120_000);

  it('T5-U2: catches Arabic confusables, combining marks, angle/equals/guillemet separators, asymmetrical repeats & regex deobfuscation without false positives', () => {
    const kalimaRule = [
      { id: 1, pattern: 'كلمة', matchType: 'substring' as const, action: 'block' as const, isActive: true },
    ];
    const kalbRule = [
      { id: 2, pattern: 'كلب', matchType: 'exact' as const, action: 'block' as const, isActive: true },
    ];
    const mamnooRule = [
      { id: 3, pattern: 'ممنووع', matchType: 'substring' as const, action: 'block' as const, isActive: true },
    ];
    const spamRegexRule = [
      { id: 4, pattern: 'سبام', matchType: 'regex' as const, action: 'block' as const, isActive: true },
    ];

    // Confusables: Urdu Heh Goal \u06C1, Heh Doachashmee \u06BE, Swash Kaf \u06AA, Pashto Yeh \u06D0, Yeh Barree \u06D2
    for (const sample of ['کلم\u06C1', 'کلم\u06BE', 'ك\u0644\u0645\u06D5', 'ك\u0303لمة']) {
      const res = matchWordFilters(sample, kalimaRule);
      expect(res.matched, `Expected match for ${sample}`).toBe(true);
      expect(res.blocked, `Expected block for ${sample}`).toBe(true);
    }

    // Swash Kaf, combining acute, angle brackets, equals, guillemets
    for (const sample of [
      '\u06AAلب',
      'ك\u0301ل\u0301ب',
      'ك<ل>ب',
      'ك=ل=ب',
      'ك«ل»ب',
    ]) {
      const res = matchWordFilters(sample, kalbRule);
      expect(res.matched, `Expected match for ${sample}`).toBe(true);
      expect(res.blocked, `Expected block for ${sample}`).toBe(true);
    }

    // Asymmetrical 2-repeat rule vs 3-repeat input
    const repeatRes = matchWordFilters('ممنوووع', mamnooRule);
    expect(repeatRes.matched).toBe(true);
    expect(repeatRes.blocked).toBe(true);

    // Regex mode catching dotted obfuscation via deobfuscatedView
    const dottedRegexRes = matchWordFilters('س.ب.ا.م', spamRegexRule);
    expect(dottedRegexRes.matched).toBe(true);
    expect(dottedRegexRes.blocked).toBe(true);

    // Benign Arabic control must never false-positive
    const benign = matchWordFilters('أنا أحب الشات', [
      ...kalimaRule,
      ...kalbRule,
      ...mamnooRule,
      ...spamRegexRule,
    ]);
    expect(benign.matched).toBe(false);
    expect(benign.blocked).toBe(false);
  });

  it('T5-U3: rejects extreme/non-finite numeric durations with 400 INVALID_DURATION (never 500 Invalid Date)', async () => {
    const badDurations: unknown[] = [1e12, 'Infinity', 'NaN', -5];

    for (const badVal of badDurations) {
      for (const action of ['ban_user', 'mute_user', 'send_announcement'] as const) {
        const payload =
          action === 'send_announcement'
            ? { action, message: 'إعلان اختباري', durationMinutes: badVal }
            : { action, targetMemberId: regularMemberId, durationMinutes: badVal };
        const res = await postModAction(
          jsonReq(`https://alsultan.local/api/t/${slugA}/moderation/action`, 'POST', { token: ownerToken }, payload),
          slugCtx({ slug: slugA })
        );
        expect(res.status, `Expected 400 for ${action} durationMinutes=${String(badVal)}`).toBe(400);
        const body = (await res.json()) as { code: string };
        expect(body.code).toBe('INVALID_DURATION');
      }
    }

    const memberRankId = rankMapA.get('member')!;
    for (const badDays of [1e9, 'Infinity', 'NaN', 0, -1]) {
      const res = await postModAction(
        jsonReq(`https://alsultan.local/api/t/${slugA}/moderation/action`, 'POST', { token: ownerToken }, {
          action: 'change_rank',
          targetMemberId: regularMemberId,
          rankId: memberRankId,
          durationDays: badDays,
        }),
        slugCtx({ slug: slugA })
      );
      expect(res.status, `Expected 400 for change_rank durationDays=${String(badDays)}`).toBe(400);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe('INVALID_DURATION');
    }

    // PATCH /admin/members/[id] muteMinutes & ban.durationHours
    for (const badMins of [1e12, 'Infinity', 'NaN', -10]) {
      const muteRes = await patchMember(
        jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: ownerCookie }, {
          muteMinutes: badMins,
        }),
        slugCtx({ slug: slugA, memberId: String(regularMemberId) })
      );
      expect(muteRes.status).toBe(400);
      const muteBody = (await muteRes.json()) as { code: string };
      expect(muteBody.code).toBe('INVALID_DURATION');
    }

    const banHoursRes = await patchMember(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/members/${regularMemberId}`, 'PATCH', { cookie: ownerCookie }, {
        ban: { banType: 'account', durationHours: 1e12 },
      }),
      slugCtx({ slug: slugA, memberId: String(regularMemberId) })
    );
    expect(banHoursRes.status).toBe(400);

    const adminBanRes = await postBan(
      jsonReq(`https://alsultan.local/api/t/${slugA}/admin/bans`, 'POST', { cookie: ownerCookie }, {
        targetMemberId: regularMemberId,
        banType: 'account',
        durationHours: 1e12,
      }),
      slugCtx({ slug: slugA })
    );
    expect(adminBanRes.status).toBe(400);
  }, 120_000);

  it('T5-U4: scales TiDB pool limit for Vercel/TIDB_POOL_LIMIT and blocks cross-tenant/cross-room replyToMessageId', async () => {
    expect(resolveTiDbPoolLimit({ VERCEL: '1' })).toBeLessThanOrEqual(5);
    expect(resolveTiDbPoolLimit({ VERCEL: '1' })).toBe(5);
    expect(resolveTiDbPoolLimit({ VERCEL: '1', TIDB_POOL_LIMIT: '3' })).toBe(3);
    expect(resolveTiDbPoolLimit({ TIDB_POOL_LIMIT: '99' })).toBe(25);
    expect(resolveTiDbPoolLimit({ TIDB_POOL_LIMIT: '0' })).toBe(25);
    expect(resolveTiDbPoolLimit({})).toBe(25);
    expect(isTransientDbError({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransientDbError({ cause: { code: 'PROTOCOL_CONNECTION_LOST' } })).toBe(true);
    expect(isTransientDbError({ code: 'ER_DUP_ENTRY' })).toBe(false);

    // Insert a real message in Tenant B
    const memberB = await scopeB.createMember({
      username: `msg_b_${runSuffix}`.slice(0, 60),
      nickname: 'مرسل_ب',
      rankId: rankMapB.get('member') ?? null,
      currentRoomId: defaultRoomBId,
    });
    const foreignMsg = await scopeB.insertMessage({
      roomId: defaultRoomBId,
      senderMemberId: memberB!.id,
      senderNickSnapshot: memberB!.nickname,
      content: 'رسالة في المستأجر ب فقط',
    });

    // Cross-tenant reply injection in Tenant A -> 404 REPLY_TARGET_NOT_FOUND
    const crossReplyRes = await postMessages(
      jsonReq(`https://alsultan.local/api/t/${slugA}/messages`, 'POST', { token: regularToken }, {
        roomId: defaultRoomAId,
        kind: 'text',
        content: 'محاولة رد عابر للمستأجرين',
        replyToMessageId: foreignMsg.id,
      }),
      slugCtx({ slug: slugA })
    );
    expect(crossReplyRes.status).toBe(404);
    const crossBody = (await crossReplyRes.json()) as { code: string };
    expect(crossBody.code).toBe('REPLY_TARGET_NOT_FOUND');

    // Cross-room reply within Tenant A -> 404 REPLY_TARGET_NOT_FOUND
    const otherRoomA = await scopeA.createRoom({ name: 'غرفة_فرعية_ت5', isDefault: false });
    const otherRoomMsg = await scopeA.insertMessage({
      roomId: otherRoomA!.id,
      senderMemberId: regularMemberId,
      senderNickSnapshot: 'عضو_عادي_ت5',
      content: 'رسالة في الغرفة الفرعية',
    });
    const crossRoomReplyRes = await postMessages(
      jsonReq(`https://alsultan.local/api/t/${slugA}/messages`, 'POST', { token: regularToken }, {
        roomId: defaultRoomAId,
        kind: 'text',
        content: 'محاولة رد عابر للغرف',
        replyToMessageId: otherRoomMsg.id,
      }),
      slugCtx({ slug: slugA })
    );
    expect(crossRoomReplyRes.status).toBe(404);

    // Ensure neither foreign replyToMessageId was persisted in Tenant A
    const msgsInRoomA = await scopeA.listMessagesAfter(defaultRoomAId, 0, 100);
    expect(msgsInRoomA.some((m) => m.replyToMessageId === foreignMsg.id)).toBe(false);
    expect(msgsInRoomA.some((m) => m.replyToMessageId === otherRoomMsg.id)).toBe(false);
  }, 120_000);

  it('T5-U5: keeps multi-session stealth consistent on logout and prevents /sync cleanup race on active temp room', async () => {
    // 1. Multi-session stealth consistency
    const staffMem = await scopeA.createMember({
      username: `staff_multi_${runSuffix}`.slice(0, 60),
      nickname: 'مشرف_متعدد_الجلسات',
      rankId: rankMapA.get('super') ?? null,
      currentRoomId: defaultRoomAId,
    });
    const sess1Id = crypto.randomUUID();
    const sess2Id = crypto.randomUUID();
    await scopeA.createSession({
      id: sess1Id,
      memberId: staffMem!.id,
      nicknameSnapshot: staffMem!.nickname,
      isStealth: false,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await scopeA.createSession({
      id: sess2Id,
      memberId: staffMem!.id,
      nicknameSnapshot: staffMem!.nickname,
      isStealth: false,
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const superMask = DEFAULT_RANK_TIERS.find((t) => t.keyName === 'super')!.mask;
    const token1 = await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantA.id,
        slug: slugA,
        sessionId: sess1Id,
        memberId: staffMem!.id,
        username: staffMem!.username,
        nickname: staffMem!.nickname,
        roleKey: 'super',
        rankWeight: 80,
        permissionsMask: superMask,
        isStealth: false,
        isGuest: false,
      })
    );
    const token2 = await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantA.id,
        slug: slugA,
        sessionId: sess2Id,
        memberId: staffMem!.id,
        username: staffMem!.username,
        nickname: staffMem!.nickname,
        roleKey: 'super',
        rankWeight: 80,
        permissionsMask: superMask,
        isStealth: false,
        isGuest: false,
      })
    );

    // Enable stealth on Session 1
    const stealthRes = await postModAction(
      jsonReq(`https://alsultan.local/api/t/${slugA}/moderation/action`, 'POST', { token: token1 }, {
        action: 'stealth_mode',
        enabled: true,
      }),
      slugCtx({ slug: slugA })
    );
    expect(stealthRes.status).toBe(200);

    // Log out Session 2
    const logoutRes = await postLogout(
      jsonReq(`https://alsultan.local/api/t/${slugA}/auth/logout`, 'POST', { token: token2 }),
      slugCtx({ slug: slugA })
    );
    expect(logoutRes.status).toBe(200);

    // Session 1 must remain stealth, and regular member must NOT see Staff in onlineMembers
    const syncStaffRes = await getSync(
      jsonReq(`https://alsultan.local/api/t/${slugA}/sync`, 'GET', { token: token1 }),
      slugCtx({ slug: slugA })
    );
    expect(syncStaffRes.status).toBe(200);
    const syncStaffJson = (await syncStaffRes.json()) as {
      self: { isStealth: boolean; currentRoomId: number | null };
    };
    expect(syncStaffJson.self.isStealth).toBe(true);
    expect(syncStaffJson.self.currentRoomId).toBe(defaultRoomAId);

    const syncRegRes = await getSync(
      jsonReq(`https://alsultan.local/api/t/${slugA}/sync`, 'GET', { token: regularToken }),
      slugCtx({ slug: slugA })
    );
    expect(syncRegRes.status).toBe(200);
    const syncRegJson = (await syncRegRes.json()) as {
      onlineMembers: Array<{ id: number }>;
    };
    expect(syncRegJson.onlineMembers.some((m) => m.id === staffMem!.id)).toBe(false);

    // 2. Temp room cleanup race in /sync on Tenant B (first /sync on Tenant B runs periodic cleanup)
    const tempRoom = await scopeB.createRoom({
      name: 'مؤقتة_سباق_ت5',
      isTemporary: true,
      isDefault: false,
    });
    const soleOccupant = await scopeB.createMember({
      username: `sole_occ_${runSuffix}`.slice(0, 60),
      nickname: 'ساكن_وحيد',
      rankId: rankMapB.get('member') ?? null,
      currentRoomId: tempRoom!.id,
    });
    // Backdate both lastActivityAt (>60s) and lastSeenAt (>45s) to trigger the race window
    await scopeB.updateRoom(tempRoom!.id, {
      lastActivityAt: new Date(Date.now() - 120_000),
    });
    await db
      .update(tenantMembers)
      .set({ lastSeenAt: new Date(Date.now() - 90_000) })
      .where(and(eq(tenantMembers.tenantId, tenantB.id), eq(tenantMembers.id, soleOccupant!.id)));

    const occSessId = crypto.randomUUID();
    await scopeB.createSession({
      id: occSessId,
      memberId: soleOccupant!.id,
      nicknameSnapshot: soleOccupant!.nickname,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const occToken = await signTenantToken(
      buildTenantPayloadFromRecord({
        tenantId: tenantB.id,
        slug: slugB,
        sessionId: occSessId,
        memberId: soleOccupant!.id,
        username: soleOccupant!.username,
        nickname: soleOccupant!.nickname,
        roleKey: 'member',
        rankWeight: 10,
        permissionsMask: 0n,
        isStealth: false,
        isGuest: false,
      })
    );

    const syncOccRes = await getSync(
      jsonReq(`https://alsultan.local/api/t/${slugB}/sync?roomId=${tempRoom!.id}`, 'GET', { token: occToken }),
      slugCtx({ slug: slugB })
    );
    expect(syncOccRes.status).toBe(200);
    const syncOccJson = (await syncOccRes.json()) as {
      rooms: Array<{ id: number }>;
      activeRoomState: { room: { id: number } | null };
    };
    expect(syncOccJson.rooms.some((r) => r.id === tempRoom!.id)).toBe(true);
    expect(syncOccJson.activeRoomState.room?.id).toBe(tempRoom!.id);
    expect(await scopeB.getRoomById(tempRoom!.id)).not.toBeNull();
  }, 120_000);
});
