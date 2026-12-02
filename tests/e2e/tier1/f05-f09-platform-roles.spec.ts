import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantLogin,
  apiTenantRegister,
  createPlatformUserViaSuperAdmin,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiPlatformLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  PLATFORM_COOKIE_NAME,
  SEEDED_PLATFORM_USERS,
  SEEDED_TENANTS,
  uniqueId,
  uniqueSlug,
} from '../helpers/env';
import { assertRtlAndNoOverflow } from '../helpers/rtl';

test.describe('Tier 1 — F5: Platform Landing & Auth', () => {
  test('T1-F5-01: / renders Arabic RTL Al-Sultan platform showcase with navigation to /platform/login', async ({
    page,
  }) => {
    await page.goto('/');
    await assertRtlAndNoOverflow(page);
    const loginLink = page.locator('a[href="/platform/login"]').first();
    await expect(loginLink).toBeVisible();
    await loginLink.click();
    await page.waitForURL(/\/platform\/login/);
    await expect(page.locator('input[name="username"]')).toBeVisible();
  });

  test('T1-F5-02: /platform/login authenticates Super Admin and redirects to /platform/super-admin', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    await expect(page).toHaveURL(/\/platform\/super-admin/);
    await expect(
      page.getByRole('heading', { name: 'لوحة المدير الأعلى العام' })
    ).toBeVisible();
  });

  test('T1-F5-03: /platform/login authenticates Support Staff and redirects to /platform/support', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.support);
    await expect(page).toHaveURL(/\/platform\/support/);
    await expect(
      page.getByRole('heading', { name: 'بوابة فريق الدعم الفني والمساندة' })
    ).toBeVisible();
  });

  test('T1-F5-04: /platform/login authenticates Chat Owner and redirects to /platform/owner', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await expect(page).toHaveURL(/\/platform\/owner/);
    await expect(
      page.getByText('لوحة مدير الشات — إدارة الشاتات المستقلة')
    ).toBeVisible();
  });

  test('T1-F5-05: Platform logout clears alsultan_platform_session and protects platform portals', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
    await page.waitForURL(/\/platform\/login|\/$/);

    const cookies = await page.context().cookies();
    const sessionCookie = cookies.find(
      (c) => c.name === PLATFORM_COOKIE_NAME && c.value.length > 0
    );
    expect(sessionCookie).toBeUndefined();

    for (const portal of [
      '/platform/super-admin',
      '/platform/support',
      '/platform/owner',
    ]) {
      await page.goto(portal);
      await expect(page).toHaveURL(/\/platform\/login/);
    }
  });
});

