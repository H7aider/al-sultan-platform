import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  tenantCookieName,
  uniqueId,
  uniqueSlug,
} from '../helpers/env';

function getEarliestGitCommitSec(targetPath: string): number | null {
  if (!existsSync(resolve(process.cwd(), '.git'))) return null;
  try {
    const out = execFileSync(
      'git',
      ['log', '--reverse', '--format=%ct', '--', targetPath],
      { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    if (!out) return null;
    const firstLine = out.split(/\r?\n/)[0]?.trim();
    const parsed = firstLine ? Number.parseInt(firstLine, 10) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function collectEarliestSrcMtimeMs(dirPath: string): number {
  let earliest = Number.POSITIVE_INFINITY;
  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const subEarliest = collectEarliestSrcMtimeMs(full);
      if (subEarliest < earliest) earliest = subEarliest;
    } else if (entry.isFile()) {
      const mtime = statSync(full).mtimeMs;
      if (mtime < earliest) earliest = mtime;
    }
  }
  return earliest;
}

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

test.describe('Tier 2 — F1 Boundaries: Reference Research & Legacy Route Hygiene', () => {
  const researchPath = resolve(process.cwd(), 'docs', 'REFERENCE_RESEARCH.md');

  test('T2-F1-01: Research doc contains zero placeholder tokens (TODO, TBD, lorem ipsum)', async () => {
    expect(existsSync(researchPath)).toBe(true);
    const content = readFileSync(researchPath, 'utf8');
    expect(content).not.toMatch(/\b(TODO|TBD|FIXME|XXX)\b/);
    expect(content.toLowerCase()).not.toContain('lorem ipsum');
  });

  test('T2-F1-02: Research doc documents explicit HTTP evidence/DOM selectors for all 3 references', async () => {
    const content = readFileSync(researchPath, 'utf8');
    expect(content).toContain('200 OK');
    expect(content.toLowerCase()).toContain('iraqiachat.com');
    expect(content.toLowerCase()).toContain('jawalhost.com');
    expect(content).toMatch(/bnotah\.net|bnotah\.com|بنوتة/i);
    expect(content).toMatch(/\.js|\.css|bytes|بايت|#/i);
  });

  test('T2-F1-03: Research doc timestamp precedes earliest application source file timestamp', async () => {
    const researchCommitSec = getEarliestGitCommitSec('docs/REFERENCE_RESEARCH.md');
    const earliestSrcCommitSec = getEarliestGitCommitSec('src');

    if (researchCommitSec !== null && earliestSrcCommitSec !== null) {
      expect(researchCommitSec).toBeLessThanOrEqual(earliestSrcCommitSec);
    } else {
      const researchStat = statSync(researchPath);
      const srcDir = resolve(process.cwd(), 'src');
      const earliestSrcMtimeMs = collectEarliestSrcMtimeMs(srcDir);

      expect(Number.isFinite(earliestSrcMtimeMs)).toBe(true);
      expect(researchStat.mtimeMs).toBeLessThanOrEqual(earliestSrcMtimeMs);
    }

    const content = readFileSync(researchPath, 'utf8');
    expect(content).toContain('2026-11-26');
  });

  test('T2-F1-04: Research doc is strictly UTF-8 valid with intact Arabic text', async () => {
    const rawBuffer = readFileSync(researchPath);
    const decoded = rawBuffer.toString('utf8');
    expect(decoded).not.toContain('\uFFFD');
    expect(Buffer.from(decoded, 'utf8').equals(rawBuffer)).toBe(true);
    const arabicChars = decoded.match(/[\u0600-\u06FF]/g) ?? [];
    expect(arabicChars.length).toBeGreaterThanOrEqual(500);
    expect(decoded).toMatch(/[\u0600-\u06FF]{3,}(?:\s+[\u0600-\u06FF]{2,}){5,}/);
  });

  test('T2-F1-05: Legacy reference paths (/cp, /x3.js, /fadmn) do not leak or confuse platform routes (404)', async ({
    request,
  }) => {
    for (const legacyPath of ['/cp', '/x3.js', '/fadmn']) {
      const res = await request.get(`${BASE_URL}${legacyPath}`);
      expect(res.status(), `Expected 404 for legacy path ${legacyPath}`).toBe(404);
    }
  });
});

test.describe('Tier 2 — F2 Boundaries: TiDB Multi-Tenant Persistence & Concurrency', () => {
  test('T2-F2-01: Long Arabic message near max length (1800+ chars) + multi-byte emojis stores without SQL truncation', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const marker = uniqueId('long');
    const repeatedArabic = 'السَّلَامُ عَلَيْكُمْ وَرَحْمَةُ اللَّهِ 👑🔥🌹 '.repeat(45);
    const longContent = `${marker} ${repeatedArabic}`.slice(0, 1950);

    const sendRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: longContent },
    });
    expect(sendRes.status()).toBe(201);

    const listRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/messages?afterId=0`,
      { headers: tenantHeaders(member.token) }
    );
    expect(listRes.status()).toBe(200);
    const body = (await listRes.json()) as {
      messages: Array<{ content: string }>;
    };
    const stored = body.messages.find((m) => m.content.includes(marker));
    expect(stored).toBeDefined();
    expect(stored?.content).toBe(longContent);
    expect(stored?.content.length).toBe(longContent.length);
  });

  test('T2-F2-02: Case-insensitive slug lookup normalizes cleanly across TiDB utf8mb4_bin collation', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const slug = uniqueSlug('casetest');
    const { tenant } = await provisionTenantViaSuperAdmin(request, { slug });
    const member = await apiTenantRegister(request, tenant.slug);

    const mixedSlug = tenant.slug.toUpperCase();
    const syncRes = await request.get(
      `${BASE_URL}/api/t/${encodeURIComponent(mixedSlug)}/sync`,
      { headers: tenantHeaders(member.token) }
    );
    expect(syncRes.status()).toBe(200);

    const pageRes = await page.goto(`/c/${encodeURIComponent(mixedSlug)}`);
    expect(pageRes?.status()).toBe(200);
    await expect(page.locator('h1')).toContainText(tenant.name);
  });

  test('T2-F2-03: Concurrent writes (burst of 10 parallel messages) preserve monotonic distinct IDs without drops', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const batchTag = uniqueId('burst');
    const payloads = Array.from({ length: 10 }, (_, idx) =>
      request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: `${batchTag}_msg_${idx}` },
      })
    );
    const responses = await Promise.all(payloads);
    const createdIds: number[] = [];
    for (const res of responses) {
      expect(res.status()).toBe(201);
      const data = (await res.json()) as { message: { id: number } };
      createdIds.push(data.message.id);
    }

    expect(new Set(createdIds).size).toBe(10);

    const syncRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/messages?afterId=0`,
      { headers: tenantHeaders(member.token) }
    );
    expect(syncRes.status()).toBe(200);
    const listData = (await syncRes.json()) as {
      messages: Array<{ id: number; content: string }>;
    };
    const matching = listData.messages.filter((m) => m.content.startsWith(batchTag));
    expect(matching).toHaveLength(10);
    for (let i = 1; i < matching.length; i += 1) {
      expect(matching[i].id).toBeGreaterThan(matching[i - 1].id);
    }
  });

  test('T2-F2-04: Cleaning up expired temporary rooms does not affect permanent rooms in TiDB', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const tempRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      data: { name: `مؤقتة_${uniqueId('tr')}`, isTemporary: true },
    });
    expect(tempRes.status()).toBe(201);
    const { room: tempRoom } = (await tempRes.json()) as { room: { id: number } };

    const member = await apiTenantRegister(request, tenant.slug);
    const joinTemp = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${tempRoom.id}/join`,
      { headers: tenantHeaders(member.token), data: {} }
    );
    expect(joinTemp.status()).toBe(200);

    // Join back to default permanent room -> temp room becomes empty and cleans up
    const joinDefault = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${defaultRoomId}/join`,
      { headers: tenantHeaders(member.token), data: {} }
    );
    expect(joinDefault.status()).toBe(200);

    const roomsRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      headers: tenantHeaders(member.token),
    });
    expect(roomsRes.status()).toBe(200);
    const roomsData = (await roomsRes.json()) as {
      rooms: Array<{ id: number; isTemporary: boolean; name: string }>;
    };
    expect(roomsData.rooms.some((r) => r.id === defaultRoomId)).toBe(true);
    expect(roomsData.rooms.filter((r) => !r.isTemporary).length).toBeGreaterThanOrEqual(3);
  });

  test('T2-F2-05: Sync with future cursor afterMessageId=999999999 returns empty delta (200 OK), never 500', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const res = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/sync?afterMessageId=999999999&afterPmId=999999999`,
      { headers: tenantHeaders(member.token) }
    );
    expect(res.status()).toBe(200);
    const body = (await res.json()) as {
      messages: unknown[];
      privateMessages: unknown[];
    };
    expect(body.messages).toEqual([]);
    expect(body.privateMessages).toEqual([]);
  });
});

test.describe('Tier 2 — F3 Boundaries: Tenant-Scoped Auth & Cross-Tenant Isolation', () => {
  test('T2-F3-01: Cross-Tenant Cookie/JWT Spoofing returns 401 (only A cookie) and 403 CROSS_TENANT_TOKEN (A JWT sent to B)', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const ctx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const regA = await apiTenantRegister(ctx.request, tA.tenant.slug);

      // 1. Only Tenant A cookie present -> Tenant B endpoints return 401
      const bSyncNoToken = await ctx.request.get(
        `${BASE_URL}/api/t/${tB.tenant.slug}/sync`
      );
      expect(bSyncNoToken.status()).toBe(401);

      const bMsgNoToken = await ctx.request.post(
        `${BASE_URL}/api/t/${tB.tenant.slug}/messages`,
        { data: { kind: 'text', content: 'اختراق' } }
      );
      expect(bMsgNoToken.status()).toBe(401);

      // 2. Tenant A JWT forwarded in Authorization: Bearer to Tenant B -> 403 CROSS_TENANT_TOKEN
      const bearerCrossSync = await ctx.request.get(
        `${BASE_URL}/api/t/${tB.tenant.slug}/sync`,
        { headers: tenantHeaders(regA.token) }
      );
      expect(bearerCrossSync.status()).toBe(403);
      const bearerErr = (await bearerCrossSync.json()) as { code: string };
      expect(bearerErr.code).toBe('CROSS_TENANT_TOKEN');

      const bearerCrossMsg = await ctx.request.post(
        `${BASE_URL}/api/t/${tB.tenant.slug}/messages`,
        {
          headers: tenantHeaders(regA.token),
          data: { kind: 'text', content: 'رسالة عابرة للمستأجرين' },
        }
      );
      expect(bearerCrossMsg.status()).toBe(403);

      // 3. Tenant A JWT stuffed into Tenant B cookie name -> 403 CROSS_TENANT_TOKEN
      await ctx.addCookies([
        {
          name: tenantCookieName(tB.tenant.slug),
          value: regA.token,
          url: BASE_URL,
          httpOnly: true,
        },
      ]);
      const cookieCrossSync = await ctx.request.get(
        `${BASE_URL}/api/t/${tB.tenant.slug}/sync`
      );
      expect(cookieCrossSync.status()).toBe(403);
      const cookieErr = (await cookieCrossSync.json()) as { code: string };
      expect(cookieErr.code).toBe('CROSS_TENANT_TOKEN');
    } finally {
      await ctx.close();
    }
  });

  test('T2-F3-02: Cross-Tenant Body Injection (tenantId: tenantB.id while authed to A) never touches Tenant B', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const memA = await apiTenantRegister(request, tA.tenant.slug);
    const memB = await apiTenantRegister(request, tB.tenant.slug);

    const injectedContent = `حقن معرف مستأجر ${uniqueId('inj')}`;
    const postRes = await request.post(
      `${BASE_URL}/api/t/${tA.tenant.slug}/messages`,
      {
        headers: tenantHeaders(memA.token),
        data: {
          tenantId: tB.tenant.id,
          roomId: tB.defaultRoomId,
          kind: 'text',
          content: injectedContent,
        },
      }
    );
    // Even if tenantId is ignored or roomId triggers 404/403, Tenant B must never receive the message
    expect([201, 400, 403, 404]).toContain(postRes.status());

    const bMsgs = await request.get(
      `${BASE_URL}/api/t/${tB.tenant.slug}/messages?afterId=0`,
      { headers: tenantHeaders(memB.token) }
    );
    expect(bMsgs.status()).toBe(200);
    const bData = (await bMsgs.json()) as { messages: Array<{ content: string }> };
    expect(bData.messages.some((m) => m.content === injectedContent)).toBe(false);
  });

  test('T2-F3-03: Tampered/invalid-signature JWT cookie on tenant & platform endpoints returns 401', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const cleanCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const reg = await apiTenantRegister(cleanCtx.request, tenant.slug);
      const parts = reg.token.split('.');
      expect(parts.length).toBe(3);
      const tamperedSig = `${parts[0]}.${parts[1]}.invalidSignatureTamperedXYZ`;

      const tenantRes = await cleanCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync`,
        { headers: tenantHeaders(tamperedSig) }
      );
      expect(tenantRes.status()).toBe(401);

      const platRes = await cleanCtx.request.get(
        `${BASE_URL}/api/platform/super-admin/tenants`,
        { headers: { cookie: `alsultan_platform_session=${tamperedSig}` } }
      );
      expect(platRes.status()).toBe(401);
    } finally {
      await cleanCtx.close();
    }
  });

  test('T2-F3-04: Revoked/expired session token is rejected cleanly with 401 and forces re-login', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const reg = await apiTenantRegister(memCtx.request, tenant.slug);
      // Logout revokes the active session in tenant_sessions
      const logoutRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/auth/logout`,
        { headers: tenantHeaders(reg.token) }
      );
      expect(logoutRes.status()).toBe(200);

      // Re-using old JWT after logout/revocation must fail with 401
      const afterLogout = await memCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync`,
        { headers: tenantHeaders(reg.token) }
      );
      expect(afterLogout.status()).toBe(401);

      // Malformed / expired-looking token also rejected with 401
      const expiredHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const expiredPayload = Buffer.from(
        JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 3600, tenantId: tenant.id })
      ).toString('base64url');
      const expiredRes = await memCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync`,
        { headers: tenantHeaders(`${expiredHeader}.${expiredPayload}.bad`) }
      );
      expect(expiredRes.status()).toBe(401);

      // Re-login succeeds cleanly
      const relogin = await apiTenantLogin(memCtx.request, tenant.slug, {
        username: reg.username,
        password: reg.password,
      });
      expect(relogin.ok).toBe(true);
    } finally {
      await memCtx.close();
    }
  });

  test('T2-F3-05: Unauthenticated request to /api/t/[slug]/moderation/action and /admin/* returns 401', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);
    const memberId = await resolveMemberId(request, tenant.slug, member);

    const anonCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const modRes = await anonCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'kick_room', targetMemberId: memberId } }
      );
      expect(modRes.status()).toBe(401);

      const adminRes = await anonCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/analytics`
      );
      expect(adminRes.status()).toBe(401);
    } finally {
      await anonCtx.close();
    }
  });
});

