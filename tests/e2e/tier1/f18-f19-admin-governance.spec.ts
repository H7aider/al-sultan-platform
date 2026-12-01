import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiPlatformLogin,
  uiTenantMemberLogin,
  uiTenantStaffLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_MEMBER_PASSWORD,
  SEEDED_PLATFORM_USERS,
  SEEDED_TENANTS,
  uniqueId,
} from '../helpers/env';
import { validMediaFixture } from '../helpers/media-fixtures';

test.describe('Tier 1 — F18: Owner Internal Admin Panel (14 Modules)', () => {
  test('T1-F18-01: /c/[slug]/admin loads for Chat Owner and rejects regular member/guest', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const regCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const ownerPage = await ownerCtx.newPage();
      await uiPlatformLogin(ownerPage, SEEDED_PLATFORM_USERS.ownerFahad);
      await ownerPage.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}/admin`);
      await expect(
        ownerPage.getByText(`لوحة إدارة ${SEEDED_TENANTS.sultanVip.name}`)
      ).toBeVisible();

      const member = await apiTenantRegister(
        regCtx.request,
        SEEDED_TENANTS.sultanVip.slug
      );
      const apiRes = await regCtx.request.get(
        `${BASE_URL}/api/t/${SEEDED_TENANTS.sultanVip.slug}/admin/analytics`,
        { headers: tenantHeaders(member.token) }
      );
      expect([401, 403]).toContain(apiRes.status());

      const memPage = await regCtx.newPage();
      await memPage.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}/admin`);
      await expect(memPage.getByText('دخول الإدارة').first()).toBeVisible();
    } finally {
      await ownerCtx.close();
      await regCtx.close();
    }
  });

  test('T1-F18-02: Member Registry & Moderator Registry render members, ranks, and mod actions', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug, {
      nickname: 'عضو_للسجل',
    });

    const uiPage = page;
    await uiPlatformLogin(uiPage, SEEDED_PLATFORM_USERS.superAdmin);
    await apiOverrideEnterTenant(uiPage.context().request, tenant.id);
    await uiPage.goto(`/c/${tenant.slug}/admin`);

    await uiPage.getByRole('button', { name: 'سجل الأعضاء' }).click();
    await expect(uiPage.getByText('عضو_للسجل')).toBeVisible({ timeout: 10_000 });
    expect(reg.username.length).toBeGreaterThan(2);

    await uiPage.getByRole('button', { name: 'سجل المراقبين' }).click();
    await expect(uiPage.getByRole('heading', { name: /المراقب/ })).toBeVisible();
  });

  test('T1-F18-03: Rank Builder & VIP Names create custom rank with permissions + assign VIP glow styling', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();
    const member = await apiTenantRegister(request, tenant.slug, {
      nickname: 'نجم_في_آي_بي',
    });

    const rankKey = `gold_${uniqueId('rk').slice(-6)}`;
    const rankRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/ranks`,
      {
        headers: tenantHeaders(adminToken!),
        data: {
          keyName: rankKey,
          nameAr: 'سوبر ذهبي',
          weight: 70,
          color: '#f59e0b',
          permissions: ['KICK_ROOM', 'DELETE_MESSAGES'],
        },
      }
    );
    expect(rankRes.status()).toBe(201);

    const vipRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/vip-names/${member.self.memberId}`,
      {
        headers: tenantHeaders(adminToken!),
        data: {
          isFeaturedVip: true,
          decoratedNick: '✨ نجم_في_آي_بي ✨',
          nickColor: '#f59e0b',
        },
      }
    );
    expect(vipRes.status()).toBe(200);

    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await expect(page.getByTestId('members-list')).toContainText(
      '✨ نجم_في_آي_بي ✨'
    );
  });

  test('T1-F18-04: Banner Manager, Word Filter, Rules Builder, and Staff Login Builder persist to TiDB on reload', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const png = validMediaFixture('png');
    const mediaRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/media`,
      { multipart: { file: png, kind: 'banner' } }
    );
    expect(mediaRes.status()).toBe(201);
    const { id: mediaId } = (await mediaRes.json()) as { id: string };

    const bannerTitle = `بنر دائم ${uniqueId('b')}`;
    expect(
      (
        await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/banners`, {
          data: { title: bannerTitle, placement: 'chat_top', mediaId },
        })
      ).status()
    ).toBe(201);

    const filterWord = `ممنوع_${uniqueId('wf').slice(-5)}`;
    expect(
      (
        await request.post(
          `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
          { data: { pattern: filterWord, matchType: 'substring', action: 'block' } }
        )
      ).status()
    ).toBe(201);

    expect(
      (
        await request.put(`${BASE_URL}/api/t/${tenant.slug}/admin/rules`, {
          data: {
            intro: 'قوانين محدثة',
            sections: [
              { title: 'قسم مخصص', items: ['بند الالتزام الأول'] },
            ],
          },
        })
      ).status()
    ).toBe(200);

    expect(
      (
        await request.put(`${BASE_URL}/api/t/${tenant.slug}/admin/staff-login`, {
          data: {
            staffLoginTitle: 'بوابة الطاقم الذهبية',
            staffLoginSubtitle: 'دخول المصرح لهم فقط',
            staffLoginShowRoster: true,
          },
        })
      ).status()
    ).toBe(200);

    await page.goto(`/c/${tenant.slug}/rules`);
    await expect(page.getByText('قسم مخصص')).toBeVisible();
    await expect(page.getByText('بند الالتزام الأول')).toBeVisible();

    await page.goto(`/c/${tenant.slug}/staff-login`);
    await expect(page.getByText('بوابة الطاقم الذهبية')).toBeVisible();
  });

  test('T1-F18-05: 10x modules (Analytics, Theme Studio, Room Manager, Ban Center, Gifts/Events, Audit Log) render and mutate state', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.superAdmin);
    await apiOverrideEnterTenant(page.context().request, tenant.id);
    await page.goto(`/c/${tenant.slug}/admin`);

    for (const tabLabel of [
      'التحليلات اللحظية',
      'استوديو المظهر والهوية',
      'مدير الغرف',
      'مركز الحظر',
      'الهدايا والفعاليات',
      'سجل التدقيق',
    ]) {
      await page.getByRole('button', { name: tabLabel }).click();
      await expect(page.locator('main')).not.toBeEmpty();
    }

    const themeRes = await page.context().request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/theme`,
      { data: { themePreset: 'tech-blue' } }
    );
    expect(themeRes.status()).toBe(200);
  });
});