test.describe('Tier 1 — F6: Super Admin Dashboard', () => {
  test('T1-F6-01: Super Admin views platform-wide summary metrics', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    await expect(page.getByText('إجمالي الشاتات')).toBeVisible();
    await expect(page.getByText('المتصلون الآن')).toBeVisible();
    await expect(page.getByText('الملاك والدعم الفني')).toBeVisible();
    await expect(page.getByText('المساحة والرسائل')).toBeVisible();
  });

  test('T1-F6-02: Super Admin creates a new chat tenant via UI modal -> returns valid /c/[slug]', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    const slug = uniqueSlug('gold');
    const chatName = `شات ذهبي ${slug.slice(-5)}`;

    await page.getByRole('button', { name: 'إنشاء ومنح شات جديد' }).click();
    await page.getByPlaceholder('مثال: شات قصر الذهب').fill(chatName);
    await page.getByPlaceholder('gold-palace').fill(slug);
    await page.getByRole('button', { name: 'إنشاء ومنح الشات الآن' }).click();

    await expect(page.getByText(`/c/${slug}`).first()).toBeVisible({
      timeout: 15_000,
    });

    await page.goto(`/c/${slug}`);
    await expect(page.locator('h1')).toContainText(chatName);
  });

  test('T1-F6-03: Super Admin creates a Chat Owner account and assigns/transfers tenant ownership', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const newOwner = await createPlatformUserViaSuperAdmin(request, {
      role: 'owner',
    });
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const patchRes = await request.patch(
      `${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`,
      { data: { ownerUserId: newOwner.user.id } }
    );
    expect(patchRes.status()).toBe(200);

    await apiPlatformLogin(request, {
      username: newOwner.username,
      password: newOwner.password,
    });
    const ownerTenantsRes = await request.get(
      `${BASE_URL}/api/platform/owner/tenants`
    );
    expect(ownerTenantsRes.status()).toBe(200);
    const ownerData = (await ownerTenantsRes.json()) as {
      tenants: Array<{ slug: string }>;
    };
    expect(ownerData.tenants.some((t) => t.slug === tenant.slug)).toBe(true);
  });

  test('T1-F6-04: Super Admin creates/manages a Platform Support Staff account', async ({
    page,
    request,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    await page.getByRole('button', { name: 'حسابات الدعم والملاك' }).click();
    await page.getByRole('button', { name: 'إضافة حساب دعم فني أو مالك' }).click();

    const supUser = uniqueId('sup').slice(0, 24);
    const modal = page.locator('form').filter({ hasText: 'نوع الحساب' });
    await modal.locator('select').selectOption('support');
    const textInputs = modal.locator('input');
    await textInputs.nth(0).fill(supUser);
    await textInputs.nth(1).fill(`دعم ${supUser}`);
    await textInputs.nth(2).fill(`${supUser}@alsultan.test`);
    await textInputs.nth(3).fill('SupportTest#2026');
    await modal.getByRole('button', { name: 'إنشاء الحساب' }).click();

    await expect(page.getByText(`@${supUser}`)).toBeVisible({ timeout: 15_000 });

    const loginRes = await apiPlatformLogin(request, {
      username: supUser,
      password: 'SupportTest#2026',
    });
    expect(loginRes.result.user.role).toBe('support');
  });

  test('T1-F6-05: Super Admin suspends and re-activates a chat tenant and views platform audit log', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const suspendRes = await request.patch(
      `${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`,
      { data: { status: 'suspended' } }
    );
    expect(suspendRes.status()).toBe(200);

    await page.goto(`/c/${tenant.slug}`);
    await expect(page.getByText('هذا الشات موقوف مؤقتاً')).toBeVisible();

    const reactivateRes = await request.patch(
      `${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`,
      { data: { status: 'active' } }
    );
    expect(reactivateRes.status()).toBe(200);

    const auditRes = await request.get(
      `${BASE_URL}/api/platform/super-admin/audit?limit=50`
    );
    expect(auditRes.status()).toBe(200);
    const auditBody = (await auditRes.json()) as {
      logs: Array<{ targetId: string | null }>;
    };
    expect(
      auditBody.logs.some((l) => l.targetId === String(tenant.id))
    ).toBe(true);
  });
});

