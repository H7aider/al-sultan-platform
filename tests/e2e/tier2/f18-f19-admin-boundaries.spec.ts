import { test, expect, type APIRequestContext } from '@playwright/test';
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
  SEEDED_MEMBER_PASSWORD,
  SEEDED_PLATFORM_USERS,
  SEEDED_TENANTS,
  uniqueId,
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

test.describe('Tier 2 — F18 Boundaries: Admin Panel Guards, Immutability & Cross-Tenant Admin Block', () => {
  test('T2-F18-01: Unauthenticated or regular member accessing /c/[slug]/admin or /api/t/[slug]/admin/* is denied', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const anonCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const apiAnon = await anonCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/analytics`
      );
      expect(apiAnon.status()).toBe(401);

      const pageAnon = await anonCtx.newPage();
      await pageAnon.goto(`/c/${tenant.slug}/admin`);
      await expect(pageAnon.getByText('دخول الإدارة').first()).toBeVisible();

      const member = await apiTenantRegister(anonCtx.request, tenant.slug);
      const apiMember = await anonCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/members`,
        { headers: tenantHeaders(member.token) }
      );
      expect(apiMember.status()).toBe(403);
    } finally {
      await anonCtx.close();
    }
  });

  test('T2-F18-02: Rank weight escalation (>= caller weight) and duplicate/reserved rank keys are rejected', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    // Reserved system rank key rejected (403)
    const reservedRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/ranks`,
      { data: { keyName: 'owner', nameAr: 'مالك مزيف', weight: 90 } }
    );
    expect(reservedRes.status()).toBe(403);

    // Custom rank created cleanly (201), duplicate rejected (409)
    const key = `custom_${uniqueId('rk').slice(-6)}`;
    const createOk = await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/ranks`, {
      data: {
        keyName: key,
        nameAr: 'رتبة مخصصة',
        weight: 60,
        permissions: ['ADMIN_PANEL', 'CHANGE_RANK'],
      },
    });
    expect(createOk.status()).toBe(201);
    const { rank: customRank } = (await createOk.json()) as { rank: { id: number } };

    const dupRank = await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/ranks`, {
      data: { keyName: key, nameAr: 'تكرار', weight: 55, permissions: [] },
    });
    expect(dupRank.status()).toBe(409);

    // Sub-admin with weight 60 cannot create rank with weight >= 60 (403)
    const subCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const subUser = await apiTenantRegister(subCtx.request, tenant.slug);
      const subId = await resolveMemberId(subCtx.request, tenant.slug, subUser);
      await request.post(`${BASE_URL}/api/t/${tenant.slug}/moderation/action`, {
        data: { action: 'change_rank', targetMemberId: subId, rankId: customRank.id },
      });
      const subLogin = await apiTenantLogin(subCtx.request, tenant.slug, {
        username: subUser.username,
        password: subUser.password,
      });

      const escalateRes = await subCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/ranks`,
        {
          headers: tenantHeaders(subLogin.token),
          data: {
            keyName: `esc_${uniqueId('e').slice(-5)}`,
            nameAr: 'رتبة أعلى',
            weight: 80,
            permissions: [],
          },
        }
      );
      expect(escalateRes.status()).toBe(403);
    } finally {
      await subCtx.close();
    }
  });

  test('T2-F18-03: Deleting default room (400) and banning oneself from Admin Panel (403) are prevented gracefully', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const delDefaultRes = await request.delete(
      `${BASE_URL}/api/t/${tenant.slug}/admin/rooms/${defaultRoomId}`
    );
    expect(delDefaultRes.status()).toBe(400);
    expect(((await delDefaultRes.json()) as { code: string }).code).toBe(
      'CANNOT_DELETE_DEFAULT_ROOM'
    );

    const meRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/auth/me`);
    const meData = (await meRes.json()) as { self: { memberId: number } };

    const selfBanRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/bans`, {
      data: { targetMemberId: meData.self.memberId, banType: 'account', reason: 'self' },
    });
    expect(selfBanRes.status()).toBe(403);
  });

  test('T2-F18-04: Audit Log records are immutable (POST, PUT, PATCH, DELETE return 405 Method Not Allowed)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const endpoint = `${BASE_URL}/api/t/${tenant.slug}/admin/audit-logs`;
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      const res = await request[method](endpoint, { data: { action: 'tamper' } });
      expect(res.status(), `Expected 405 on ${method.toUpperCase()} audit-logs`).toBe(405);
    }
  });

  test('T2-F18-05: Cross-tenant admin attempt (Owner A calling Tenant B admin APIs) returns 403', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const ownerA = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });
    const ownerB = await createPlatformUserViaSuperAdmin(request, { role: 'owner' });
    await provisionTenantViaSuperAdmin(request, { ownerUserId: ownerA.user.id });
    const tB = await provisionTenantViaSuperAdmin(request, { ownerUserId: ownerB.user.id });

    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ctxA.request, {
        username: ownerA.username,
        password: ownerA.password,
      });

      const res = await ctxA.request.patch(
        `${BASE_URL}/api/t/${tB.tenant.slug}/admin/theme`,
        { data: { themePreset: 'tech-blue' } }
      );
      expect(res.status()).toBe(403);
    } finally {
      await ctxA.close();
    }
  });
});