test.describe('Tier 2 — F4 Boundaries: Arabic Normalization & Filter Engine Evasion', () => {
  test('T2-F4-01: Tatweel (ـ) evasion is normalized and caught by word filter', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const addFilter = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
      { data: { pattern: 'قمار', matchType: 'substring', action: 'block' } }
    );
    expect(addFilter.status()).toBe(201);

    const member = await apiTenantRegister(request, tenant.slug);
    const evadedRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/messages`,
      {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: 'موقع قـــمـــاـــر محجوب' },
      }
    );
    expect(evadedRes.status()).toBe(400);
    const err = (await evadedRes.json()) as { code: string };
    expect(err.code).toBe('WORD_FILTER_BLOCKED');
  });

  test('T2-F4-02: Heavy tashkeel + mixed Alef/Taa Marbuta/Alef Maqsura variants are normalized and caught', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const addFilter = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
      { data: { pattern: 'اعلانه كاذبى', matchType: 'substring', action: 'block' } }
    );
    expect(addFilter.status()).toBe(201);

    const member = await apiTenantRegister(request, tenant.slug);
    const heavyVariant = 'إِعْـلَاْنَـةٌ كَـاذِبَـيْ مضللة';
    const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: heavyVariant },
    });
    expect(res.status()).toBe(400);
  });

  test('T2-F4-03: Zero-width chars (\\u200B/\\u200C/\\u200D) and intra-word punctuation do not bypass filter', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: { pattern: 'احتيال', matchType: 'substring', action: 'block' },
    });

    const member = await apiTenantRegister(request, tenant.slug);
    const zwVariant = 'ا\u200Bح\u200Cت\u200Dي\uFEFFال مفضوح';
    const punctVariant = 'ا.ح-ت_ي*ا.ل صريح';

    for (const payload of [zwVariant, punctVariant]) {
      const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: payload },
      });
      expect(res.status()).toBe(400);
    }
  });

  test('T2-F4-04: Empty / whitespace-only word filter rule cannot be added (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    for (const badPattern of ['', '   ', '\t\n']) {
      const res = await request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
        { data: { pattern: badPattern, matchType: 'substring', action: 'block' } }
      );
      expect(res.status()).toBe(400);
    }
  });

  test('T2-F4-05: Invalid or unsupported regex pattern in Admin Word Filter is rejected (400) and RE2 linear-time patterns do not ReDoS', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    for (const unsafePattern of [
      '[unclosed_group',
      '(?<back>a)\\k<back>',
      '(a)\\1',
      '(?=a)a',
      'a{1000}',
    ]) {
      const res = await request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
        { data: { pattern: unsafePattern, matchType: 'regex', action: 'block' } }
      );
      expect(res.status(), `Expected 400 for unsafe regex ${unsafePattern}`).toBe(400);
    }

    // RE2JS compiles (a+)+$ safely in linear time without backtracking ReDoS
    const re2Res = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
      { data: { pattern: '(a+)+$', matchType: 'regex', action: 'block' } }
    );
    expect(re2Res.status()).toBe(201);

    const member = await apiTenantRegister(request, tenant.slug);
    const adversarialMsgRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/messages`,
      {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: `${'a'.repeat(500)}?` },
      }
    );
    expect(adversarialMsgRes.status()).toBe(201);

    const syncRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/sync`, {
      headers: tenantHeaders(member.token),
    });
    expect(syncRes.status()).toBe(200);
  });
});
