import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantGuest,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiPlatformLogin,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_MEMBER_PASSWORD,
  SEEDED_PLATFORM_USERS,
  SEEDED_TENANTS,
  uniqueId,
} from '../helpers/env';
import { assertRtlAndNoOverflow } from '../helpers/rtl';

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

test.describe('Tier 2 — F10 Boundaries: Tenant Entry Validation & White-Label Zero-Leak', () => {
  test('T2-F10-01: Empty or whitespace-only nickname/credentials rejected on Guest/Member/Register endpoints', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const emptyGuest = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/guest`,
      { headers: tenantHeaders(), data: { nickname: '   ', country: 'SA' } }
    );
    expect(emptyGuest.status()).toBe(400);

    const emptyLogin = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/login`,
      { headers: tenantHeaders(), data: { username: '  ', password: '' } }
    );
    expect(emptyLogin.status()).toBe(400);

    const emptyReg = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/register`,
      {
        headers: tenantHeaders(),
        data: { username: uniqueId('u').slice(0, 20), nickname: '   ', password: 'Password#1' },
      }
    );
    expect(emptyReg.status()).toBe(400);
  });

  test('T2-F10-02: Overly long nickname (> 40 chars) is rejected cleanly without breaking RTL layout', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const longNick = 'أ'.repeat(55);
    const guestRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/guest`,
      { headers: tenantHeaders(), data: { nickname: longNick, country: 'SA' } }
    );
    expect(guestRes.status()).toBe(400);

    const regRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/register`,
      {
        headers: tenantHeaders(),
        data: {
          username: uniqueId('lng').slice(0, 20),
          nickname: longNick,
          password: 'Password#2026',
        },
      }
    );
    expect(regRes.status()).toBe(400);

    await page.goto(`/c/${tenant.slug}`);
    await page.getByPlaceholder('أدخل اسمك المستعار في الدردشة...').fill(longNick);
    await page.getByRole('button', { name: 'دخول كزائر' }).click();
    await assertRtlAndNoOverflow(page);
  });

  test('T2-F10-03: Guest Stealth Restriction: Guest tab has no Stealth toggle and forged stealth in API is ignored', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    await page.goto(`/c/${tenant.slug}`);
    await page.getByTestId('tab-guest').click();
    await expect(page.locator('#stealth')).toHaveCount(0);

    // Even if API caller attempts to pass isStealth: true to guest endpoint, stealth is never granted
    const guestRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/guest`,
      {
        headers: tenantHeaders(),
        data: { nickname: `زائر_${uniqueId('gs').slice(-5)}`, isStealth: true },
      }
    );
    expect(guestRes.status()).toBe(201);
    const guestData = (await guestRes.json()) as { token: string };

    const meRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/auth/me`, {
      headers: tenantHeaders(guestData.token),
    });
    expect(meRes.status()).toBe(200);
    const meData = (await meRes.json()) as { self: { isStealth: boolean; isGuest: boolean } };
    expect(meData.self.isGuest).toBe(true);
    expect(meData.self.isStealth).toBe(false);
  });

  test('T2-F10-04: Already-registered username on Register returns clear Arabic conflict (409)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const first = await apiTenantRegister(request, tenant.slug);

    const dupRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/register`,
      {
        headers: tenantHeaders(),
        data: {
          username: first.username,
          nickname: 'اسم_آخر',
          password: 'Password#2026',
        },
      }
    );
    expect(dupRes.status()).toBe(409);
    const err = (await dupRes.json()) as { error: string; code: string };
    expect(err.code).toBe('USERNAME_TAKEN');
    expect(err.error).toMatch(/[\u0600-\u06FF]/);
  });

  test('T2-F10-05: White-Label Zero-Leak Audit: /c/[slug] DOM, scripts, and lobby API expose zero parent/cross-tenant data', async ({
    page,
    request,
  }) => {
    await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}`);
    const htmlContent = await page.content();

    expect(htmlContent).not.toContain('/platform/super-admin');
    expect(htmlContent).not.toContain('/platform/support');
    expect(htmlContent).not.toContain('/platform/owner');
    expect(htmlContent).not.toContain(SEEDED_TENANTS.baghdadNights.slug);
    expect(htmlContent).not.toContain(SEEDED_TENANTS.baghdadNights.name);
    expect(htmlContent).not.toContain(SEEDED_PLATFORM_USERS.superAdmin.displayName);

    const parentNavLinks = await page.locator('a[href^="/platform"], a[href="/"]').count();
    expect(parentNavLinks).toBe(0);

    const lobbyRes = await request.get(
      `${BASE_URL}/api/t/${SEEDED_TENANTS.sultanVip.slug}/auth/lobby`
    );
    expect(lobbyRes.status()).toBe(200);
    const lobbyText = await lobbyRes.text();
    expect(lobbyText).not.toContain(SEEDED_TENANTS.baghdadNights.slug);
    expect(lobbyText).not.toContain('/platform/super-admin');
  });
});

test.describe('Tier 2 — F11 Boundaries: Responsive RTL Overflow, Wrapping & Themes', () => {
  test('T2-F11-01: Desktop Horizontal Overflow Check (1440x900) across /, /platform/login, /c/[slug], /admin, /rules', async ({
    page,
  }) => {
    for (const path of [
      '/',
      '/platform/login',
      `/c/${SEEDED_TENANTS.sultanVip.slug}`,
      `/c/${SEEDED_TENANTS.sultanVip.slug}/rules`,
    ]) {
      await page.goto(path);
      await assertRtlAndNoOverflow(page);
    }

    await uiPlatformLogin(page, SEEDED_PLATFORM_USERS.ownerFahad);
    await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}/admin`);
    await assertRtlAndNoOverflow(page);
  });

  test('T2-F11-02: Mobile Horizontal Overflow Check (390x844) and bottom nav non-overlap', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const mobileCtx = await browser.newContext({
      baseURL: BASE_URL,
      locale: 'ar-SA',
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await mobileCtx.newPage();
      await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
      await assertRtlAndNoOverflow(page, {
        navSelector: 'nav[aria-label="التنقل السفلي"] button',
      });
    } finally {
      await mobileCtx.close();
    }
  });

  test('T2-F11-03: Long unbroken Latin/URL string wraps cleanly without horizontal overflow', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const longUrl = `https://example.com/${'a1b2c3d4e5'.repeat(22)}`;
    const sendRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: longUrl },
    });
    expect(sendRes.status()).toBe(201);

    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await expect(page.getByTestId('chat-feed')).toContainText('https://example.com/');
    await assertRtlAndNoOverflow(page);
  });

  test('T2-F11-04: Non-existent /c/nonexistent-tenant-999 renders clean Arabic white-label 404 without stack trace', async ({
    page,
  }) => {
    const res = await page.goto('/c/nonexistent-tenant-999');
    expect([200, 404]).toContain(res?.status() ?? 0);
    await expect(page.getByText('الشات غير موجود أو تم أرشفته')).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain('at Object.');
    expect(html).not.toContain('TypeError:');
    expect(await page.locator('a[href^="/platform"]').count()).toBe(0);
  });

  test('T2-F11-05: Rapid theme preset switching preserves RTL alignment and zero overflow', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const state = await request.storageState();
    await page.context().addCookies(state.cookies);

    for (const preset of ['royal-dark', 'rose-banoota', 'tech-blue']) {
      const patchRes = await request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/admin/theme`,
        { data: { themePreset: preset } }
      );
      expect(patchRes.status()).toBe(200);
      await page.goto(`/c/${tenant.slug}`);
      await expect(page.locator(`[data-tenant-slug="${tenant.slug}"]`)).toHaveAttribute(
        'data-theme-preset',
        preset
      );
      await assertRtlAndNoOverflow(page);
    }
  });
});

test.describe('Tier 2 — F12 Boundaries: Room Gates, Capacity, Auto-Delete & Message Validation', () => {
  test('T2-F12-01: Temporary Room Auto-Delete removes empty temp room on next sync/rooms list', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const tempName = `غرفة_مؤقتة_${uniqueId('td').slice(-5)}`;
    const createRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      data: { name: tempName, isTemporary: true },
    });
    expect(createRes.status()).toBe(201);
    const { room } = (await createRes.json()) as { room: { id: number } };

    const member = await apiTenantRegister(request, tenant.slug);
    const joinRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
      { headers: tenantHeaders(member.token), data: {} }
    );
    expect(joinRes.status()).toBe(200);

    // Leave temporary room -> falls back to default room and triggers temp room cleanup
    const leaveRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/leave`,
      { headers: tenantHeaders(member.token) }
    );
    expect(leaveRes.status()).toBe(200);
    const leaveData = (await leaveRes.json()) as { fallbackRoomId: number };
    expect(leaveData.fallbackRoomId).toBe(defaultRoomId);

    const syncRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/sync`, {
      headers: tenantHeaders(member.token),
    });
    expect(syncRes.status()).toBe(200);
    const syncData = (await syncRes.json()) as {
      rooms: Array<{ id: number; name: string }>;
    };
    expect(syncData.rooms.some((r) => r.id === room.id)).toBe(false);
  });

  test('T2-F12-02: Wrong password on password-protected room rejects entry (403) and keeps user in previous room', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const createRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      data: { name: `محمية_${uniqueId('pw')}`, password: 'Correct#Password1', isTemporary: false },
    });
    expect(createRes.status()).toBe(201);
    const { room } = (await createRes.json()) as { room: { id: number } };

    const member = await apiTenantRegister(request, tenant.slug);
    const wrongJoin = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
      { headers: tenantHeaders(member.token), data: { password: 'WrongPassword' } }
    );
    expect(wrongJoin.status()).toBe(403);
    const errBody = (await wrongJoin.json()) as { code: string };
    expect(errBody.code).toBe('ROOM_PASSWORD_REQUIRED');

    const meRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/auth/me`, {
      headers: tenantHeaders(member.token),
    });
    const meData = (await meRes.json()) as { self: { currentRoomId: number } };
    expect(meData.self.currentRoomId).toBe(defaultRoomId);
  });

  test('T2-F12-03: Likes-Gated Room blocks member with insufficient likes (403) while Owner/Super bypasses gate', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const createRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      headers: tenantHeaders(adminToken!),
      data: { name: `نخبة_${uniqueId('lk')}`, minLikes: 50, isTemporary: false },
    });
    expect(createRes.status()).toBe(201);
    const { room } = (await createRes.json()) as { room: { id: number } };

    const member = await apiTenantRegister(request, tenant.slug);
    const deniedJoin = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
      { headers: tenantHeaders(member.token), data: {} }
    );
    expect(deniedJoin.status()).toBe(403);
    const err = (await deniedJoin.json()) as { code: string };
    expect(err.code).toBe('MIN_LIKES_REQUIRED');

    const superJoin = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
      { headers: tenantHeaders(adminToken!), data: {} }
    );
    expect(superJoin.status()).toBe(200);
  });

  test('T2-F12-04: Room maxUsers capacity reached (maxUsers = 2) blocks 3rd regular member cleanly (403)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const createRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      data: { name: `محدودة_${uniqueId('cap')}`, maxUsers: 2, isTemporary: false },
    });
    expect(createRes.status()).toBe(201);
    const { room } = (await createRes.json()) as { room: { id: number } };

    const m1 = await apiTenantRegister(request, tenant.slug);
    const m2 = await apiTenantRegister(request, tenant.slug);
    const m3 = await apiTenantRegister(request, tenant.slug);

    expect(
      (
        await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`, {
          headers: tenantHeaders(m1.token),
          data: {},
        })
      ).status()
    ).toBe(200);

    expect(
      (
        await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`, {
          headers: tenantHeaders(m2.token),
          data: {},
        })
      ).status()
    ).toBe(200);

    const thirdJoin = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${room.id}/join`,
      { headers: tenantHeaders(m3.token), data: {} }
    );
    expect(thirdJoin.status()).toBe(403);
    const err = (await thirdJoin.json()) as { code: string };
    expect(err.code).toBe('ROOM_FULL');
  });

  test('T2-F12-05: Empty/blank chat message or oversized message (> 4000 chars) is rejected without entering feed', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const emptyRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: '   \n\t  ' },
    });
    expect(emptyRes.status()).toBe(400);

    const oversizedMarker = uniqueId('ovr');
    const oversized = `${oversizedMarker}${'س'.repeat(4050)}`;
    const bigRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: oversized },
    });
    expect(bigRes.status()).toBe(400);

    const feedRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/messages?afterId=0`,
      { headers: tenantHeaders(member.token) }
    );
    const feedData = (await feedRes.json()) as { messages: Array<{ content: string }> };
    expect(feedData.messages.some((m) => m.content.includes(oversizedMarker))).toBe(false);
  });
});

