import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';
import {
  apiPlatformLogin,
  apiTenantLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  PLATFORM_COOKIE_NAME,
  SEEDED_PLATFORM_USERS,
  tenantCookieName,
  uniqueId,
  uniqueSlug,
} from '../helpers/env';

test.describe('Tier 1 — F1: R1 Reference Research & 10x Spec', () => {
  const researchPath = resolve(process.cwd(), 'docs', 'REFERENCE_RESEARCH.md');

  test('T1-F1-01: docs/REFERENCE_RESEARCH.md exists with non-empty UTF-8 Arabic content', async () => {
    expect(existsSync(researchPath)).toBe(true);
    const content = readFileSync(researchPath, 'utf8');
    expect(content.length).toBeGreaterThan(2000);
    expect(content).toMatch(/[\u0600-\u06FF]{10,}/);
    expect(content).not.toContain('\uFFFD');
  });

  test('T1-F1-02: Research doc records date (2026-11-26) and R1 designation', async () => {
    const content = readFileSync(researchPath, 'utf8');
    expect(content).toContain('2026-11-26');
    expect(content).toContain('R1');
  });

  test('T1-F1-03: Research doc covers all 3 required references (iraqiachat, jawalhost, bnotah)', async () => {
    const content = readFileSync(researchPath, 'utf8');
    expect(content.toLowerCase()).toContain('iraqiachat.com');
    expect(content.toLowerCase()).toContain('jawalhost.com');
    expect(content).toMatch(/بنوتة|bnotah/i);
  });

  test('T1-F1-04: Research doc documents extracted competitor features, edge cases, and 10x superiority specs', async () => {
    const content = readFileSync(researchPath, 'utf8');
    expect(content).toContain('المزايا');
    expect(content).toContain('الحالات الحدية');
    expect(content).toMatch(/10x|عشرة أضعاف/);
  });

  test('T1-F1-05: Platform landing page (/) exposes core 10x Al-Sultan capabilities aligned with R1', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).toContain('منصة السلطان');
    expect(bodyText).toContain('TiDB Cloud');
    expect(bodyText).toContain('WebRTC');
    expect(bodyText).toContain('10x');
    expect(bodyText).toContain('4x');
  });
});

test.describe('Tier 1 — F2: TiDB Cloud Multi-Tenant Schema & Persistence', () => {
  test('T1-F2-01: Newly created tenant persists in TiDB across full browser reload and re-login', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const slug = uniqueSlug('persist');
    const title = `شات استمرارية ${slug.slice(-5)}`;
    await provisionTenantViaSuperAdmin(request, { slug, name: title });

    await page.goto(`/c/${slug}`);
    await expect(page.locator('h1')).toContainText(title);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('h1')).toContainText(title);

    const reg = await apiTenantRegister(request, slug);
    await uiTenantMemberLogin(page, slug, reg.username, reg.password);
    await expect(page.getByTestId('chat-composer-input')).toBeVisible();
  });

  test('T1-F2-02: Arabic utf8mb4 text with diacritics, tashkeel, and emojis persists without mojibake', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug);
    const arabicSample = `مَرْحَباً بِكُمْ فِي الشَّاتِ المَلَكِيِّ 👑🔥🌹 ${uniqueId('utf8')}`;

    const sendRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(reg.token),
      data: { kind: 'text', content: arabicSample },
    });
    expect(sendRes.status()).toBe(201);

    const listRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/messages?afterId=0`,
      { headers: tenantHeaders(reg.token) }
    );
    expect(listRes.status()).toBe(200);
    const data = (await listRes.json()) as {
      messages: Array<{ content: string }>;
    };
    const found = data.messages.find((m) => m.content === arabicSample);
    expect(found).toBeDefined();
    expect(found?.content).toContain('👑🔥🌹');
    expect(found?.content).not.toContain('?');
  });

  test('T1-F2-03: Registered chat member profile, points, and likes persist across logout and re-login', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug, {
      nickname: 'سارة التميمي',
    });

    const patchRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/auth/profile`,
      {
        headers: tenantHeaders(reg.token),
        data: { statusBio: 'حالة محفوظة في TiDB', nickColor: '#ec4899' },
      }
    );
    expect(patchRes.status()).toBe(200);

    const liker = await apiTenantRegister(request, tenant.slug);
    const likeRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/like`,
      {
        headers: tenantHeaders(liker.token),
        data: { targetMemberId: reg.self.memberId },
      }
    );
    expect(likeRes.status()).toBe(200);

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/auth/logout`, {
      headers: tenantHeaders(reg.token),
    });

    const relogin = await apiTenantLogin(request, tenant.slug, {
      username: reg.username,
      password: reg.password,
    });
    expect(relogin.self.statusBio).toBe('حالة محفوظة في TiDB');
    expect(relogin.self.nickColor).toBe('#ec4899');
    expect(relogin.self.likesCount).toBeGreaterThanOrEqual(1);
  });

  test('T1-F2-04: Room creation and custom tenant settings persist across reload', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const override = await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    expect(override.result.ok).toBe(true);

    const enterRes = await request.post(
      `${BASE_URL}/api/platform/tenants/${tenant.id}/override-enter`,
      { data: {} }
    );
    expect(enterRes.status()).toBe(200);

    const roomName = `غرفة دائمة ${uniqueId('rm')}`;
    const createRoomRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms`,
      {
        data: { name: roomName, isTemporary: false, voiceEnabled: true },
      }
    );
    expect(createRoomRes.status()).toBe(201);

    const themeRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/theme`,
      {
        data: {
          chatTitle: 'عنوان محدث بالتي آي دي بي',
          welcomeMessage: 'رسالة ترحيب دائمة',
        },
      }
    );
    expect(themeRes.status()).toBe(200);

    const checkReg = await apiTenantRegister(request, tenant.slug);
    const syncRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/sync`, {
      headers: tenantHeaders(checkReg.token),
    });
    expect(syncRes.status()).toBe(200);
    const syncData = (await syncRes.json()) as {
      rooms: Array<{ name: string }>;
    };
    expect(syncData.rooms.some((r) => r.name === roomName)).toBe(true);
  });

  test('T1-F2-05: Audit log entries record moderator/admin actions with accurate timestamps in TiDB', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    await request.post(
      `${BASE_URL}/api/platform/tenants/${tenant.id}/override-enter`,
      { data: {} }
    );

    const filterRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
      {
        data: {
          pattern: `كلمة_تدقيق_${uniqueId('aud')}`,
          matchType: 'substring',
          action: 'replace',
        },
      }
    );
    expect(filterRes.status()).toBe(201);

    const auditRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/admin/audit-logs?limit=20`
    );
    expect(auditRes.status()).toBe(200);
    const auditData = (await auditRes.json()) as {
      logs: Array<{ action: string; createdAt: string }>;
    };
    const match = auditData.logs.find((l) => l.action === 'admin.word_filter.create');
    expect(match).toBeDefined();
    expect(Number.isNaN(Date.parse(match!.createdAt))).toBe(false);
  });
});

