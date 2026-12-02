import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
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
  uniqueId,
  uniqueSlug,
} from '../helpers/env';

async function resolveMemberId(
  request: APIRequestContext,
  slug: string,
  authRes: { token: string; self?: { memberId?: number }; memberId?: number }
): Promise<number> {
  if (typeof authRes.memberId === 'number') return authRes.memberId;
  if (typeof authRes.self?.memberId === 'number') return authRes.self.memberId;
  const meRes = await request.get(`${BASE_URL}/api/t/${slug}/auth/me`, {
    headers: tenantHeaders(authRes.token),
  });
  expect(meRes.status()).toBe(200);
  const meData = (await meRes.json()) as { self: { memberId: number } };
  return meData.self.memberId;
}

test.describe('Tier 2 — F5 Boundaries: Platform Login & Role Access Guards', () => {
  test('T2-F5-01: Wrong password on /platform/login returns Arabic error and 401 without setting cookie', async ({
    page,
    request,
  }) => {
    const apiRes = await request.post(`${BASE_URL}/api/platform/auth/login`, {
      data: {
        username: SEEDED_PLATFORM_USERS.superAdmin.username,
        password: 'WrongPassword#999',
      },
    });
    expect(apiRes.status()).toBe(401);
    const errBody = (await apiRes.json()) as { error: string; code: string };
    expect(errBody.error).toMatch(/[\u0600-\u06FF]/);
    expect(errBody.code).toBe('INVALID_CREDENTIALS');

    await page.goto('/platform/login');
    await page.locator('input[name="username"]').fill(SEEDED_PLATFORM_USERS.superAdmin.username);
    await page.locator('input[name="password"]').fill('WrongPassword#999');
    await page.getByRole('button', { name: 'دخول إلى البوابة' }).click();
    await expect(page).toHaveURL(/\/platform\/login/);
    await expect(page.locator('body')).toContainText(/غير صحيحة|فشل/);

    const cookies = await page.context().cookies();
    const session = cookies.find((c) => c.name === PLATFORM_COOKIE_NAME && c.value.length > 0);
    expect(session).toBeUndefined();
  });

  test('T2-F5-02: Non-existent username or empty/whitespace credentials rejected cleanly (400/401)', async ({
    request,
  }) => {
    const emptyRes = await request.post(`${BASE_URL}/api/platform/auth/login`, {
      data: { username: '   ', password: '' },
    });
    expect(emptyRes.status()).toBe(400);

    const unknownRes = await request.post(`${BASE_URL}/api/platform/auth/login`, {
      data: { username: `no_such_user_${uniqueId('x')}`, password: 'SomePassword#2026' },
    });
    expect(unknownRes.status()).toBe(401);
  });

  test('T2-F5-03: Chat Owner attempting to access /platform/super-admin or its APIs receives 403 / denied view', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.ownerFahad);
    const apiRes = await request.get(`${BASE_URL}/api/platform/super-admin/tenants`);
    expect(apiRes.status()).toBe(403);

    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await page.goto('/platform/super-admin');
    await expect(page).not.toHaveURL(/\/platform\/super-admin$/);
  });

  test('T2-F5-04: Support Staff attempting to access /platform/super-admin or its APIs receives 403 / denied view', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.support);
    const apiRes = await request.get(`${BASE_URL}/api/platform/super-admin/overview`);
    expect(apiRes.status()).toBe(403);

    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.support);
    await page.goto('/platform/super-admin');
    await expect(page).not.toHaveURL(/\/platform\/super-admin$/);
  });

  test('T2-F5-05: SQL injection / XSS payload in /platform/login username field is safely parameterized and escaped', async ({
    page,
    request,
  }) => {
    const sqliPayload = "sultan' OR '1'='1' --";
    const apiRes = await request.post(`${BASE_URL}/api/platform/auth/login`, {
      data: { username: sqliPayload, password: 'x' },
    });
    expect([400, 401]).toContain(apiRes.status());

    await page.goto('/platform/login');
    const xssUsername = '<img src=x onerror="window.__platXss=1">';
    await page.locator('input[name="username"]').fill(xssUsername);
    await page.locator('input[name="password"]').fill('InvalidPass#1');
    await page.getByRole('button', { name: 'دخول إلى البوابة' }).click();

    const executed = await page.evaluate(() => (window as unknown as { __platXss?: number }).__platXss);
    expect(executed).toBeUndefined();
  });
});

