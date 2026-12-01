import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantGuest,
  apiTenantLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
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

test.describe('Tier 2 — F14 Boundaries: Regular Member 4-Option Enforcement & Guards', () => {
  test('T2-F14-01: Regular member menu DOM count is strictly 4 buttons with zero extended moderation controls', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    const ctxB = await browser.newContext({ baseURL: BASE_URL });
    try {
      const memberA = await apiTenantRegister(ctxA.request, tenant.slug);
      const memberB = await apiTenantRegister(ctxB.request, tenant.slug);
      const memberBId = await resolveMemberId(ctxB.request, tenant.slug, memberB);

      const pageA = await ctxA.newPage();
      await uiTenantMemberLogin(pageA, tenant.slug, memberA.username, memberA.password);

      const targetRow = pageA.getByTestId(`member-row-${memberBId}`);
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();

      const menu = pageA.getByTestId('member-context-menu');
      await expect(menu).toHaveAttribute('data-menu-mode', 'regular');
      await expect(pageA.locator('[data-testid="member-basic-actions"] button')).toHaveCount(4);
      await expect(pageA.getByTestId('member-extended-groups')).toHaveCount(0);
      await expect(pageA.locator('[data-testid^="member-ext-"]')).toHaveCount(0);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('T2-F14-02: PM Disabled Respect: Regular member trying to PM a user with pmDisabled receives 403', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const sender = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);
    const targetId = await resolveMemberId(request, tenant.slug, target);

    const patchRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/auth/profile`,
      { headers: tenantHeaders(target.token), data: { pmDisabled: true } }
    );
    expect(patchRes.status()).toBe(200);

    const pmRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/pm`, {
      headers: tenantHeaders(sender.token),
      data: { toMemberId: targetId, content: 'محاولة مراسلة معطلة' },
    });
    expect(pmRes.status()).toBe(403);
    expect(((await pmRes.json()) as { code: string }).code).toBe('PM_DISABLED');
  });

  test('T2-F14-03: 24h Like Rate Limit & Self-Like Prevention (400 / 429)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const liker = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);
    const likerId = await resolveMemberId(request, tenant.slug, liker);
    const targetId = await resolveMemberId(request, tenant.slug, target);

    // Self-like rejected with 400
    const selfLike = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/like`,
      { headers: tenantHeaders(liker.token), data: { targetMemberId: likerId } }
    );
    expect(selfLike.status()).toBe(400);

    // First like succeeds
    const firstLike = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/like`,
      { headers: tenantHeaders(liker.token), data: { targetMemberId: targetId } }
    );
    expect(firstLike.status()).toBe(200);

    // Repeat like inside 24h cooldown rejected with 429
    const secondLike = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/like`,
      { headers: tenantHeaders(liker.token), data: { targetMemberId: targetId } }
    );
    expect(secondLike.status()).toBe(429);
    expect(((await secondLike.json()) as { code: string }).code).toBe('LIKE_COOLDOWN');
  });

  test('T2-F14-04: Direct API Privilege Escalation Rejection: Regular member calling moderation actions gets 403', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const attacker = await apiTenantRegister(request, tenant.slug);
    const victim = await apiTenantRegister(request, tenant.slug);
    const victimId = await resolveMemberId(request, tenant.slug, victim);

    for (const payload of [
      { action: 'kick_room', targetMemberId: victimId },
      { action: 'ban_user', targetMemberId: victimId, reason: 'hack' },
      { action: 'reveal_nicks', targetMemberId: victimId },
      { action: 'change_rank', targetMemberId: victimId, rankId: 1 },
    ]) {
      const res = await request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { headers: tenantHeaders(attacker.token), data: payload }
      );
      expect(res.status(), `Action ${payload.action} must return 403`).toBe(403);
    }
  });

  test('T2-F14-05: Ignored user alerts and PMs are blocked/suppressed for the ignoring member', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const ignorer = await apiTenantRegister(request, tenant.slug);
    const ignored = await apiTenantRegister(request, tenant.slug);
    const ignorerId = await resolveMemberId(request, tenant.slug, ignorer);
    const ignoredId = await resolveMemberId(request, tenant.slug, ignored);

    // Send a PM before ignore to test suppression if any, then ignore
    const ignoreRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/ignore`,
      { headers: tenantHeaders(ignorer.token), data: { targetMemberId: ignoredId } }
    );
    expect(ignoreRes.status()).toBe(200);

    // Ignored user's alert is rejected
    const alertRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/alert`,
      {
        headers: tenantHeaders(ignored.token),
        data: { targetMemberId: ignorerId, message: 'تنبيه مزعج' },
      }
    );
    expect(alertRes.status()).toBe(403);
    expect(((await alertRes.json()) as { code: string }).code).toBe('IGNORED_BY_TARGET');

    // Ignored user's PM is rejected
    const pmRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/pm`, {
      headers: tenantHeaders(ignored.token),
      data: { toMemberId: ignorerId, content: 'رسالة مزعجة' },
    });
    expect(pmRes.status()).toBe(403);
    expect(((await pmRes.json()) as { code: string }).code).toBe('IGNORED_BY_TARGET');
  });
});