test.describe('Tier 2 — F19 Boundaries: Public Rules & Staff Login Security', () => {
  test('T2-F19-01: Tenant with blank/unconfigured rules shows clean default Arabic rules fallback on /c/[slug]/rules', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const clearRes = await request.put(`${BASE_URL}/api/t/${tenant.slug}/admin/rules`, {
      data: { intro: '', sections: [] },
    });
    expect(clearRes.status()).toBe(200);

    await page.goto(`/c/${tenant.slug}/rules`);
    await expect(page.getByText('القوانين العامة للشات')).toBeVisible();
    await expect(page.getByText(/احترام جميع الأعضاء/)).toBeVisible();
  });

  test('T2-F19-02: XSS payload inside Rules Builder or Staff Login welcome text is sanitized/escaped on public pages', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    await request.put(`${BASE_URL}/api/t/${tenant.slug}/admin/rules`, {
      data: {
        intro: 'مقدمة آمنة',
        sections: [
          {
            title: 'قسم <script>window.__rulesXss=1</script> نظيف',
            items: ['بند <img src=x onerror="window.__rulesXss=2"> اختبار'],
          },
        ],
      },
    });

    await request.put(`${BASE_URL}/api/t/${tenant.slug}/admin/staff-login`, {
      data: {
        staffLoginTitle: 'بوابة <script>window.__staffXss=1</script> الإدارة',
        staffLoginSubtitle: 'ترحيب <img src=x onerror="window.__staffXss=2"> آمن',
        staffLoginShowRoster: true,
      },
    });

    await page.goto(`/c/${tenant.slug}/rules`);
    const rulesXss = await page.evaluate(
      () => (window as unknown as { __rulesXss?: number }).__rulesXss
    );
    expect(rulesXss).toBeUndefined();

    await page.goto(`/c/${tenant.slug}/staff-login`);
    const staffXss = await page.evaluate(
      () => (window as unknown as { __staffXss?: number }).__staffXss
    );
    expect(staffXss).toBeUndefined();
  });

  test('T2-F19-03: Regular member (rankWeight < 50) attempting to sign in via /c/[slug]/staff-login is denied (403)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const regular = await apiTenantRegister(request, tenant.slug);

    const staffRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/staff-login`,
      {
        headers: tenantHeaders(),
        data: { username: regular.username, password: regular.password },
      }
    );
    expect(staffRes.status()).toBe(403);
    expect(((await staffRes.json()) as { code: string }).code).toBe('STAFF_ONLY');
  });

  test('T2-F19-04: Wrong password on /c/[slug]/staff-login returns 401 Arabic error', async ({
    page,
    request,
  }) => {
    const apiRes = await request.post(
      `${BASE_URL}/api/t/${SEEDED_TENANTS.sultanVip.slug}/auth/staff-login`,
      {
        headers: tenantHeaders(),
        data: {
          username: SEEDED_TENANTS.sultanVip.moderatorUsername,
          password: 'WrongStaffPassword#99',
        },
      }
    );
    expect(apiRes.status()).toBe(401);
    const err = (await apiRes.json()) as { error: string; code: string };
    expect(err.code).toBe('INVALID_CREDENTIALS');
    expect(err.error).toMatch(/[\u0600-\u06FF]/);

    await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}/staff-login`);
    await page.getByPlaceholder('staff_username').fill(SEEDED_TENANTS.sultanVip.moderatorUsername);
    await page.getByPlaceholder('••••••••').fill('WrongStaffPassword#99');
    await page.getByRole('button', { name: 'تسجيل دخول الطاقم' }).click();
    await expect(page.locator('body')).toContainText(/غير صحيحة|بيانات/);
  });

  test('T2-F19-05: /c/[slug]/rules and /c/[slug]/staff-login handle unknown tenant slug cleanly without leaking UI', async ({
    page,
  }) => {
    for (const subPath of ['rules', 'staff-login']) {
      const res = await page.goto(`/c/unknown-tenant-slug-999/${subPath}`);
      expect([200, 404]).toContain(res?.status() ?? 0);
      await expect(page.getByText('الشات غير موجود أو تم أرشفته')).toBeVisible();
      await expect(page.getByPlaceholder('staff_username')).toHaveCount(0);
      await expect(page.getByText('القوانين العامة للأعضاء والزوار')).toHaveCount(0);
    }
  });
});

void uiPlatformLogin;
void SEEDED_MEMBER_PASSWORD;