test.describe('Tier 2 — F6 Boundaries: Super Admin Validation & Self-Protection', () => {
  test('T2-F6-01: Creating a tenant with duplicate slug is rejected cleanly (409 Conflict)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const slug = uniqueSlug('dup');
    const first = await provisionTenantViaSuperAdmin(request, { slug });

    const dupRes = await request.post(`${BASE_URL}/api/platform/super-admin/tenants`, {
      data: {
        name: 'شات مكرر',
        slug,
        ownerUserId: first.tenant.ownerUserId,
        plan: 'royal',
        maxRooms: 10,
        maxOnline: 100,
        maxStorageMb: 128,
        themePreset: 'royal-dark',
      },
    });
    expect(dupRes.status()).toBe(409);
  });

  test('T2-F6-02: Creating a tenant with reserved or invalid slug is rejected (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const usersRes = await request.get(`${BASE_URL}/api/platform/super-admin/users?role=owner`);
    const usersData = (await usersRes.json()) as { users: Array<{ id: number }> };
    const ownerId = usersData.users[0].id;

    for (const badSlug of ['admin', 'api', 'platform', 'bad slug', '<script>', 'x']) {
      const res = await request.post(`${BASE_URL}/api/platform/super-admin/tenants`, {
        data: {
          name: 'شات غير صالح',
          slug: badSlug,
          ownerUserId: ownerId,
          plan: 'royal',
        },
      });
      expect(res.status(), `Expected 400 for slug "${badSlug}"`).toBe(400);
    }
  });

  test('T2-F6-03: Empty tenant title or missing owner assignment fails validation cleanly (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const badTitleRes = await request.post(`${BASE_URL}/api/platform/super-admin/tenants`, {
      data: { name: '  ', slug: uniqueSlug('empty'), ownerUserId: 1 },
    });
    expect(badTitleRes.status()).toBe(400);

    const missingOwnerRes = await request.post(`${BASE_URL}/api/platform/super-admin/tenants`, {
      data: { name: 'شات بدون مالك', slug: uniqueSlug('noown') },
    });
    expect(missingOwnerRes.status()).toBe(400);
  });

  test('T2-F6-04: Suspended tenant displays suspended notice and blocks regular member login/messaging', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const suspendRes = await request.patch(
      `${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`,
      { data: { status: 'suspended' } }
    );
    expect(suspendRes.status()).toBe(200);

    await page.goto(`/c/${tenant.slug}`);
    await expect(page.getByText('هذا الشات موقوف مؤقتاً')).toBeVisible();

    const loginRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/login`,
      {
        headers: tenantHeaders(),
        data: { username: member.username, password: member.password },
      }
    );
    expect(loginRes.status()).toBe(403);

    const msgRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/messages`,
      {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: 'رسالة أثناء الإيقاف' },
      }
    );
    expect(msgRes.status()).toBe(403);
  });

  test('T2-F6-05: Super Admin cannot accidentally demote or deactivate their own active Super Admin account', async ({
    request,
  }) => {
    const login = await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const selfId = login.result.user.userId ?? login.result.user.id;
    expect(typeof selfId).toBe('number');

    const deactivateSelf = await request.patch(
      `${BASE_URL}/api/platform/super-admin/users/${selfId}`,
      { data: { isActive: false } }
    );
    expect(deactivateSelf.status()).toBe(403);

    const demoteSelf = await request.patch(
      `${BASE_URL}/api/platform/super-admin/users/${selfId}`,
      { data: { role: 'owner' } }
    );
    expect(demoteSelf.status()).toBe(403);
  });
});