test.describe('Tier 2 — F13 Boundaries: XSS Safety, Auto-Mod Escalation, Mute, Freeze & Deletion', () => {
  test('T2-F13-01: XSS Injection Safety renders script/onerror payloads as literal text without executing JS', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const xssPayload1 = `<img src=x onerror="window.__xssChat1=1"> ${uniqueId('x1')}`;
    const xssPayload2 = `<script>window.__xssChat2=1</script> ${uniqueId('x2')}`;

    for (const payload of [xssPayload1, xssPayload2]) {
      const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: payload },
      });
      expect(res.status()).toBe(201);
    }

    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await expect(page.getByTestId('chat-feed')).toContainText('<img src=x');
    await expect(page.getByTestId('chat-feed')).toContainText('<script>');

    const flags = await page.evaluate(() => ({
      x1: (window as unknown as { __xssChat1?: number }).__xssChat1,
      x2: (window as unknown as { __xssChat2?: number }).__xssChat2,
    }));
    expect(flags.x1).toBeUndefined();
    expect(flags.x2).toBeUndefined();
  });

  test('T2-F13-02: Auto-mod escalation: mute and ban word filter actions trigger automatic enforcement', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: { pattern: 'كلمه_كتم', matchType: 'substring', action: 'mute', muteDurationMinutes: 10 },
    });
    await request.post(`${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`, {
      data: { pattern: 'كلمه_حظر', matchType: 'substring', action: 'ban' },
    });

    const m1 = await apiTenantRegister(request, tenant.slug);
    const muteTrigger = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(m1.token),
      data: { kind: 'text', content: 'تجربة كلمه_كتم التلقائية' },
    });
    expect(muteTrigger.status()).toBe(403);
    expect(((await muteTrigger.json()) as { code: string }).code).toBe('WORD_FILTER_MUTED');

    const m2 = await apiTenantRegister(request, tenant.slug);
    const banTrigger = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(m2.token),
      data: { kind: 'text', content: 'تجربة كلمه_حظر التلقائية' },
    });
    expect(banTrigger.status()).toBe(403);
    expect(((await banTrigger.json()) as { code: string }).code).toBe('WORD_FILTER_BAN');
  });

  test('T2-F13-03: Muted member attempting to send chat message receives 403 MEMBER_MUTED with duration details', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const member = await apiTenantRegister(request, tenant.slug);
    const memberId = await resolveMemberId(request, tenant.slug, member);

    const muteRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
      {
        headers: tenantHeaders(adminToken!),
        data: { action: 'mute_user', targetMemberId: memberId, durationMinutes: 15 },
      }
    );
    expect(muteRes.status()).toBe(200);

    const sendWhileMuted = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/messages`,
      {
        headers: tenantHeaders(member.token),
        data: { kind: 'text', content: 'محاولة كتابة أثناء الكتم' },
      }
    );
    expect(sendWhileMuted.status()).toBe(403);
    const err = (await sendWhileMuted.json()) as {
      code: string;
      details?: { isMutedUntil?: string };
    };
    expect(err.code).toBe('MEMBER_MUTED');
    expect(typeof err.details?.isMutedUntil).toBe('string');
  });

  test('T2-F13-04: Frozen room blocks regular member messages (403) while allowing Owner/Admin messages (201)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const member = await apiTenantRegister(request, tenant.slug);

    const freezeRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/rooms/${defaultRoomId}/freeze`,
      {
        headers: tenantHeaders(adminToken!),
        data: { isFrozen: true },
      }
    );
    expect(freezeRes.status()).toBe(200);

    const blockedMsg = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/messages`,
      {
        headers: tenantHeaders(member.token),
        data: { roomId: defaultRoomId, kind: 'text', content: 'رسالة أثناء التجميد' },
      }
    );
    expect(blockedMsg.status()).toBe(403);
    expect(((await blockedMsg.json()) as { code: string }).code).toBe('ROOM_FROZEN');

    const adminMsg = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/messages`,
      {
        headers: tenantHeaders(adminToken!),
        data: { roomId: defaultRoomId, kind: 'text', content: 'توجيه إداري أثناء التجميد' },
      }
    );
    expect(adminMsg.status()).toBe(201);
  });

  test('T2-F13-05: Deleting a message removes it from feed and deleting non-existent message returns 404', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const sendRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: { kind: 'text', content: `رسالة مؤقتة للحذف ${uniqueId('del')}` },
    });
    expect(sendRes.status()).toBe(201);
    const { message } = (await sendRes.json()) as { message: { id: number } };

    const delRes = await request.delete(
      `${BASE_URL}/api/t/${tenant.slug}/messages/${message.id}`,
      { headers: tenantHeaders(member.token) }
    );
    expect(delRes.status()).toBe(200);

    const listAfter = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/messages?afterId=0`,
      { headers: tenantHeaders(member.token) }
    );
    const listData = (await listAfter.json()) as { messages: Array<{ id: number }> };
    expect(listData.messages.some((m) => m.id === message.id)).toBe(false);

    // Deleting already-deleted or non-existent message returns 404
    const notFoundDel = await request.delete(
      `${BASE_URL}/api/t/${tenant.slug}/messages/999999999`,
      { headers: tenantHeaders(member.token) }
    );
    expect(notFoundDel.status()).toBe(404);
  });
});

void apiTenantGuest;
void SEEDED_MEMBER_PASSWORD;
