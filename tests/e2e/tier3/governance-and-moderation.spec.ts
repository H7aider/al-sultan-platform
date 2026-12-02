import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantGuest,
  apiTenantRegister,
  createPlatformUserViaSuperAdmin,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiPlatformLogin,
  uiTenantMemberLogin,
  uiTenantStaffLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  uniqueId,
} from '../helpers/env';
import { validMediaFixture } from '../helpers/media-fixtures';

test.describe('Tier 3 — Cross-Feature Governance & Moderation Workflows (T3-01..T3-10)', () => {
  test('T3-01: Core Governance Lifecycle (Super Admin -> Owner Admin -> Auto-Mod -> Reveal & Ban -> Support Audit)', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      // 1. Super Admin creates Owner + Support + Tenant A
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const ownerCreds = await createPlatformUserViaSuperAdmin(adminCtx.request, {
        role: 'owner',
      });
      const supportCreds = await createPlatformUserViaSuperAdmin(adminCtx.request, {
        role: 'support',
      });
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request, {
        ownerUserId: ownerCreds.user.id,
      });

      // 2. Owner logs into /platform/owner, enters admin panel, configures Word Filter & Rules
      const ownerPage = await ownerCtx.newPage();
      await uiPlatformLogin(ownerPage, {
        username: ownerCreds.username,
        password: ownerCreds.password,
      });
      await expect(ownerPage.locator('body')).toContainText(tenant.name);

      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);
      await ownerPage.goto(`/c/${tenant.slug}/admin`);
      await expect(ownerPage.getByText(`لوحة إدارة ${tenant.name}`)).toBeVisible();

      const bannedRoot = 'احتيال_مالي_جديد';
      const filterRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
        {
          data: {
            pattern: bannedRoot,
            matchType: 'substring',
            action: 'block',
          },
        }
      );
      expect(filterRes.status()).toBe(201);

      const ruleText = `التزام_ت3_${uniqueId('r')}`;
      const rulesRes = await ownerCtx.request.put(
        `${BASE_URL}/api/t/${tenant.slug}/admin/rules`,
        {
          data: {
            intro: 'قوانين الحوكمة',
            sections: [{ title: 'قسم الحوكمة', items: [ruleText] }],
          },
        }
      );
      expect(rulesRes.status()).toBe(200);

      // 3. Member posts tatweel-obfuscated filtered word -> Auto-mod blocks
      const member = await apiTenantRegister(memCtx.request, tenant.slug, {
        nickname: `مخالف_${uniqueId('m').slice(-5)}`,
      });
      const obfuscatedRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(member.token),
          data: { kind: 'text', content: 'احـتـيـال_مـالـي_جـديـد' },
        }
      );
      expect(obfuscatedRes.status()).toBe(400);

      // 4. Owner reveals aliases and bans member
      const revealRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: { action: 'reveal_nicks', targetMemberId: member.self.memberId },
        }
      );
      expect(revealRes.status()).toBe(200);
      const revealBody = (await revealRes.json()) as { aliases: string[] };
      expect(revealBody.aliases.length).toBeGreaterThanOrEqual(1);

      const banRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'ban_user',
            targetMemberId: member.self.memberId,
            banType: 'account',
            durationMinutes: 60,
            reason: 'مخالفة فلتر الكلمات',
          },
        }
      );
      expect(banRes.status()).toBe(200);

      // 5. Support Staff enters Chat A with badge and verifies audit log
      await apiPlatformLogin(supCtx.request, {
        username: supportCreds.username,
        password: supportCreds.password,
      });
      const supEnter = await apiOverrideEnterTenant(supCtx.request, tenant.id);
      expect(supEnter.result.entryRole).toBe('support');

      const supPage = await supCtx.newPage();
      await supPage.goto(`/c/${tenant.slug}`);
      await expect(supPage.getByTestId('members-list')).toContainText(
        'دعم فني المنصة'
      );

      const auditRes = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/audit-logs?limit=50`
      );
      expect(auditRes.status()).toBe(200);
      const auditData = (await auditRes.json()) as {
        logs: Array<{ action: string }>;
      };
      expect(auditData.logs.some((l) => l.action === 'ban_user')).toBe(true);
      expect(auditData.logs.some((l) => l.action === 'reveal_nicks')).toBe(true);
    } finally {
      await Promise.all([
        adminCtx.close(),
        ownerCtx.close(),
        memCtx.close(),
        supCtx.close(),
      ]);
    }
  });

  test('T3-02: Cross-Tenant Total Isolation on TiDB Cloud (Members, Messages, Bans, Wall, Media, Cookies)', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    const ctxB = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant: tenantA } = await provisionTenantViaSuperAdmin(adminCtx.request);
      const { tenant: tenantB } = await provisionTenantViaSuperAdmin(adminCtx.request);

      const memberA = await apiTenantRegister(ctxA.request, tenantA.slug, {
        nickname: `عضو_أ_${uniqueId('a').slice(-5)}`,
      });
      const guestA = await apiTenantGuest(
        ctxA.request,
        tenantA.slug,
        `زائر_أ_${uniqueId('ga').slice(-5)}`
      );
      const memberB = await apiTenantRegister(ctxB.request, tenantB.slug, {
        nickname: `عضو_ب_${uniqueId('b').slice(-5)}`,
      });

      // Populate Tenant A with message, media, wall post, and ban
      const msgA = `رسالة معزولة أ ${uniqueId('ma')}`;
      await ctxA.request.post(`${BASE_URL}/api/t/${tenantA.slug}/messages`, {
        headers: tenantHeaders(memberA.token),
        data: { kind: 'text', content: msgA },
      });

      const png = validMediaFixture('png', 'secret-a.png');
      const upRes = await ctxA.request.post(`${BASE_URL}/api/t/${tenantA.slug}/media`, {
        headers: tenantHeaders(memberA.token),
        multipart: { file: png, kind: 'chat' },
      });
      expect(upRes.status()).toBe(201);
      const { id: mediaIdA } = (await upRes.json()) as { id: string };

      const wallRes = await ctxA.request.post(
        `${BASE_URL}/api/t/${tenantA.slug}/wall/posts`,
        {
          headers: tenantHeaders(memberA.token),
          data: { content: `حائط أ معزول ${uniqueId('wa')}` },
        }
      );
      expect(wallRes.status()).toBe(201);

      // Ban guestA in Tenant A
      await apiOverrideEnterTenant(adminCtx.request, tenantA.id);
      await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenantA.slug}/moderation/action`,
        {
          data: {
            action: 'ban_user',
            targetMemberId: guestA.self.memberId,
            banType: 'account',
          },
        }
      );

      // Verify Tenant B sync does NOT see Tenant A members or messages
      const syncB = await ctxB.request.get(
        `${BASE_URL}/api/t/${tenantB.slug}/sync?afterMessageId=0`,
        { headers: tenantHeaders(memberB.token) }
      );
      expect(syncB.status()).toBe(200);
      const syncBData = (await syncB.json()) as {
        onlineMembers: Array<{ nickname: string }>;
        messages: Array<{ content: string }>;
      };
      expect(syncBData.onlineMembers.some((m) => m.nickname === memberA.self.nickname)).toBe(false);
      expect(syncBData.messages.some((m) => m.content === msgA)).toBe(false);

      // Tenant A ban does NOT block joining Tenant B
      const guestInB = await apiTenantGuest(
        ctxB.request,
        tenantB.slug,
        guestA.self.nickname
      );
      expect(guestInB.self.memberId).toBeGreaterThan(0);

      // Tenant A token fails on Tenant B API (403)
      const crossApi = await ctxA.request.get(
        `${BASE_URL}/api/t/${tenantB.slug}/sync`,
        { headers: tenantHeaders(memberA.token) }
      );
      expect(crossApi.status()).toBe(403);

      // Tenant B requesting Tenant A's mediaId returns 404
      const crossMedia = await ctxB.request.get(
        `${BASE_URL}/api/t/${tenantB.slug}/media/${mediaIdA}`,
        { headers: tenantHeaders(memberB.token) }
      );
      expect(crossMedia.status()).toBe(404);
    } finally {
      await Promise.all([adminCtx.close(), ctxA.close(), ctxB.close()]);
    }
  });

  test('T3-03: Super Admin Absolute Override vs Owner Controls (Locked Room + Unbannable)', async ({
    browser,
    request,
  }) => {
    const superCtx = await browser.newContext({ baseURL: BASE_URL });
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const testCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
      const ownerCreds = await createPlatformUserViaSuperAdmin(request, {
        role: 'owner',
      });
      const { tenant } = await provisionTenantViaSuperAdmin(request, {
        ownerUserId: ownerCreds.user.id,
      });

      // Owner logs in, enters tenant, creates password-locked room, and bans testMember
      await apiPlatformLogin(ownerCtx.request, {
        username: ownerCreds.username,
        password: ownerCreds.password,
      });
      const ownerEnter = await apiOverrideEnterTenant(ownerCtx.request, tenant.id);
      expect(ownerEnter.result.rankWeight).toBeGreaterThanOrEqual(100);

      const lockedRoomRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms`,
        {
          data: {
            name: `غرفة مقفلة ${uniqueId('lk').slice(-5)}`,
            password: 'SecretOwner#99',
            isTemporary: false,
          },
        }
      );
      expect(lockedRoomRes.status()).toBe(201);
      const { room: lockedRoom } = (await lockedRoomRes.json()) as {
        room: { id: number };
      };

      const testMem = await apiTenantRegister(testCtx.request, tenant.slug);
      const ownerBanRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'ban_user',
            targetMemberId: testMem.self.memberId,
            banType: 'account',
          },
        }
      );
      expect(ownerBanRes.status()).toBe(200);
      const { ban } = (await ownerBanRes.json()) as { ban: { id: number } };

      // Super Admin uses UI override enter button on /platform/super-admin
      const superPage = await superCtx.newPage();
      await uiPlatformLogin(superPage, SEEDED_PLATFORM_USERS.superAdmin);
      const superEnter = await apiOverrideEnterTenant(
        superCtx.request,
        tenant.id,
        { useOverrideEndpoint: true }
      );
      expect(superEnter.result.isPlatformOverride).toBe(true);
      expect(superEnter.result.rankWeight).toBe(999);

      // Super Admin joins password-locked room WITHOUT password
      const joinLocked = await superCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${lockedRoom.id}/join`,
        { data: {} }
      );
      expect(joinLocked.status()).toBe(200);

      // Super Admin overrides Owner's ban
      const unbanRes = await superCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'unban_user', banId: ban.id } }
      );
      expect(unbanRes.status()).toBe(200);

      // Locate Super Admin memberId inside tenant
      const superMeRes = await superCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/auth/me`
      );
      const superMe = (await superMeRes.json()) as { self: { memberId: number } };

      // Owner CANNOT kick or ban Super Admin
      for (const act of ['kick_room', 'kick_global', 'ban_user']) {
        const denied = await ownerCtx.request.post(
          `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
          { data: { action: act, targetMemberId: superMe.self.memberId } }
        );
        expect(denied.status()).toBe(403);
      }
    } finally {
      await Promise.all([superCtx.close(), ownerCtx.close(), testCtx.close()]);
    }
  });

  test('T3-04: Support Staff Assistive Workflow (Badge, Freeze Help, No Delete Tenant, Audit Logged)', async ({
    browser,
  }) => {
    const superCtx = await browser.newContext({ baseURL: BASE_URL });
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(superCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const supCreds = await createPlatformUserViaSuperAdmin(superCtx.request, {
        role: 'support',
      });
      const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(
        superCtx.request
      );

      const supPage = await supCtx.newPage();
      await uiPlatformLogin(supPage, {
        username: supCreds.username,
        password: supCreds.password,
      });
      await expect(supPage).toHaveURL(/\/platform\/support/);

      await apiOverrideEnterTenant(supCtx.request, tenant.id);
      await supPage.goto(`/c/${tenant.slug}`);
      await expect(supPage.getByTestId('members-list')).toContainText(
        'دعم فني المنصة'
      );

      // Support freezes and unfreezes room to assist
      const freezeRes = await supCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${defaultRoomId}/freeze`,
        { data: { isFrozen: true } }
      );
      expect(freezeRes.status()).toBe(200);
      const unfreezeRes = await supCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${defaultRoomId}/freeze`,
        { data: { isFrozen: false } }
      );
      expect(unfreezeRes.status()).toBe(200);

      // Support is strictly blocked from deleting tenant
      const delRes = await supCtx.request.delete(
        `${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`
      );
      expect(delRes.status()).toBe(403);

      // Audit log recorded support actions
      await apiOverrideEnterTenant(superCtx.request, tenant.id);
      const auditRes = await superCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/audit-logs?limit=30`
      );
      expect(auditRes.status()).toBe(200);
      const auditData = (await auditRes.json()) as {
        logs: Array<{ action: string; actorLabel: string }>;
      };
      expect(auditData.logs.length).toBeGreaterThan(0);
    } finally {
      await Promise.all([superCtx.close(), supCtx.close()]);
    }
  });

  test('T3-05: Staff Login Route + Rank Expiry (Promote for 7 Days -> Staff Login -> Kick -> Registry Stats)', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const modCtx = await browser.newContext({ baseURL: BASE_URL });
    const targetCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const staffTitle = `بوابة مشرفي ${uniqueId('st').slice(-5)}`;
      const slPut = await ownerCtx.request.put(
        `${BASE_URL}/api/t/${tenant.slug}/admin/staff-login`,
        {
          data: {
            staffLoginTitle: staffTitle,
            staffLoginSubtitle: 'بوابة موثقة للإدارة',
            staffLoginShowRoster: true,
          },
        }
      );
      expect(slPut.status()).toBe(200);

      const modUser = await apiTenantRegister(request, tenant.slug, {
        nickname: `مرشح_إشراف_${uniqueId('md').slice(-4)}`,
      });
      const targetUser = await apiTenantRegister(targetCtx.request, tenant.slug);

      const ranksRes = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/ranks`
      );
      const ranksData = (await ranksRes.json()) as {
        ranks: Array<{ id: number; keyName: string }>;
      };
      const modRank = ranksData.ranks.find((r) => r.keyName === 'moderator');
      expect(modRank).toBeDefined();

      const promoteRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/moderators`,
        {
          data: {
            memberId: modUser.self.memberId,
            rankId: modRank!.id,
            durationDays: 7,
          },
        }
      );
      expect(promoteRes.status()).toBe(200);

      // Moderator logs in via custom /c/[slug]/staff-login UI
      const modPage = await modCtx.newPage();
      await modPage.goto(`/c/${tenant.slug}/staff-login`);
      await expect(modPage.getByText(staffTitle)).toBeVisible();
      await uiTenantStaffLogin(
        modPage,
        tenant.slug,
        modUser.username,
        modUser.password,
        { destination: 'chat' }
      );

      // Moderator performs a room kick
      const kickRes = await modCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'kick_room',
            targetMemberId: targetUser.self.memberId,
            reason: 'مخالفة اختبارية',
          },
        }
      );
      expect(kickRes.status()).toBe(200);

      // Moderator Registry shows updated action count & 7-day expiry
      const modsRes = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/moderators`
      );
      expect(modsRes.status()).toBe(200);
      const modsData = (await modsRes.json()) as {
        moderators: Array<{
          memberId: number;
          remainingDays: number | null;
          rankExpiresAt: string | null;
          actionCounts: { kicksCount: number; totalActions: number };
        }>;
      };
      const entry = modsData.moderators.find(
        (m) => m.memberId === modUser.self.memberId
      );
      expect(entry).toBeDefined();
      expect(entry!.rankExpiresAt).not.toBeNull();
      expect(entry!.remainingDays).toBeGreaterThanOrEqual(6);
      expect(entry!.actionCounts.kicksCount).toBeGreaterThanOrEqual(1);
    } finally {
      await Promise.all([ownerCtx.close(), modCtx.close(), targetCtx.close()]);
    }
  });

  test('T3-06: VIP Featured Names + Theme Studio + Banner Manager End-to-End', async ({
    browser,
    request,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const viewerCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);
      await apiOverrideEnterTenant(adminCtx.request, tenant.id);

      const vipMember = await apiTenantRegister(request, tenant.slug, {
        nickname: `نجم_مميز_${uniqueId('vp').slice(-4)}`,
      });

      // Upload banner image + create chat_top banner
      const gif = validMediaFixture('gif', 'vip-banner.gif');
      const mediaRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/media`,
        { multipart: { file: gif, kind: 'banner' } }
      );
      expect(mediaRes.status()).toBe(201);
      const { id: bannerMediaId } = (await mediaRes.json()) as { id: string };

      const bannerTitle = `بنر ذهبي ${uniqueId('bn')}`;
      const bannerRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/banners`,
        {
          data: {
            title: bannerTitle,
            placement: 'chat_top',
            mediaId: bannerMediaId,
            isActive: true,
          },
        }
      );
      expect(bannerRes.status()).toBe(201);

      // Set VIP glow & decorated nick
      const decoratedVip = `💎 ${vipMember.self.nickname} 💎`;
      const vipRes = await adminCtx.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/admin/vip-names/${vipMember.self.memberId}`,
        {
          data: {
            isFeaturedVip: true,
            decoratedNick: decoratedVip,
            nickColor: '#ec4899',
          },
        }
      );
      expect(vipRes.status()).toBe(200);

      // Switch Theme via Theme Studio
      const themeRes = await adminCtx.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/admin/theme`,
        { data: { themePreset: 'rose-banoota' } }
      );
      expect(themeRes.status()).toBe(200);

      // Member opens chat and observes theme, banner, and VIP glow in online list + message
      const page = await viewerCtx.newPage();
      await uiTenantMemberLogin(
        page,
        tenant.slug,
        vipMember.username,
        vipMember.password
      );
      await expect(
        page.locator(`[data-tenant-slug="${tenant.slug}"]`)
      ).toHaveAttribute('data-theme-preset', 'rose-banoota');
      await expect(page.getByText(bannerTitle)).toBeVisible();
      await expect(page.getByTestId('members-list')).toContainText(decoratedVip);

      const vipMsg = `رسالة متوهجة ${uniqueId('vm')}`;
      await page.getByTestId('chat-composer-input').fill(vipMsg);
      await page.getByTestId('chat-composer-send').click();
      await expect(page.getByTestId('chat-feed')).toContainText(decoratedVip);
    } finally {
      await Promise.all([adminCtx.close(), viewerCtx.close()]);
    }
  });

  test('T3-07: Temp Room Lifecycle + Move User + Room Kick + Auto-Delete When Empty', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);
      const tempName = `مؤقتة_ت3_${uniqueId('tr').slice(-5)}`;

      const tempRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'create_temp_room', name: tempName } }
      );
      expect(tempRes.status()).toBe(200);
      const { room: tempRoom } = (await tempRes.json()) as {
        room: { id: number; name: string };
      };

      // Move member into temporary room
      const moveRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'move_user',
            targetMemberId: member.self.memberId,
            targetRoomId: tempRoom.id,
          },
        }
      );
      expect(moveRes.status()).toBe(200);

      // Member posts message inside temp room
      const msgRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(member.token),
          data: { roomId: tempRoom.id, kind: 'text', content: 'أهلاً في المؤقتة' },
        }
      );
      expect(msgRes.status()).toBe(201);

      // Owner kicks member from temp room (moves member back to default room)
      const kickRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'kick_room',
            targetMemberId: member.self.memberId,
            roomId: tempRoom.id,
          },
        }
      );
      expect(kickRes.status()).toBe(200);

      // Owner joins & leaves temp room -> room is now empty and auto-deletes
      await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${tempRoom.id}/join`,
        { data: {} }
      );
      const leaveRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${tempRoom.id}/leave`
      );
      expect(leaveRes.status()).toBe(200);
      const leaveBody = (await leaveRes.json()) as { tempRoomDeleted: boolean };
      expect(leaveBody.tempRoomDeleted).toBe(true);

      const roomsList = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/rooms`
      );
      const roomsData = (await roomsList.json()) as {
        rooms: Array<{ id: number }>;
      };
      expect(roomsData.rooms.some((r) => r.id === tempRoom.id)).toBe(false);
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });

  test('T3-08: PM Privacy (nopm) vs Owner Force Open PM', async ({ browser }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    const ctxB = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const sender = await apiTenantRegister(ctxA.request, tenant.slug);
      const target = await apiTenantRegister(ctxB.request, tenant.slug);

      // Target disables private messages (nopm)
      const patchRes = await ctxB.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/auth/profile`,
        {
          headers: tenantHeaders(target.token),
          data: { pmDisabled: true },
        }
      );
      expect(patchRes.status()).toBe(200);

      // Regular member PM is blocked with 403
      const blockedPm = await ctxA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/pm`,
        {
          headers: tenantHeaders(sender.token),
          data: { toMemberId: target.self.memberId, content: 'مرحباً' },
        }
      );
      expect(blockedPm.status()).toBe(403);

      // Owner forces PM open via force_pm
      const forcedContent = `رسالة إدارية إجبارية ${uniqueId('fpm')}`;
      const forceRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'force_pm',
            targetMemberId: target.self.memberId,
            content: forcedContent,
          },
        }
      );
      expect(forceRes.status()).toBe(200);

      const inboxRes = await ctxB.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/pm?afterId=0`,
        { headers: tenantHeaders(target.token) }
      );
      expect(inboxRes.status()).toBe(200);
      const inbox = (await inboxRes.json()) as {
        privateMessages: Array<{ content: string; isForcedOverride: boolean }>;
      };
      expect(
        inbox.privateMessages.some(
          (pm) => pm.content === forcedContent && pm.isForcedOverride
        )
      ).toBe(true);
    } finally {
      await Promise.all([ownerCtx.close(), ctxA.close(), ctxB.close()]);
    }
  });

  test('T3-09: Stealth Entry + Watch User + Reveal Aliases across Nick Changes', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const guest1Ctx = await browser.newContext({ baseURL: BASE_URL });
    const guest2Ctx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);

      const sharedDeviceFp = `shared-fp-${uniqueId('dev')}`;
      const nick1 = `نك_أول_${uniqueId('n1').slice(-4)}`;
      const nick2 = `نك_ثاني_${uniqueId('n2').slice(-4)}`;

      const g1 = await apiTenantGuest(guest1Ctx.request, tenant.slug, nick1, {
        deviceFingerprint: sharedDeviceFp,
      });
      await guest1Ctx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/auth/logout`,
        { headers: tenantHeaders(g1.token, sharedDeviceFp) }
      );
      const g2 = await apiTenantGuest(guest2Ctx.request, tenant.slug, nick2, {
        deviceFingerprint: sharedDeviceFp,
      });

      // Owner enters in Stealth mode (invisible to regular guest's sync)
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id, {
        stealth: true,
        useOverrideEndpoint: true,
      });
      const guestSync = await guest2Ctx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync`,
        { headers: tenantHeaders(g2.token, sharedDeviceFp) }
      );
      const guestSyncData = (await guestSync.json()) as {
        onlineMembers: Array<{ isStealth: boolean; platformBadge: string | null }>;
      };
      expect(
        guestSyncData.onlineMembers.some((m) => m.platformBadge === 'super_admin')
      ).toBe(false);

      // Owner watches user and reveals aliases linked to same device
      const watchRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'watch_user',
            targetMemberId: g2.self.memberId,
            enabled: true,
          },
        }
      );
      expect(watchRes.status()).toBe(200);

      const aliasRes = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/aliases/${g2.self.memberId}`
      );
      expect(aliasRes.status()).toBe(200);
      const aliasData = (await aliasRes.json()) as { aliases: string[] };
      expect(aliasData.aliases).toContain(nick1);
      expect(aliasData.aliases).toContain(nick2);
    } finally {
      await Promise.all([ownerCtx.close(), guest1Ctx.close(), guest2Ctx.close()]);
    }
  });

  test('T3-10: Freeze Room + Broadcast Announcement + Official Warning + Unfreeze', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(
        ownerCtx.request
      );
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const member = await apiTenantRegister(request, tenant.slug);
      const memPage = await memCtx.newPage();
      await uiTenantMemberLogin(
        memPage,
        tenant.slug,
        member.username,
        member.password
      );

      // Owner sends broadcast announcement
      const annText = `إعلان هام للجميع ${uniqueId('ann')}`;
      const annRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'send_announcement',
            message: annText,
            supersOnly: false,
          },
        }
      );
      expect(annRes.status()).toBe(200);
      await expect(memPage.locator('body')).toContainText(annText, {
        timeout: 10_000,
      });

      // Owner freezes default room -> regular member blocked
      const freezeRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: { action: 'freeze_room', roomId: defaultRoomId, isFrozen: true },
        }
      );
      expect(freezeRes.status()).toBe(200);

      const blockedMsg = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(member.token),
          data: { roomId: defaultRoomId, kind: 'text', content: 'رسالة أثناء التجميد' },
        }
      );
      expect(blockedMsg.status()).toBe(403);

      // Owner sends official warning -> visible on member screen
      const warnText = `تحذير إداري رسمي ${uniqueId('wrn')}`;
      const warnRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'official_warn',
            targetMemberId: member.self.memberId,
            message: warnText,
          },
        }
      );
      expect(warnRes.status()).toBe(200);
      await expect(memPage.locator('body')).toContainText(warnText, {
        timeout: 10_000,
      });

      // Owner unfreezes room -> member can send again
      const unfreezeRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: { action: 'freeze_room', roomId: defaultRoomId, isFrozen: false },
        }
      );
      expect(unfreezeRes.status()).toBe(200);

      const allowedMsg = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(member.token),
          data: { roomId: defaultRoomId, kind: 'text', content: 'عادت الدردشة' },
        }
      );
      expect(allowedMsg.status()).toBe(201);
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });
});