test.describe('Tier 2 — F7 Boundaries: Super Admin Override Boundaries', () => {
  test('T2-F7-01: Override entry into non-existent tenant returns clean 404 error', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const apiRes = await request.post(
      `${BASE_URL}/api/platform/tenants/999999999/override-enter`,
      { data: {} }
    );
    expect(apiRes.status()).toBe(404);

    await page.goto('/c/does-not-exist-xyz-999');
    await expect(page.getByText('الشات غير موجود أو تم أرشفته')).toBeVisible();
  });

  test('T2-F7-02: Chat Owner attempting to call override-enter is rejected (403) or never granted Super Admin override', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const otherOwner = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });
    const otherTenant = await provisionTenantViaSuperAdmin(request, {
      ownerUserId: otherOwner.user.id,
    });

    // Owner Fahad attempting override-enter on another owner's tenant MUST get 403
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.ownerFahad);
    const crossOverride = await request.post(
      `${BASE_URL}/api/platform/tenants/${otherTenant.tenant.id}/override-enter`,
      { data: {} }
    );
    expect(crossOverride.status()).toBe(403);

    // Owner calling override-enter on their own tenant must NEVER receive super_admin override
    const ownTenantRes = await request.get(`${BASE_URL}/api/platform/owner/tenants`);
    const ownData = (await ownTenantRes.json()) as { tenants: Array<{ id: number }> };
    const ownId = ownData.tenants[0].id;
    const ownOverride = await request.post(
      `${BASE_URL}/api/platform/tenants/${ownId}/override-enter`,
      { data: {} }
    );
    expect([200, 403]).toContain(ownOverride.status());
    if (ownOverride.status() === 200) {
      const body = (await ownOverride.json()) as {
        isPlatformOverride: boolean;
        roleKey: string;
      };
      expect(body.isPlatformOverride).toBe(false);
      expect(body.roleKey).not.toBe('super_admin');
    }
  });

  test('T2-F7-03: Chat Owner attempting to BAN or KICK an active Super Admin inside /c/[slug] is rejected (403)', async ({
    browser,
  }) => {
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    const ownCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(supCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(supCtx.request);
      await apiOverrideEnterTenant(supCtx.request, tenant.id);

      const supMeRes = await supCtx.request.get(`${BASE_URL}/api/t/${tenant.slug}/auth/me`);
      const supMe = (await supMeRes.json()) as { self: { memberId: number } };

      await apiPlatformLogin(ownCtx.request, SEEDED_PLATFORM_USERS.ownerFahad);
      await apiOverrideEnterTenant(ownCtx.request, tenant.id);

      const banRes = await ownCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: { action: 'ban_user', targetMemberId: supMe.self.memberId, reason: 'attempt' },
        }
      );
      expect(banRes.status()).toBe(403);

      const kickRes = await ownCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'kick_room', targetMemberId: supMe.self.memberId } }
      );
      expect(kickRes.status()).toBe(403);
    } finally {
      await supCtx.close();
      await ownCtx.close();
    }
  });

  test('T2-F7-04: Super Admin override into Tenant A does NOT silently grant session in Tenant B', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(supCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      await apiOverrideEnterTenant(supCtx.request, tA.tenant.id);

      const syncA = await supCtx.request.get(`${BASE_URL}/api/t/${tA.tenant.slug}/sync`);
      expect(syncA.status()).toBe(200);

      const syncB = await supCtx.request.get(`${BASE_URL}/api/t/${tB.tenant.slug}/sync`);
      expect(syncB.status()).toBe(401);
    } finally {
      await supCtx.close();
    }
  });

  test('T2-F7-05: Super Admin toggling Stealth mode hides from online list while retaining override moderation authority', async ({
    browser,
  }) => {
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(supCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(supCtx.request);
      await apiOverrideEnterTenant(supCtx.request, tenant.id, {
        stealth: true,
        useOverrideEndpoint: true,
      });

      const supMeRes = await supCtx.request.get(`${BASE_URL}/api/t/${tenant.slug}/auth/me`);
      const supMe = (await supMeRes.json()) as { self: { memberId: number; isStealth: boolean } };
      expect(supMe.self.isStealth).toBe(true);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);
      const memberId = await resolveMemberId(memCtx.request, tenant.slug, member);

      const memSyncRes = await memCtx.request.get(`${BASE_URL}/api/t/${tenant.slug}/sync`, {
        headers: tenantHeaders(member.token),
      });
      const memSync = (await memSyncRes.json()) as {
        onlineMembers: Array<{ id: number }>;
      };
      expect(memSync.onlineMembers.some((m) => m.id === supMe.self.memberId)).toBe(false);

      // Stealth Super Admin can still moderate
      const muteRes = await supCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: { action: 'mute_user', targetMemberId: memberId, durationMinutes: 5 },
        }
      );
      expect(muteRes.status()).toBe(200);
    } finally {
      await supCtx.close();
      await memCtx.close();
    }
  });
});