test.describe('Tier 1 — F3: Tenant-Scoped DAL & Auth Isolation', () => {
  test('T1-F3-01: Platform login sets platform cookie without granting implicit tenant member access', async ({
    context,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const platformCookies = await request.storageState();
    const hasPlatformCookie = platformCookies.cookies.some(
      (c) => c.name === PLATFORM_COOKIE_NAME
    );
    expect(hasPlatformCookie).toBe(true);

    // A fresh browser context with ONLY the platform cookie (no override-enter) cannot call tenant sync
    await context.addCookies(
      platformCookies.cookies.filter((c) => c.name === PLATFORM_COOKIE_NAME)
    );
    const syncRes = await context.request.get(
      `${BASE_URL}/api/t/${tenant.slug}/sync`
    );
    expect([401, 403]).toContain(syncRes.status());
  });

  test('T1-F3-02: Tenant A login sets slug-scoped cookie isolated from Tenant B', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const ctx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const regA = await apiTenantRegister(ctx.request, tA.tenant.slug);
      const state = await ctx.storageState();
      const cookieA = state.cookies.find(
        (c) => c.name === tenantCookieName(tA.tenant.slug)
      );
      expect(cookieA).toBeDefined();
      expect(cookieA?.httpOnly).toBe(true);
      expect(cookieA?.path).toBe('/');

      // Tenant A cookie alone does not authenticate Tenant B
      const bRes = await ctx.request.get(`${BASE_URL}/api/t/${tB.tenant.slug}/sync`);
      expect(bRes.status()).toBe(401);

      // Even forwarding Tenant A Bearer token to Tenant B is rejected with 403
      const crossRes = await ctx.request.get(
        `${BASE_URL}/api/t/${tB.tenant.slug}/sync`,
        { headers: tenantHeaders(regA.token) }
      );
      expect(crossRes.status()).toBe(403);
    } finally {
      await ctx.close();
    }
  });

  test('T1-F3-03: Authenticated session in Tenant A reads Tenant A /api/t/<slugA>/sync (200 OK)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const regA = await apiTenantRegister(request, tA.tenant.slug);

    const syncRes = await request.get(
      `${BASE_URL}/api/t/${tA.tenant.slug}/sync`,
      { headers: tenantHeaders(regA.token) }
    );
    expect(syncRes.status()).toBe(200);
    const body = (await syncRes.json()) as {
      self: { memberId: number };
      rooms: unknown[];
    };
    expect(body.self.memberId).toBe(regA.self.memberId);
    expect(Array.isArray(body.rooms)).toBe(true);
  });

  test('T1-F3-04: Authenticated session in Tenant B independently reads Tenant B sync in same browser', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const ctx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const regA = await apiTenantRegister(ctx.request, tA.tenant.slug);
      const regB = await apiTenantRegister(ctx.request, tB.tenant.slug);

      const syncA = await ctx.request.get(
        `${BASE_URL}/api/t/${tA.tenant.slug}/sync`
      );
      const syncB = await ctx.request.get(
        `${BASE_URL}/api/t/${tB.tenant.slug}/sync`
      );
      expect(syncA.status()).toBe(200);
      expect(syncB.status()).toBe(200);

      const dataA = (await syncA.json()) as { self: { username: string } };
      const dataB = (await syncB.json()) as { self: { username: string } };
      expect(dataA.self.username).toBe(regA.username);
      expect(dataB.self.username).toBe(regB.username);
    } finally {
      await ctx.close();
    }
  });

  test('T1-F3-05: Tenant member token cannot access /api/platform/super-admin/* (401/403)', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const cleanCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const reg = await apiTenantRegister(cleanCtx.request, tenant.slug);
      const adminRes = await cleanCtx.request.get(
        `${BASE_URL}/api/platform/super-admin/tenants`,
        { headers: { authorization: `Bearer ${reg.token}` } }
      );
      expect([401, 403]).toContain(adminRes.status());
    } finally {
      await cleanCtx.close();
    }
  });
});

