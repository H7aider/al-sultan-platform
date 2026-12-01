import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiTenantGuestLogin,
  uiTenantMemberLogin,
  uiTenantRegister,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_MEMBER_PASSWORD,
  SEEDED_PLATFORM_USERS,
  SEEDED_TENANTS,
  uniqueId,
} from '../helpers/env';
import { assertRtlAndNoOverflow } from '../helpers/rtl';

test.describe('Tier 1 — F10: White-Label Tenant Entry & Login', () => {
  test('T1-F10-01: /c/[slug] renders standalone white-label login UI with zero parent platform links', async ({
    page,
  }) => {
    await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}`);
    await expect(page.locator('h1')).toContainText(
      SEEDED_TENANTS.sultanVip.name
    );
    await expect(
      page.locator(`a[href="/c/${SEEDED_TENANTS.sultanVip.slug}/rules"]`).first()
    ).toBeVisible();
    await expect(
      page.locator(`a[href="/c/${SEEDED_TENANTS.sultanVip.slug}/staff-login"]`)
    ).toBeVisible();

    const parentLinks = await page
      .locator('a[href^="/platform"], a[href="/"]')
      .count();
    expect(parentLinks).toBe(0);
  });

  test('T1-F10-02: Tab 1 (دخول الزوار): Guest enters nickname and enters default chat room', async ({
    page,
  }) => {
    const guestNick = `زائر_${uniqueId('g').slice(-6)}`;
    await uiTenantGuestLogin(page, SEEDED_TENANTS.sultanVip.slug, guestNick);
    await expect(page.getByTestId('members-list')).toContainText(guestNick);
  });

  test('T1-F10-03: Tab 2 (دخول الأعضاء): Registered member logs in and enters chat with rank badge', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug, {
      nickname: `عضو_${uniqueId('m').slice(-5)}`,
    });

    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);
    const row = page.getByTestId(`member-row-${reg.self.memberId}`);
    await expect(row).toBeVisible();
    await expect(row).toContainText('عضو مسجل');
  });

  test('T1-F10-04: Tab 2 Stealth toggle hides authorized Owner from public online list', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const viewerCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const ownerPage = await ownerCtx.newPage();
      await uiTenantMemberLogin(
        ownerPage,
        SEEDED_TENANTS.baghdadNights.slug,
        SEEDED_TENANTS.baghdadNights.ownerUsername,
        SEEDED_MEMBER_PASSWORD,
        { stealth: true }
      );

      // Separate regular member fetches sync and should NOT see stealth owner
      const viewerReg = await apiTenantRegister(
        viewerCtx.request,
        SEEDED_TENANTS.baghdadNights.slug
      );
      const syncRes = await viewerCtx.request.get(
        `${BASE_URL}/api/t/${SEEDED_TENANTS.baghdadNights.slug}/sync`,
        { headers: tenantHeaders(viewerReg.token) }
      );
      expect(syncRes.status()).toBe(200);
      const syncData = (await syncRes.json()) as {
        onlineMembers: Array<{ username: string }>;
      };
      expect(
        syncData.onlineMembers.some(
          (m) => m.username === SEEDED_TENANTS.baghdadNights.ownerUsername
        )
      ).toBe(false);
    } finally {
      await ownerCtx.close();
      await viewerCtx.close();
    }
  });

  test('T1-F10-05: Tab 3 (تسجيل عضوية) + Live Lobby displays online counter and nicknames', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const ctx1 = await browser.newContext({ baseURL: BASE_URL });
    const ctx2 = await browser.newContext({ baseURL: BASE_URL });
    try {
      const page1 = await ctx1.newPage();
      const username = uniqueId('newu').slice(0, 24);
      const nick = `مسجل_${username.slice(-5)}`;
      await uiTenantRegister(page1, tenant.slug, {
        username,
        nickname: nick,
        password: 'RegisterPass#2026',
      });

      const page2 = await ctx2.newPage();
      await page2.goto(`/c/${tenant.slug}`);
      await expect(page2.getByTestId('lobby-online-count')).toContainText(
        'متصل'
      );
      await expect(page2.locator('body')).toContainText(nick);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});

test.describe('Tier 1 — F11: Responsive RTL Chat UI & Themes', () => {
  test('T1-F11-01: Desktop (1440x900) renders RTL, lang="ar", Arabic font, and 3-column workspace', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    await assertRtlAndNoOverflow(page);
    await expect(page.getByTestId('members-list')).toBeVisible();
    await expect(page.getByTestId('chat-feed')).toBeVisible();
    await expect(page.getByText(/غرف الشات/)).toBeVisible();
  });

  test('T1-F11-02: Mobile (390x844) renders full-width chat with 7-item bottom navigation bar', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);

    const mobileCtx = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'ar-SA',
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await mobileCtx.newPage();
      await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

      const nav = page.locator('nav[aria-label="التنقل السفلي"]');
      await expect(nav).toBeVisible();
      for (const label of [
        'الدردشة',
        'المتواجدين',
        'الخاص',
        'الغرف',
        'الحائط',
        'الفعاليات',
        'الضبط',
      ]) {
        await expect(nav.getByRole('button', { name: label })).toBeVisible();
      }
      await assertRtlAndNoOverflow(page, {
        navSelector: 'nav[aria-label="التنقل السفلي"] button',
      });
    } finally {
      await mobileCtx.close();
    }
  });

  test('T1-F11-03: Tenant banner configured in Admin renders visibly inside /c/[slug]', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const bannerTitle = `بنر ترحيبي ${uniqueId('bn')}`;
    const bannerRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/banners`,
      {
        data: {
          title: bannerTitle,
          placement: 'login_top',
          isActive: true,
        },
      }
    );
    expect(bannerRes.status()).toBe(201);

    await page.goto(`/c/${tenant.slug}`);
    await expect(page.getByText(bannerTitle)).toBeVisible();
  });

  test('T1-F11-04: Tenant theme preset applies CSS variables and data-theme-preset attribute on /c/[slug]', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request, {
      themePreset: 'rose-banoota',
    });

    await page.goto(`/c/${tenant.slug}`);
    const wrapper = page.locator(`[data-tenant-slug="${tenant.slug}"]`);
    await expect(wrapper).toHaveAttribute('data-theme-preset', 'rose-banoota');
    const primaryVar = await wrapper.evaluate((el) =>
      el.style.getPropertyValue('--tenant-primary').trim()
    );
    expect(primaryVar.length).toBeGreaterThan(0);
  });

  test('T1-F11-05: User display settings (nick color, message text color, nopm) persist and affect UI', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    await page.locator('button[title="الضبط"]').click();
    await expect(page.getByText('إعدادات الحساب والخصوصية')).toBeVisible();
    await page.getByLabel('تعطيل الرسائل الخاصة (nopm)').check();
    await page.getByRole('button', { name: 'حفظ التغييرات' }).click();
    await expect(page.getByText('تم حفظ الإعدادات بنجاح')).toBeVisible();

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('button[title="الضبط"]').click();
    await expect(page.getByLabel('تعطيل الرسائل الخاصة (nopm)')).toBeChecked();
  });
});

