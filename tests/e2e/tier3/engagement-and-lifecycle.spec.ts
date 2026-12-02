import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantLogin,
  apiTenantRegister,
  createPlatformUserViaSuperAdmin,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiTenantGuestLogin,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  uniqueId,
} from '../helpers/env';
import { assertRtlAndNoOverflow } from '../helpers/rtl';

test.describe('Tier 3 — Engagement, Multi-Chat, Lifecycle & Responsive Parity (T3-19..T3-25)', () => {
  test('T3-19: Room Manager Likes Gate + Member Likes Unlock Room Entry', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    const ctxB = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const roomRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/rooms`,
        {
          data: {
            name: `غرفة اللايكات ${uniqueId('lk').slice(-4)}`,
            minLikes: 1,
            maxUsers: 50,
          },
        }
      );
      expect(roomRes.status()).toBe(201);
      const { room } = (await roomRes.json()) as { room: { id: number } };

      const memA = await apiTenantRegister(ctxA.request, tenant.slug);
      const memB = await apiTenantRegister(ctxB.request, tenant.slug);

      // Member B has 0 likes -> blocked
      const blockedJoin = await ctxB.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
        { headers: tenantHeaders(memB.token), data: {} }
      );
      expect(blockedJoin.status()).toBe(403);

      // Member A likes Member B
      const likeRes = await ctxA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/like`,
        {
          headers: tenantHeaders(memA.token),
          data: { targetMemberId: memB.self.memberId },
        }
      );
      expect(likeRes.status()).toBe(200);

      // Member B (now 1 like) successfully joins room
      const allowedJoin = await ctxB.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
        { headers: tenantHeaders(memB.token), data: {} }
      );
      expect(allowedJoin.status()).toBe(200);
    } finally {
      await Promise.all([ownerCtx.close(), ctxA.close(), ctxB.close()]);
    }
  });

  test('T3-20: Room Mic Stage + Owner Mic Moderation (Mute & Pull Mic)', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const speaker = await apiTenantRegister(request, tenant.slug, {
        nickname: `متحدث_ت3_${uniqueId('sp').slice(-4)}`,
      });

      const ownerPage = await ownerCtx.newPage();
      const memPage = await memCtx.newPage();
      await ownerPage.goto(`/c/${tenant.slug}`);
      await uiTenantMemberLogin(
        memPage,
        tenant.slug,
        speaker.username,
        speaker.password
      );

      await memPage.getByTestId('mic-slot-0').locator('button').first().click();
      await expect(ownerPage.getByTestId('mic-slot-0')).toContainText(
        speaker.self.nickname,
        { timeout: 10_000 }
      );

      // Owner mutes mic 0
      await ownerPage
        .getByTestId('mic-slot-0')
        .locator('button[title="كتم المايك"]')
        .click();
      await expect(ownerPage.getByTestId('mic-slot-0')).toContainText('مكتوم', {
        timeout: 10_000,
      });

      // Owner pulls mic 0 -> slot clears in both views
      await ownerPage
        .getByTestId('mic-slot-0')
        .locator('button[title="سحب المايك"]')
        .click();
      await expect(memPage.getByTestId('mic-slot-0')).toContainText('مايك 1', {
        timeout: 10_000,
      });
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });

  test('T3-21: Rules Builder + Public Rules Route + White-Label Guest Onboarding', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const guestCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const ruleClause = `الالتزام بالذوق العام ${uniqueId('rc')}`;
      const putRes = await ownerCtx.request.put(
        `${BASE_URL}/api/t/${tenant.slug}/admin/rules`,
        {
          data: {
            intro: 'قوانين شاملة للجميع',
            sections: [{ title: 'قوانين الزوار', items: [ruleClause] }],
          },
        }
      );
      expect(putRes.status()).toBe(200);

      const guestPage = await guestCtx.newPage();
      await guestPage.goto(`/c/${tenant.slug}`);
      await guestPage
        .locator(`a[href="/c/${tenant.slug}/rules"]`)
        .first()
        .click();
      await guestPage.waitForURL(new RegExp(`/c/${tenant.slug}/rules`));
      await expect(guestPage.getByText(ruleClause)).toBeVisible();

      // Zero parent platform leak on rules page
      expect(
        await guestPage.locator('a[href^="/platform"], a[href="/"]').count()
      ).toBe(0);

      // Guest returns and logs in
      const guestNick = `زائر_قوانين_${uniqueId('gq').slice(-4)}`;
      await uiTenantGuestLogin(guestPage, tenant.slug, guestNick);
      await expect(guestPage.getByTestId('members-list')).toContainText(guestNick);
    } finally {
      await Promise.all([ownerCtx.close(), guestCtx.close()]);
    }
  });

  test('T3-22: Lucky Wheel Daily Points + Live Poll Voting & Persistence', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const member = await apiTenantRegister(request, tenant.slug);

      // Member spins Lucky Wheel
      const spinRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/wheel`,
        { headers: tenantHeaders(member.token) }
      );
      expect([200, 201]).toContain(spinRes.status());
      const spinBody = (await spinRes.json()) as {
        rewardPoints: number;
        newPoints: number;
      };
      expect(spinBody.rewardPoints).toBeGreaterThan(0);

      // Owner creates Live Room Poll
      const pollTitle = `استطلاع ${uniqueId('pl')}`;
      const pollRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/polls`,
        {
          data: {
            title: pollTitle,
            options: ['ممتاز', 'جيد جداً', 'مقبول'],
          },
        }
      );
      expect([200, 201]).toContain(pollRes.status());
      const { event: pollEvent } = (await pollRes.json()) as {
        event: { id: number };
      };

      const voteRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/polls/${pollEvent.id}/vote`,
        {
          headers: tenantHeaders(member.token),
          data: { optionIndex: 0 },
        }
      );
      expect(voteRes.status()).toBe(200);

      const memPage = await memCtx.newPage();
      await uiTenantMemberLogin(
        memPage,
        tenant.slug,
        member.username,
        member.password
      );
      await memPage.getByRole('button', { name: 'الفعاليات' }).first().click();
      await expect(memPage.getByText(pollTitle)).toBeVisible({ timeout: 10_000 });
      await expect(memPage.getByText('100%')).toBeVisible();

      const meRes = await memCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/auth/me`,
        { headers: tenantHeaders(member.token) }
      );
      const meData = (await meRes.json()) as { self: { points: number } };
      expect(meData.self.points).toBeGreaterThanOrEqual(spinBody.newPoints);
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });

  test('T3-23: Owner Multi-Chat Isolation (Owner owns chat-1 & chat-2; changes in chat-1 do not leak to chat-2)', async ({
    browser,
  }) => {
    const superCtx = await browser.newContext({ baseURL: BASE_URL });
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(superCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const ownerCreds = await createPlatformUserViaSuperAdmin(superCtx.request, {
        role: 'owner',
      });
      const { tenant: chat1 } = await provisionTenantViaSuperAdmin(
        superCtx.request,
        { ownerUserId: ownerCreds.user.id, themePreset: 'royal-dark' }
      );
      const { tenant: chat2 } = await provisionTenantViaSuperAdmin(
        superCtx.request,
        { ownerUserId: ownerCreds.user.id, themePreset: 'royal-dark' }
      );

      await apiPlatformLogin(ownerCtx.request, {
        username: ownerCreds.username,
        password: ownerCreds.password,
      });

      // Mutate chat-1 only: theme, word filter, ban
      expect(
        (
          await ownerCtx.request.patch(
            `${BASE_URL}/api/t/${chat1.slug}/admin/theme`,
            { data: { themePreset: 'rose-banoota' } }
          )
        ).status()
      ).toBe(200);

      const uniqueFilter = `كلمة_خاصة_${uniqueId('c1')}`;
      expect(
        (
          await ownerCtx.request.post(
            `${BASE_URL}/api/t/${chat1.slug}/admin/word-filters`,
            {
              data: {
                pattern: uniqueFilter,
                matchType: 'substring',
                action: 'block',
              },
            }
          )
        ).status()
      ).toBe(201);

      expect(
        (
          await ownerCtx.request.post(
            `${BASE_URL}/api/t/${chat1.slug}/admin/bans`,
            {
              data: {
                banType: 'account',
                targetUsername: 'banned_in_chat1_only',
                reason: 'حظر في الشات الأول فقط',
              },
            }
          )
        ).status()
      ).toBe(201);

      // Verify chat-2 theme, word filters, and bans remain completely unaffected
      const c2Theme = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${chat2.slug}/admin/theme`
      );
      expect(c2Theme.status()).toBe(200);
      const c2ThemeBody = (await c2Theme.json()) as {
        theme: { themePreset: string };
      };
      expect(c2ThemeBody.theme.themePreset).toBe('royal-dark');

      const c2Filters = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${chat2.slug}/admin/word-filters`
      );
      const c2FiltersBody = (await c2Filters.json()) as {
        filters: Array<{ pattern: string }>;
      };
      expect(
        c2FiltersBody.filters.some((f) => f.pattern === uniqueFilter)
      ).toBe(false);

      const c2Bans = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${chat2.slug}/admin/bans`
      );
      const c2BansBody = (await c2Bans.json()) as {
        bans: Array<{ targetUsernameNormalized: string | null }>;
      };
      expect(
        c2BansBody.bans.some(
          (b) => b.targetUsernameNormalized === 'banned_in_chat1_only'
        )
      ).toBe(false);
    } finally {
      await Promise.all([superCtx.close(), ownerCtx.close()]);
    }
  });

  test('T3-24: Guest -> Register Upgrade + Like/Rating History Persistence Across Re-Login', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const userCtx = await browser.newContext({ baseURL: BASE_URL });
    const peerCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);
      const peer = await apiTenantRegister(peerCtx.request, tenant.slug);

      // 1. User visits as Guest first
      const userPage = await userCtx.newPage();
      await uiTenantGuestLogin(
        userPage,
        tenant.slug,
        `زائر_ترقية_${uniqueId('ug').slice(-4)}`
      );
      await userPage.locator('button[title="تسجيل الخروج"]').click();
      await userPage.getByTestId('tab-register').waitFor({ state: 'visible' });

      // 2. User registers permanent member account
      const reg = await apiTenantRegister(userCtx.request, tenant.slug, {
        nickname: `عضو_دائم_${uniqueId('rg').slice(-4)}`,
      });

      // 3. Peer likes & rates the newly registered member
      expect(
        (
          await peerCtx.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/moderation/like`,
            {
              headers: tenantHeaders(peer.token),
              data: { targetMemberId: reg.self.memberId },
            }
          )
        ).status()
      ).toBe(200);
      expect(
        (
          await peerCtx.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/ratings`,
            {
              headers: tenantHeaders(peer.token),
              data: {
                targetMemberId: reg.self.memberId,
                stars: 5,
                review: 'ترقية رائعة',
              },
            }
          )
        ).status()
      ).toBe(201);

      // 4. Logout & re-login via Member tab -> retains like & rating history
      const relog = await apiTenantLogin(userCtx.request, tenant.slug, {
        username: reg.username,
        password: reg.password,
      });
      expect(relog.self.likesCount).toBeGreaterThanOrEqual(1);

      const ratingsRes = await userCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/ratings?targetMemberId=${reg.self.memberId}`,
        { headers: tenantHeaders(relog.token) }
      );
      const rBody = (await ratingsRes.json()) as { average: number; count: number };
      expect(rBody.average).toBe(5);
      expect(rBody.count).toBe(1);
    } finally {
      await Promise.all([adminCtx.close(), userCtx.close(), peerCtx.close()]);
    }
  });

  test('T3-25: Desktop 3-Column (1440x900) + Mobile Bottom-Nav (390x844) Parity Without Data Loss', async ({
    browser,
    request,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const desktopCtx = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'ar-SA',
      viewport: { width: 1440, height: 900 },
    });
    const mobileCtx = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'ar-SA',
      viewport: { width: 390, height: 844 },
    });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);
      const member = await apiTenantRegister(request, tenant.slug);

      // Desktop 1440x900
      const deskPage = await desktopCtx.newPage();
      await uiTenantMemberLogin(
        deskPage,
        tenant.slug,
        member.username,
        member.password
      );
      await assertRtlAndNoOverflow(deskPage);
      await expect(deskPage.getByTestId('members-list')).toBeVisible();
      await expect(deskPage.getByTestId('chat-feed')).toBeVisible();
      await expect(deskPage.getByText(/غرف الشات/)).toBeVisible();

      const sharedMsg = `رسالة توحد المنظورين ${uniqueId('dp')}`;
      await deskPage.getByTestId('chat-composer-input').fill(sharedMsg);
      await deskPage.getByTestId('chat-composer-send').click();
      await expect(deskPage.getByTestId('chat-feed')).toContainText(sharedMsg);

      // Mobile 390x844 same user session
      const mobPage = await mobileCtx.newPage();
      await uiTenantMemberLogin(
        mobPage,
        tenant.slug,
        member.username,
        member.password
      );
      await expect(mobPage.getByTestId('chat-feed')).toContainText(sharedMsg);

      const nav = mobPage.locator('nav[aria-label="التنقل السفلي"]');
      await expect(nav).toBeVisible();
      await assertRtlAndNoOverflow(mobPage, {
        navSelector: 'nav[aria-label="التنقل السفلي"] button',
      });

      // Cycle mobile bottom-nav tabs cleanly
      await nav.getByRole('button', { name: 'المتواجدين' }).click();
      await expect(mobPage.getByTestId('members-list')).toBeVisible();

      await nav.getByRole('button', { name: 'الغرف' }).click();
      await expect(mobPage.getByText('الغرفة العامة').first()).toBeVisible();

      await nav.getByRole('button', { name: 'الحائط' }).click();
      await expect(
        mobPage.locator('main').getByText(/الحائط/).first()
      ).toBeVisible();

      await nav.getByRole('button', { name: 'الفعاليات' }).click();
      await expect(
        mobPage.locator('main').getByText(/الفعاليات/).first()
      ).toBeVisible();

      await nav.getByRole('button', { name: 'الضبط' }).click();
      await expect(mobPage.getByText('إعدادات الحساب والخصوصية')).toBeVisible();
      await mobPage.getByRole('button', { name: 'الدردشة' }).click();
    } finally {
      await Promise.all([
        adminCtx.close(),
        desktopCtx.close(),
        mobileCtx.close(),
      ]);
    }
  });
});