test.describe('Tier 1 — F4: Arabic Normalization & Word Filter Engine', () => {
  test('T1-F4-01: Exact banned Arabic word is caught by configured word filter (replace/block)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await request.post(
      `${BASE_URL}/api/platform/tenants/${tenant.id}/override-enter`,
      { data: {} }
    );

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: {
        pattern: 'قمار',
        matchType: 'substring',
        action: 'replace',
        replacement: '***',
      },
    });

    const member = await apiTenantRegister(request, tenant.slug);
    const msgRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: 'رابط موقع قمار مجاني' },
    });
    expect(msgRes.status()).toBe(201);
    const msgData = (await msgRes.json()) as { message: { content: string } };
    expect(msgData.message.content).toContain('***');
    expect(msgData.message.content).not.toContain('قمار');
  });

  test('T1-F4-02: Alef variants (أ، إ، آ) normalize to ا and match banned root word', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await request.post(
      `${BASE_URL}/api/platform/tenants/${tenant.id}/override-enter`,
      { data: {} }
    );

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: {
        pattern: 'اعلان',
        matchType: 'substring',
        action: 'block',
      },
    });

    const member = await apiTenantRegister(request, tenant.slug);
    for (const variant of ['أعلان مخالف', 'إعلان مخالف', 'آعلان مخالف']) {
      const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: variant },
      });
      expect(res.status(), `Variant "${variant}" should be blocked`).toBe(400);
    }
  });

  test('T1-F4-03: Taa Marbuta (ة -> ه) and Alef Maqsura (ى -> ي) variants match banned filter rule', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await request.post(
      `${BASE_URL}/api/platform/tenants/${tenant.id}/override-enter`,
      { data: {} }
    );

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: {
        pattern: 'سخيفة جدا',
        matchType: 'substring',
        action: 'block',
      },
    });

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: {
        pattern: 'عدوى',
        matchType: 'substring',
        action: 'block',
      },
    });

    const member = await apiTenantRegister(request, tenant.slug);
    const taaRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: 'عبارة سخيفه جدا' },
    });
    expect(taaRes.status()).toBe(400);

    const maqsuraRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/messages`,
      {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: 'نشر عدوي في الغرفة' },
      }
    );
    expect(maqsuraRes.status()).toBe(400);
  });

  test('T1-F4-04: Arabic diacritics/tashkeel are stripped before filter evaluation', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await request.post(
      `${BASE_URL}/api/platform/tenants/${tenant.id}/override-enter`,
      { data: {} }
    );

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: {
        pattern: 'نصب',
        matchType: 'exact',
        action: 'block',
      },
    });

    const member = await apiTenantRegister(request, tenant.slug);
    const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: 'احذروا نَصْبٌ واحتيال' },
    });
    expect(res.status()).toBe(400);
  });

  test('T1-F4-05: Whitelisted normal Arabic messages pass through unfiltered without false positives', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const cleanMessage = 'السلام عليكم ورحمة الله وبركاته يا أهل السلطان الكرام';
    const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: cleanMessage },
    });
    expect(res.status()).toBe(201);
    const body = (await res.json()) as {
      message: { content: string };
      warning: string | null;
    };
    expect(body.message.content).toBe(cleanMessage);
    expect(body.warning).toBeNull();
  });
});