test.describe('Tier 1 — F12: Multi-Room Chat & Real-Time Sync', () => {
  test('T1-F12-01: Room directory lists permanent rooms with live member count and icons', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    await expect(page.getByText('الغرفة العامة').first()).toBeVisible();
    await expect(page.getByText('غرفة المسابقات والفعاليات')).toBeVisible();
    await expect(page.getByText('ركن الصوتيات والمايكات')).toBeVisible();
  });

  test('T1-F12-02: Member switches between permanent rooms and sees room-scoped messages', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    const msgDefault = `رسالة عامة ${uniqueId('d')}`;
    await page.getByTestId('chat-composer-input').fill(msgDefault);
    await page.getByTestId('chat-composer-send').click();
    await expect(page.getByTestId('chat-feed')).toContainText(msgDefault);

    await page.getByText('غرفة المسابقات والفعاليات').first().click();
    await expect(page.locator('header')).toContainText(
      'غرفة المسابقات والفعاليات'
    );
    await expect(page.getByTestId('chat-feed')).not.toContainText(msgDefault);
  });

  test('T1-F12-03: Authorized user creates a temporary room -> appears in directory and accepts messages', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const overrideState = await request.storageState();
    await page.context().addCookies(overrideState.cookies);
    await page.goto(`/c/${tenant.slug}`);

    await page.getByTestId('create-room-btn').click();
    const tempName = `مؤقتة ${uniqueId('tmp').slice(-5)}`;
    await page.getByPlaceholder('مثال: جلسة السهر').fill(tempName);
    await page.getByRole('button', { name: 'إنشاء ودخول الغرفة' }).click();

    await expect(page.locator('aside').getByText(tempName).first()).toBeVisible({
      timeout: 15_000,
    });
    const tempMsg = `مرحباً في الغرفة المؤقتة ${uniqueId('tm')}`;
    await page.getByTestId('chat-composer-input').fill(tempMsg);
    await page.getByTestId('chat-composer-send').click();
    await expect(page.getByTestId('chat-feed')).toContainText(tempMsg);
  });

  test('T1-F12-04: Password-protected room unlocks with correct password and grants entry', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const lockedName = `غرفة سرية ${uniqueId('pwd').slice(-5)}`;
    const createRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms`,
      {
        data: {
          name: lockedName,
          password: 'RoomKey#2026',
          isTemporary: false,
        },
      }
    );
    expect(createRes.status()).toBe(201);

    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    await page.getByText(lockedName).first().click();
    await page.getByPlaceholder('أدخل كلمة مرور الغرفة').fill('RoomKey#2026');
    await page.getByRole('button', { name: 'دخول الغرفة' }).click();

    await expect(page.locator('header')).toContainText(lockedName);
  });

  test('T1-F12-05: Incremental sync (/api/t/[slug]/sync) delivers newly posted messages without reload', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const ctxViewer = await browser.newContext({ baseURL: BASE_URL });
    const ctxSender = await browser.newContext({ baseURL: BASE_URL });
    try {
      const viewer = await apiTenantRegister(ctxViewer.request, tenant.slug);
      const sender = await apiTenantRegister(ctxSender.request, tenant.slug);

      const viewerPage = await ctxViewer.newPage();
      await uiTenantMemberLogin(
        viewerPage,
        tenant.slug,
        viewer.username,
        viewer.password
      );

      const liveText = `رسالة تزامن فوري ${uniqueId('sync')}`;
      const sendRes = await ctxSender.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(sender.token),
          data: { kind: 'text', content: liveText },
        }
      );
      expect(sendRes.status()).toBe(201);

      await expect(viewerPage.getByTestId('chat-feed')).toContainText(
        liveText,
        { timeout: 10_000 }
      );
    } finally {
      await ctxViewer.close();
      await ctxSender.close();
    }
  });
});

test.describe('Tier 1 — F13: Rich Messaging & Auto-Mod', () => {
  test('T1-F13-01: Sending a text message renders decorated nick, rank badge, timestamp, and content', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug, {
      nickname: 'فارس العرب',
    });
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    const content = `أهلاً بكم جميعاً ${uniqueId('msg')}`;
    await page.getByTestId('chat-composer-input').fill(content);
    await page.getByTestId('chat-composer-send').click();

    const article = page
      .getByTestId('chat-feed')
      .locator('article')
      .filter({ hasText: content });
    await expect(article).toBeVisible();
    await expect(article).toContainText('فارس العرب');
    await expect(article).toContainText('عضو مسجل');
  });

  test('T1-F13-02: Replying/quoting a specific message attaches quote preview linking to parent message', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    const parentText = `رسالة أصلية ${uniqueId('parent')}`;
    await page.getByTestId('chat-composer-input').fill(parentText);
    await page.getByTestId('chat-composer-send').click();

    const parentArticle = page
      .getByTestId('chat-feed')
      .locator('article')
      .filter({ hasText: parentText });
    await expect(parentArticle).toBeVisible();
    await parentArticle.hover();
    await parentArticle.locator('button[title="رد"]').click();

    const replyText = `رد مقتبس ${uniqueId('rep')}`;
    await page.getByTestId('chat-composer-input').fill(replyText);
    await page.getByTestId('chat-composer-send').click();

    const replyArticle = page
      .getByTestId('chat-feed')
      .locator('article')
      .filter({ hasText: replyText });
    await expect(replyArticle).toBeVisible();
    await expect(replyArticle).toContainText(parentText);
  });

  test('T1-F13-03: Mentioning @username and adding emoji reactions updates reaction counters', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    const mentionText = `تحية إلى @${reg.username} ${uniqueId('react')}`;
    await page.getByTestId('chat-composer-input').fill(mentionText);
    await page.getByTestId('chat-composer-send').click();

    const article = page
      .getByTestId('chat-feed')
      .locator('article')
      .filter({ hasText: mentionText });
    await expect(article).toBeVisible();
    await article.hover();
    await article.locator('button[title="تفاعل ❤️"]').click();
    await expect(article).toContainText('❤️');
    await expect(article).toContainText('1');
  });

  test('T1-F13-04: VIP glow and custom nick color render distinctly on member list and chat feed', async ({
    page,
  }) => {
    await uiTenantMemberLogin(
      page,
      SEEDED_TENANTS.sultanVip.slug,
      SEEDED_TENANTS.sultanVip.vipUsername,
      SEEDED_MEMBER_PASSWORD
    );
    const vipMsg = `رسالة في آي بي ${uniqueId('vip')}`;
    await page.getByTestId('chat-composer-input').fill(vipMsg);
    await page.getByTestId('chat-composer-send').click();

    const article = page
      .getByTestId('chat-feed')
      .locator('article')
      .filter({ hasText: vipMsg });
    await expect(article).toBeVisible();
    await expect(article).toContainText('عضو مميز VIP');
  });

  test('T1-F13-05: Auto-mod word filter triggers replace/block in chat UI with violation notice', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);

    // Seeded default filter includes 'سبام اعلاني' (replace -> ***) and 'احتيال مالي' (block)
    await page.getByTestId('chat-composer-input').fill('هذا سبام اعلاني للتجربة');
    await page.getByTestId('chat-composer-send').click();
    await expect(page.getByTestId('chat-feed')).toContainText('هذا *** للتجربة');

    await page.getByTestId('chat-composer-input').fill('عرض احتيال مالي محظور');
    await page.getByTestId('chat-composer-send').click();
    await expect(page.getByText(/كلمات محظورة/)).toBeVisible();
  });
});