test.describe('Tier 2 — F8 Boundaries: Support Staff Restrictions & Spoofing Prevention', () => {
  test('T2-F8-01: Support Staff attempting to delete tenant or change plan/ownership receives 403 Forbidden', async ({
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
      { data: { plan: 'enterprise', ownerUserId: 1 } }
    );
    expect(patchRes.status()).toBe(403);
  });

  test('T2-F8-02: Support Staff attempting to ban the Super Admin is rejected (403)', async ({
    browser,
  }) => {
    const supAdminCtx = await browser.newContext({ baseURL: BASE_URL });
    const supportCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(supAdminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(supAdminCtx.request);
      await apiOverrideEnterTenant(supAdminCtx.request, tenant.id);
      const supMeRes = await supAdminCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/auth/me`
      );
      const supMe = (await supMeRes.json()) as { self: { memberId: number } };

      await apiPlatformLogin(supportCtx.request, SEEDED_PLATFORM_USERS.support);
      await apiOverrideEnterTenant(supportCtx.request, tenant.id);

      const banAttempt = await supportCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: { action: 'ban_user', targetMemberId: supMe.self.memberId, reason: 'invalid' },
        }
      );
      expect(banAttempt.status()).toBe(403);
    } finally {
      await supAdminCtx.close();
      await supportCtx.close();
    }
  });

  test('T2-F8-03: Regular member attempting to spoof دعم فني المنصة badge has platformRole/platformBadge null', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const spoofer = await apiTenantRegister(request, tenant.slug, {
      nickname: 'دعم فني المنصة المزيف',
    });
    const meRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/auth/me`, {
      headers: tenantHeaders(spoofer.token),
    });
    expect(meRes.status()).toBe(200);
    const meData = (await meRes.json()) as {
      self: { platformRole: string | null; isPlatformOverride: boolean };
    };
    expect(meData.self.platformRole).toBeNull();
    expect(meData.self.isPlatformOverride).toBe(false);

    const msgRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(spoofer.token),
      data: { kind: 'text', content: 'رسالة منتحل' },
    });
    expect(msgRes.status()).toBe(201);
    const msgData = (await msgRes.json()) as {
      message: { platformBadge: string | null };
    };
    expect(msgData.message.platformBadge).toBeNull();
  });

  test('T2-F8-04: Deactivated Support Staff account cannot log in or enter /c/[slug] via support portal', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const supUser = await createPlatformUserViaSuperAdmin(request, { role: 'support' });
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(supCtx.request, {
        username: supUser.username,
        password: supUser.password,
      });

      const disableRes = await request.patch(
        `${BASE_URL}/api/platform/super-admin/users/${supUser.user.id}`,
        { data: { isActive: false } }
      );
      expect(disableRes.status()).toBe(200);

      // Existing session cookie now rejected
      const enterAfterDisable = await supCtx.request.post(
        `${BASE_URL}/api/platform/tenants/${tenant.id}/enter`,
        { data: {} }
      );
      expect([401, 403]).toContain(enterAfterDisable.status());

      // Fresh login rejected
      const reloginRes = await supCtx.request.post(`${BASE_URL}/api/platform/auth/login`, {
        data: { username: supUser.username, password: supUser.password },
      });
      expect(reloginRes.status()).toBe(401);
    } finally {
      await supCtx.close();
    }
  });

  test('T2-F8-05: Support Staff entry into /c/[slug] is recorded in tenant audit log for Owner transparency', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);

      await apiPlatformLogin(supCtx.request, SEEDED_PLATFORM_USERS.support);
      await apiOverrideEnterTenant(supCtx.request, tenant.id);

      await apiOverrideEnterTenant(adminCtx.request, tenant.id);
      const auditRes = await adminCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/audit-logs?limit=20`
      );
      expect(auditRes.status()).toBe(200);
      const auditData = (await auditRes.json()) as {
        logs: Array<{ action: string }>;
      };
      expect(
        auditData.logs.some((l) => l.action === 'platform.tenant.support_enter')
      ).toBe(true);
    } finally {
      await adminCtx.close();
      await supCtx.close();
    }
  });
});

test.describe('Tier 2 — F9 Boundaries: Chat Owner Isolation & Suspension Handling', () => {
  test('T2-F9-01: Owner A logging into /platform/owner sees ONLY Owner A chats — zero visibility into Owner B chats', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const ownerA = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });
    const ownerB = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });

    const tA = await provisionTenantViaSuperAdmin(request, {
      ownerUserId: ownerA.user.id,
      name: `شات المالك أ ${uniqueId('oa').slice(-4)}`,
    });
    const tB = await provisionTenantViaSuperAdmin(request, {
      ownerUserId: ownerB.user.id,
      name: `شات المالك ب ${uniqueId('ob').slice(-4)}`,
    });

    await uiPlatformLogin(page, { username: ownerA.username, password: ownerA.password });
    await expect(page.getByText(tA.tenant.name)).toBeVisible();
    await expect(page.getByText(tB.tenant.name)).toHaveCount(0);
    await expect(page.getByText(tB.tenant.slug)).toHaveCount(0);
  });

  test('T2-F9-02: Owner A calling enter or admin APIs for Owner B tenant returns 403', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const ownerA = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });
    const ownerB = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });
    const tB = await provisionTenantViaSuperAdmin(request, { ownerUserId: ownerB.user.id });

    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ctxA.request, {
        username: ownerA.username,
        password: ownerA.password,
      });

      const enterB = await ctxA.request.post(
        `${BASE_URL}/api/platform/tenants/${tB.tenant.id}/enter`,
        { data: {} }
      );
      expect(enterB.status()).toBe(403);

      const adminB = await ctxA.request.get(
        `${BASE_URL}/api/t/${tB.tenant.slug}/admin/theme`
      );
      expect([401, 403]).toContain(adminB.status());
    } finally {
      await ctxA.close();
    }
  });

  test('T2-F9-03: Owner with 0 assigned chats sees clean Arabic empty-state message without UI crash', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const freshOwner = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });

    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await uiPlatformLogin(page, {
      username: freshOwner.username,
      password: freshOwner.password,
    });
    await expect(page).toHaveURL(/\/platform\/owner/);
    await expect(
      page.getByRole('heading', { name: /لا توجد شاتات|لا يوجد شات مخصص لحسابك بعد/ })
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T2-F9-04: Owner navigating to /c/<suspended-slug>/admin handles suspension gracefully without 500', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const owner = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });
    const { tenant } = await provisionTenantViaSuperAdmin(request, {
      ownerUserId: owner.user.id,
    });

    await request.patch(`${BASE_URL}/api/platform/super-admin/tenants/${tenant.id}`, {
      data: { status: 'suspended' },
    });

    await uiPlatformLogin(page, { username: owner.username, password: owner.password });
    const res = await page.goto(`/c/${tenant.slug}/admin`);
    expect(res?.status()).toBeLessThan(500);
    await expect(page.getByText('هذا الشات موقوف مؤقتاً')).toBeVisible();
  });

  test('T2-F9-05: Unauthenticated visit to /platform/owner redirects to /platform/login', async ({
    browser,
  }) => {
    const cleanCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const page = await cleanCtx.newPage();
      await page.goto('/platform/owner');
      await expect(page).toHaveURL(/\/platform\/login/);
    } finally {
      await cleanCtx.close();
    }
  });
});