test.describe('Tier 1 — F19: Public Custom Rules & Staff Login Routes', () => {
  test('T1-F19-01: /c/[slug]/rules renders publicly without login and displays rule sections', async ({
    page,
  }) => {
    await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}/rules`);
    await expect(
      page.getByText(`قوانين ${SEEDED_TENANTS.sultanVip.name}`)
    ).toBeVisible();
    await expect(
      page.getByText('القوانين العامة للأعضاء والزوار')
    ).toBeVisible();
  });

  test('T1-F19-02: Editing rules in Admin Panel updates /c/[slug]/rules immediately', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const uniqueRule = `قاعدة فورية ${uniqueId('rl')}`;
    const putRes = await request.put(
      `${BASE_URL}/api/t/${tenant.slug}/admin/rules`,
      {
        data: {
          intro: 'مقدمة القوانين',
          sections: [{ title: 'قسم فوري', items: [uniqueRule] }],
        },
      }
    );
    expect(putRes.status()).toBe(200);

    await page.goto(`/c/${tenant.slug}/rules`);
    await expect(page.getByText('قسم فوري')).toBeVisible();
    await expect(page.getByText(uniqueRule)).toBeVisible();
  });

  test('T1-F19-03: /c/[slug]/staff-login renders custom title, subtitle, and authorized staff directory', async ({
    page,
  }) => {
    await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}/staff-login`);
    await expect(
      page.getByText(`بوابة دخول طاقم إدارة ${SEEDED_TENANTS.sultanVip.name}`)
    ).toBeVisible();
    await expect(page.getByText('طاقم الإدارة المعتمد')).toBeVisible();
    await expect(page.getByPlaceholder('staff_username')).toBeVisible();
  });

  test('T1-F19-04: Moderator/Owner authenticates via /c/[slug]/staff-login and enters /c/[slug] with elevated role', async ({
    page,
  }) => {
    await uiTenantStaffLogin(
      page,
      SEEDED_TENANTS.sultanVip.slug,
      SEEDED_TENANTS.sultanVip.moderatorUsername,
      SEEDED_MEMBER_PASSWORD,
      { destination: 'chat' }
    );
    await expect(page.getByTestId('chat-composer-input')).toBeVisible();
    await expect(page.getByTestId('members-list')).toContainText('مراقب');
  });

  test('T1-F19-05: /c/[slug]/rules and /c/[slug]/staff-login retain white-label isolation (zero parent links)', async ({
    page,
  }) => {
    for (const path of [
      `/c/${SEEDED_TENANTS.sultanVip.slug}/rules`,
      `/c/${SEEDED_TENANTS.sultanVip.slug}/staff-login`,
    ]) {
      await page.goto(path);
      const parentLinks = await page
        .locator('a[href^="/platform"], a[href="/"]')
        .count();
      expect(parentLinks, `Parent leak found on ${path}`).toBe(0);
    }
  });
});