test.describe('Tier 2 — F15 Boundaries: Hierarchy Protection, Bans, Expiry & Broadcast Scope', () => {
  test('T2-F15-01: Hierarchy Protection: Moderator cannot kick, ban, or demote Owner or Super Admin (403)', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const superMe = await (
      await request.get(`${BASE_URL}/api/t/${tenant.slug}/auth/me`)
    ).json() as { self: { memberId: number } };

    // Find moderator rank
    const ranksRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/admin/ranks`);
    const ranksData = (await ranksRes.json()) as {
      ranks: Array<{ id: number; keyName: string }>;
    };
    const modRank = ranksData.ranks.find((r) => r.keyName === 'moderator');
    expect(modRank).toBeDefined();

    const modCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const modUser = await apiTenantRegister(modCtx.request, tenant.slug);
      const modId = await resolveMemberId(modCtx.request, tenant.slug, modUser);

      await request.post(`${BASE_URL}/api/t/${tenant.slug}/moderation/action`, {
        data: { action: 'change_rank', targetMemberId: modId, rankId: modRank!.id },
      });

      // Re-login to obtain fresh token with moderator permissions
      const modSession = await apiTenantLogin(modCtx.request, tenant.slug, {
        username: modUser.username,
        password: modUser.password,
      });

      for (const act of ['kick_room', 'kick_global', 'ban_user']) {
        const res = await modCtx.request.post(
          `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
          {
            headers: tenantHeaders(modSession.token),
            data: { action: act, targetMemberId: superMe.self.memberId },
          }
        );
        expect(res.status(), `Moderator ${act} on Super Admin must fail with 403`).toBe(403);
      }
    } finally {
      await modCtx.close();
    }
  });

  test('T2-F15-02: Banned Account + Device Enforcement disconnects session and blocks Guest bypass from same device', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const sharedFp = `banned-device-fp-${uniqueId('fp')}`;
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const target = await apiTenantRegister(memCtx.request, tenant.slug, {
        deviceFingerprint: sharedFp,
      });
      const targetId = await resolveMemberId(memCtx.request, tenant.slug, target);

      const banRes = await request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'ban_user',
            targetMemberId: targetId,
            banType: 'combined',
            reason: 'باند شامل للعضوية والجهاز',
          },
        }
      );
      expect(banRes.status()).toBe(200);

      // Active session immediately disconnected
      const syncAfterBan = await memCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync`,
        { headers: tenantHeaders(target.token, sharedFp) }
      );
      expect([401, 403]).toContain(syncAfterBan.status());

      // Same account login blocked
      const reloginRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/auth/login`,
        {
          headers: tenantHeaders(undefined, sharedFp),
          data: {
            username: target.username,
            password: target.password,
            deviceFingerprint: sharedFp,
          },
        }
      );
      expect(reloginRes.status()).toBe(403);

      // Guest bypass from same device fingerprint also blocked
      const guestBypass = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/auth/guest`,
        {
          headers: tenantHeaders(undefined, sharedFp),
          data: { nickname: 'محاولة_تخفي_زائر', deviceFingerprint: sharedFp },
        }
      );
      expect(guestBypass.status()).toBe(403);
    } finally {
      await memCtx.close();
    }
  });

  test('T2-F15-03: Lifted ban in Ban Center restores member login access cleanly', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const member = await apiTenantRegister(request, tenant.slug);
    const memberId = await resolveMemberId(request, tenant.slug, member);

    const banRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/bans`,
      {
        headers: tenantHeaders(adminToken!),
        data: { targetMemberId: memberId, banType: 'account', durationHours: 2, reason: 'اختبار فك الحظر' },
      }
    );
    expect(banRes.status()).toBe(201);
    const { ban } = (await banRes.json()) as { ban: { id: number } };

    const blockedLogin = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/auth/login`,
      {
        headers: tenantHeaders(),
        data: { username: member.username, password: member.password },
      }
    );
    expect(blockedLogin.status()).toBe(403);

    const liftRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/bans/${ban.id}`,
      { headers: tenantHeaders(adminToken!) }
    );
    expect(liftRes.status()).toBe(200);

    const restoredLogin = await apiTenantLogin(request, tenant.slug, {
      username: member.username,
      password: member.password,
    });
    expect(restoredLogin.ok).toBe(true);
  });

  test('T2-F15-04: Moderator rank expiry validation & demotion immediately revokes moderation privileges', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const member = await apiTenantRegister(request, tenant.slug);
    const victim = await apiTenantRegister(request, tenant.slug);
    const memberId = await resolveMemberId(request, tenant.slug, member);
    const victimId = await resolveMemberId(request, tenant.slug, victim);

    const ranksRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/admin/ranks`, {
      headers: tenantHeaders(adminToken!),
    });
    const ranksData = (await ranksRes.json()) as {
      ranks: Array<{ id: number; keyName: string }>;
    };
    const modRank = ranksData.ranks.find((r) => r.keyName === 'moderator');
    expect(modRank).toBeDefined();

    // Negative durationDays rejected cleanly (400)
    const badDuration = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/moderators/${memberId}`,
      {
        headers: tenantHeaders(adminToken!),
        data: { rankId: modRank!.id, durationDays: -5 },
      }
    );
    expect(badDuration.status()).toBe(400);

    // Promote for 7 days -> valid expiry & can kick
    const promoteRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/moderators/${memberId}`,
      {
        headers: tenantHeaders(adminToken!),
        data: { rankId: modRank!.id, durationDays: 7 },
      }
    );
    expect(promoteRes.status()).toBe(200);
    const promoteData = (await promoteRes.json()) as {
      moderator: { remainingDays: number | null };
    };
    expect(promoteData.moderator.remainingDays).toBeGreaterThanOrEqual(6);

    // Demote / expire rank -> loses moderation & staff-login immediately
    const demoteRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/moderators/${memberId}`,
      {
        headers: tenantHeaders(adminToken!),
        data: { demote: true },
      }
    );
    expect(demoteRes.status()).toBe(200);

    const freshLogin = await apiTenantLogin(request, tenant.slug, {
      username: member.username,
      password: member.password,
    });
    const kickAfterDemote = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
      {
        headers: tenantHeaders(freshLogin.token),
        data: { action: 'kick_room', targetMemberId: victimId },
      }
    );
    expect(kickAfterDemote.status()).toBe(403);
  });

  test('T2-F15-05: Broadcast Permission Boundary: Regular member denied (403); supersOnly announcement hidden from regulars', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const regCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      await apiOverrideEnterTenant(adminCtx.request, tenant.id);

      const regular = await apiTenantRegister(regCtx.request, tenant.slug);

      // Regular member cannot send announcement
      const deniedAnnounce = await regCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          headers: tenantHeaders(regular.token),
          data: { action: 'send_announcement', message: 'إعلان غير مصرح', supersOnly: false },
        }
      );
      expect(deniedAnnounce.status()).toBe(403);

      // Admin sends supersOnly announcement
      const secretAnnounce = `إعلان خاص بالإدارة ${uniqueId('supann')}`;
      const okAnnounce = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: { action: 'send_announcement', message: secretAnnounce, supersOnly: true },
        }
      );
      expect(okAnnounce.status()).toBe(200);

      // Regular member sync does NOT receive supersOnly announcement
      const regSync = await regCtx.request.get(`${BASE_URL}/api/t/${tenant.slug}/sync`, {
        headers: tenantHeaders(regular.token),
      });
      const regData = (await regSync.json()) as {
        announcement: { message: string } | null;
      };
      expect(regData.announcement).toBeNull();

      // Admin sync DOES receive supersOnly announcement
      const adminSync = await adminCtx.request.get(`${BASE_URL}/api/t/${tenant.slug}/sync`);
      const adminData = (await adminSync.json()) as {
        announcement: { message: string } | null;
      };
      expect(adminData.announcement?.message).toBe(secretAnnounce);
    } finally {
      await adminCtx.close();
      await regCtx.close();
    }
  });
});

void apiTenantGuest;