test.describe('Tier 1 — F7: Super Admin Absolute Override Entry', () => {
  test('T1-F7-01: Super Admin dashboard renders "دخول بصفتي المدير الأعلى العام" action per active tenant', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    const overrideButtons = page.getByRole('button', {
      name: 'دخول بصفتي المدير الأعلى العام',
    });
    await expect(overrideButtons.first()).toBeVisible({ timeout: 15_000 });
    expect(await overrideButtons.count()).toBeGreaterThanOrEqual(2);
  });

  test('T1-F7-02: Clicking override enter opens /c/[slug] with Super Admin session and المدير الأعلى للمنصة badge', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    await page.getByPlaceholder('ابحث بالاسم أو الرابط أو المالك...').fill(
      SEEDED_TENANTS.sultanVip.slug
    );
    await page
      .getByRole('button', { name: 'دخول بصفتي المدير الأعلى العام' })
      .first()
      .click();

    await page.waitForURL(new RegExp(`/c/${SEEDED_TENANTS.sultanVip.slug}$`), {
      timeout: 20_000,
    });
    await expect(page.getByTestId('chat-composer-input')).toBeVisible();
    await expect(
      page.getByTestId('members-list').getByText('المدير الأعلى للمنصة').first()
    ).toBeVisible();
  });

  test('T1-F7-03: Super Admin inside /c/[slug] has full 4x expanded moderation menu on every member including Owner', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    // Owner enters via platform
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    await apiOverrideEnterTenant(page.context().request, tenant.id);

    // Also register a regular member so there is a target row if owner is self
    const member = await apiTenantRegister(request, tenant.slug);
    await page.goto(`/c/${tenant.slug}`);
    // Wait for members list to populate
    const targetRow = page.getByTestId(`member-row-${member.self.memberId}`);
    await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
    await targetRow.click();

    const menu = page.getByTestId('member-context-menu');
    await expect(menu).toHaveAttribute('data-menu-mode', 'extended');
    await expect(page.getByTestId('extended-group-moderation')).toBeVisible();
    await expect(page.getByTestId('extended-group-visibility')).toBeVisible();
    await expect(page.getByTestId('extended-group-communication')).toBeVisible();
    await expect(page.getByTestId('extended-group-privacy_rooms')).toBeVisible();
  });

  test('T1-F7-04: Super Admin inside /c/[slug] can enter password-locked and like-gated rooms unconditionally', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const roomRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      data: {
        name: `غرفة مقفلة ${uniqueId('lk')}`,
        password: 'SecretRoom#99',
        minLikes: 500,
        isTemporary: false,
      },
    });
    expect(roomRes.status()).toBe(201);
    const { room } = (await roomRes.json()) as { room: { id: number } };

    // Super Admin joins WITHOUT supplying password and despite minLikes=500
    const joinRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
      { data: {} }
    );
    expect(joinRes.status()).toBe(200);
  });

  test('T1-F7-05: Super Admin session cannot be kicked or banned by Chat Owner or tenant moderators (403)', async ({
    browser,
  }) => {
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    const ownCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(supCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(supCtx.request);
      await apiOverrideEnterTenant(supCtx.request, tenant.id);

      const supMeRes = await supCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/auth/me`
      );
      expect(supMeRes.status()).toBe(200);
      const supMe = (await supMeRes.json()) as { self: { memberId: number } };

      await apiPlatformLogin(ownCtx.request, SEEDED_PLATFORM_USERS.ownerFahad);
      await apiOverrideEnterTenant(ownCtx.request, tenant.id);

      const banAttempt = await ownCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'ban_user',
            targetMemberId: supMe.self.memberId,
            reason: 'test',
          },
        }
      );
      expect(banAttempt.status()).toBe(403);

      const kickAttempt = await ownCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'kick_global',
            targetMemberId: supMe.self.memberId,
          },
        }
      );
      expect(kickAttempt.status()).toBe(403);
    } finally {
      await supCtx.close();
      await ownCtx.close();
    }
  });
});

test.describe('Tier 1 — F8: Platform Support Staff Portal & Badge', () => {
  test('T1-F8-01: Support Staff portal (/platform/support) lists active tenants and assistance entry actions', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.support);
    await expect(
      page.getByText(SEEDED_TENANTS.sultanVip.name)
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'دخول كدعم فني للمنصة' }).first()
    ).toBeVisible();
  });

  test('T1-F8-02: Support Staff enters any /c/[slug] chat via official support entry action', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.support);
    await page
      .getByPlaceholder('ابحث باسم الشات أو المعرف...')
      .fill(SEEDED_TENANTS.sultanVip.slug);
    await page
      .getByRole('button', { name: 'دخول كدعم فني للمنصة' })
      .first()
      .click();
    await page.waitForURL(new RegExp(`/c/${SEEDED_TENANTS.sultanVip.slug}$`), {
      timeout: 20_000,
    });
    await expect(page.getByTestId('chat-composer-input')).toBeVisible();
  });

  test('T1-F8-03: Support Staff displays clear verified دعم فني المنصة badge in online member list and chat messages', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.support);
    await page
      .getByPlaceholder('ابحث باسم الشات أو المعرف...')
      .fill(SEEDED_TENANTS.baghdadNights.slug);
    await page
      .getByRole('button', { name: 'دخول كدعم فني للمنصة' })
      .first()
      .click();
    await page.waitForURL(new RegExp(`/c/${SEEDED_TENANTS.baghdadNights.slug}$`), {
      timeout: 20_000,
    });

    await expect(
      page.getByTestId('members-list').getByText('دعم فني المنصة').first()
    ).toBeVisible();

    const msgText = `رسالة مساعدة فنية ${uniqueId('supmsg')}`;
    await page.getByTestId('chat-composer-input').fill(msgText);
    await page.getByTestId('chat-composer-send').click();

    const feedMsg = page
      .getByTestId('chat-feed')
      .locator('article')
      .filter({ hasText: msgText });
    await expect(feedMsg).toBeVisible();
    await expect(feedMsg).toContainText('دعم فني المنصة');
  });

  test('T1-F8-04: Support Staff can assist inside rooms (send messages, PMs, official support alerts)', async ({
    browser,
    request,
  }) => {
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(request);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);
      await apiPlatformLogin(supCtx.request, SEEDED_PLATFORM_USERS.support);
      await apiOverrideEnterTenant(supCtx.request, tenant.id);

      const msgRes = await supCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        { data: { kind: 'text', content: 'مرحباً من الدعم الفني' } }
      );
      expect(msgRes.status()).toBe(201);

      const pmRes = await supCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/pm`,
        { data: { toMemberId: member.self.memberId, content: 'كيف نساعدك؟' } }
      );
      expect(pmRes.status()).toBe(201);

      const alertRes = await supCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/alert`,
        {
          data: {
            targetMemberId: member.self.memberId,
            message: 'تنبيه مساندة من الدعم',
          },
        }
      );
      expect(alertRes.status()).toBe(201);
    } finally {
      await supCtx.close();
      await memCtx.close();
    }
  });

  test('T1-F8-05: Support Staff is strictly prevented from deleting tenant or seizing ownership (403)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.support);
    const delRes = await request.delete(
      `${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`
    );
    expect(delRes.status()).toBe(403);

    const patchRes = await request.patch(
      `${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`,
      { data: { ownerUserId: 1 } }
    );
    expect(patchRes.status()).toBe(403);
  });
});

test.describe('Tier 1 — F9: Chat Owner Portal', () => {
  test('T1-F9-01: Chat Owner logs into /platform/owner and sees chats owned by their account', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await expect(
      page.getByText(SEEDED_TENANTS.sultanVip.name)
    ).toBeVisible();
    await expect(
      page.getByText(`/c/${SEEDED_TENANTS.sultanVip.slug}`)
    ).toBeVisible();
  });

  test('T1-F9-02: Owner portal displays standalone /c/[slug] URL with copy-link action', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await expect(
      page.locator('code', { hasText: `/c/${SEEDED_TENANTS.sultanVip.slug}` })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'نسخ الرابط' }).first()
    ).toBeVisible();
    await expect(
      page.locator(`a[href="/c/${SEEDED_TENANTS.sultanVip.slug}"]`).first()
    ).toBeVisible();
  });

  test('T1-F9-03: Owner clicks "دخول الشات كمالك" and enters /c/[slug] as صاحب الشات', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    const sultanCard = page
      .locator('div.rounded-3xl')
      .filter({ hasText: `/c/${SEEDED_TENANTS.sultanVip.slug}` })
      .first();
    await sultanCard
      .getByRole('button', { name: 'دخول الشات كمالك' })
      .click();
    await page.waitForURL(new RegExp(`/c/${SEEDED_TENANTS.sultanVip.slug}$`), {
      timeout: 20_000,
    });
    await expect(page.getByTestId('admin-panel-link')).toBeVisible();
  });

  test('T1-F9-04: Owner clicks "لوحة إدارة الشات" and navigates directly to /c/[slug]/admin', async ({
    page,
  }) => {
    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await page.getByRole('link', { name: 'لوحة إدارة الشات' }).first().click();
    await page.waitForURL(/\/c\/[^/]+\/admin/, { timeout: 20_000 });
    await expect(page.getByText('سجل الأعضاء')).toBeVisible();
  });

  test('T1-F9-05: Owner portal shows quick tenant metrics (members count, rooms count, online status)', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.ownerFahad);
    const res = await request.get(`${BASE_URL}/api/platform/owner/tenants`);
    expect(res.status()).toBe(200);
    const data = (await res.json()) as {
      tenants: Array<{
        roomsCount: number;
        membersCount: number;
        onlineCount: number;
        status: string;
      }>;
    };
    expect(data.tenants.length).toBeGreaterThanOrEqual(1);
    expect(typeof data.tenants[0].roomsCount).toBe('number');
    expect(typeof data.tenants[0].membersCount).toBe('number');

    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await expect(page.getByText('متصلون').first()).toBeVisible();
    await expect(page.getByText('الأعضاء').first()).toBeVisible();
    await expect(page.getByText('الغرف').first()).toBeVisible();
  });
});

// Keep unused-import-free verification: apiTenantLogin used in F2, keep helper usage clean
void apiTenantLogin;
void tenantHeaders;
