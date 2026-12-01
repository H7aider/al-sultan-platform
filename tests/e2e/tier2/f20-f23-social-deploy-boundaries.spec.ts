import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantGuest,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  FORBIDDEN_SECRET_PATTERNS,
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

test.describe('Tier 2 — F20 Boundaries: Social Wall Validation, Isolation & Ownership', () => {
  test('T2-F20-01: Empty wall post (no text/media) and empty comment are rejected (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const emptyPost = await request.post(`${BASE_URL}/api/t/${tenant.slug}/wall/posts`, {
      headers: tenantHeaders(member.token),
      data: { content: '   ' },
    });
    expect(emptyPost.status()).toBe(400);

    const validPost = await request.post(`${BASE_URL}/api/t/${tenant.slug}/wall/posts`, {
      headers: tenantHeaders(member.token),
      data: { content: `منشور صالح ${uniqueId('wp')}` },
    });
    expect(validPost.status()).toBe(201);
    const { post } = (await validPost.json()) as { post: { id: number } };

    const emptyComment = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/comments`,
      { headers: tenantHeaders(member.token), data: { content: '  ' } }
    );
    expect(emptyComment.status()).toBe(400);
  });

  test('T2-F20-02: XSS payload in wall post or comment is safely escaped in DOM', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const xssPost = `<img src=x onerror="window.__wallXss=1"> ${uniqueId('wx')}`;
    const postRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/wall/posts`, {
      headers: tenantHeaders(member.token),
      data: { content: xssPost },
    });
    expect(postRes.status()).toBe(201);
    const { post } = (await postRes.json()) as { post: { id: number } };

    const xssCmt = `<script>window.__wallXss=2</script> ${uniqueId('cx')}`;
    const cmtRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/comments`,
      { headers: tenantHeaders(member.token), data: { content: xssCmt } }
    );
    expect(cmtRes.status()).toBe(201);

    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await page.getByRole('button', { name: 'الحائط' }).first().click();
    await expect(page.getByText(xssPost)).toBeVisible({ timeout: 10_000 });
    const wallXss = await page.evaluate(
      () => (window as unknown as { __wallXss?: number }).__wallXss
    );
    expect(wallXss).toBeUndefined();
  });

  test('T2-F20-03: Duplicate wall like toggles or prevents double-counting per user (max +1)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const author = await apiTenantRegister(request, tenant.slug);
    const liker = await apiTenantRegister(request, tenant.slug);

    const postRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/wall/posts`, {
      headers: tenantHeaders(author.token),
      data: { content: `منشور اختبار الإعجاب ${uniqueId('dl')}` },
    });
    expect(postRes.status()).toBe(201);
    const { post } = (await postRes.json()) as { post: { id: number } };

    const like1 = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/like`,
      { headers: tenantHeaders(liker.token) }
    );
    expect(like1.status()).toBe(200);
    const data1 = (await like1.json()) as { likesCount: number };
    expect(data1.likesCount).toBe(1);

    const like2 = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/like`,
      { headers: tenantHeaders(liker.token) }
    );
    expect([200, 409, 429]).toContain(like2.status());
    if (like2.status() === 200) {
      const data2 = (await like2.json()) as { likesCount: number };
      expect(data2.likesCount).toBeLessThanOrEqual(1);
    }
  });

  test('T2-F20-04: Cross-tenant wall isolation: Wall post in Tenant A never appears in Tenant B feed or podium', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const memA = await apiTenantRegister(request, tA.tenant.slug);
    const memB = await apiTenantRegister(request, tB.tenant.slug);
    const secretPost = `منشور حصري للمستأجر أ ${uniqueId('wa')}`;

    const postA = await request.post(`${BASE_URL}/api/t/${tA.tenant.slug}/wall/posts`, {
      headers: tenantHeaders(memA.token),
      data: { content: secretPost },
    });
    expect(postA.status()).toBe(201);

    const feedB = await request.get(`${BASE_URL}/api/t/${tB.tenant.slug}/wall/posts`, {
      headers: tenantHeaders(memB.token),
    });
    expect(feedB.status()).toBe(200);
    const feedBText = await feedB.text();
    expect(feedBText).not.toContain(secretPost);

    const podiumB = await request.get(`${BASE_URL}/api/t/${tB.tenant.slug}/wall/podium`, {
      headers: tenantHeaders(memB.token),
    });
    expect(podiumB.status()).toBe(200);
    const memAId = await resolveMemberId(request, tA.tenant.slug, memA);
    const podiumData = (await podiumB.json()) as {
      leaders: Array<{ memberId: number; nickname: string }>;
    };
    expect(podiumData.leaders.some((l) => l.nickname === memA.self?.nickname && l.memberId === memAId)).toBe(
      false
    );
  });

  test('T2-F20-05: Non-author regular member cannot delete another user wall post (403), while Owner/Admin can', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const author = await apiTenantRegister(request, tenant.slug);
    const other = await apiTenantRegister(request, tenant.slug);

    const postRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/wall/posts`, {
      headers: tenantHeaders(author.token),
      data: { content: `منشور محمي ${uniqueId('wd')}` },
    });
    expect(postRes.status()).toBe(201);
    const { post } = (await postRes.json()) as { post: { id: number } };

    const deniedDel = await request.delete(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}`,
      { headers: tenantHeaders(other.token) }
    );
    expect(deniedDel.status()).toBe(403);

    const ownerDel = await request.delete(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}`,
      { headers: tenantHeaders(adminToken!) }
    );
    expect(ownerDel.status()).toBe(200);
  });
});

test.describe('Tier 2 — F21 Boundaries: 5-Star Ratings Validation & Isolation', () => {
  test('T2-F21-01: Self-rating (raterId === targetMemberId) is rejected (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);
    const memberId = await resolveMemberId(request, tenant.slug, member);

    const selfRate = await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(member.token),
      data: { targetMemberId: memberId, stars: 5, review: 'تقييم ذاتي' },
    });
    expect(selfRate.status()).toBe(400);
  });

  test('T2-F21-02: Out-of-range rating stars (0, -1, 6, NaN) rejected (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const rater = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);
    const targetId = await resolveMemberId(request, tenant.slug, target);

    for (const badStars of [0, -1, 6, 'not-a-number']) {
      const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
        headers: tenantHeaders(rater.token),
        data: { targetMemberId: targetId, stars: badStars, review: 'اختبار مدى' },
      });
      expect(res.status(), `Expected 400 for stars=${String(badStars)}`).toBe(400);
    }
  });

  test('T2-F21-03: Overly long review text (> 500 chars) is rejected cleanly (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const rater = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);
    const targetId = await resolveMemberId(request, tenant.slug, target);

    const longReview = 'تقييم '.repeat(120);
    const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(rater.token),
      data: { targetMemberId: targetId, stars: 4, review: longReview },
    });
    expect(res.status()).toBe(400);
  });

  test('T2-F21-04: Guest (unregistered) rating request is handled consistently without 500', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const guest = await apiTenantGuest(request, tenant.slug, `زائر_${uniqueId('rg').slice(-5)}`);
    const target = await apiTenantRegister(request, tenant.slug);
    const targetId = await resolveMemberId(request, tenant.slug, target);

    const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(guest.token),
      data: { targetMemberId: targetId, stars: 5, review: 'من زائر' },
    });
    expect(res.status()).toBeLessThan(500);
    expect([200, 201, 403]).toContain(res.status());
  });

  test('T2-F21-05: Cross-tenant rating attempt (rating Tenant B member from Tenant A) is rejected (403/404)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const raterA = await apiTenantRegister(request, tA.tenant.slug);
    const targetB = await apiTenantRegister(request, tB.tenant.slug);
    const targetBId = await resolveMemberId(request, tB.tenant.slug, targetB);

    const crossRate = await request.post(`${BASE_URL}/api/t/${tA.tenant.slug}/ratings`, {
      headers: tenantHeaders(raterA.token),
      data: { targetMemberId: targetBId, stars: 5, review: 'عابر للمستأجرين' },
    });
    expect([403, 404]).toContain(crossRate.status());
  });
});

test.describe('Tier 2 — F22 Boundaries: Interactive Events, Cooldowns & Gifts Validation', () => {
  test('T2-F22-01: Regular member cannot start an admin-only Quiz Bot event (403)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const regular = await apiTenantRegister(request, tenant.slug);

    const startQuiz = await request.post(`${BASE_URL}/api/t/${tenant.slug}/events/quiz`, {
      headers: tenantHeaders(regular.token),
      data: {
        title: 'مسابقة غير مصرح بها',
        question: 'سؤال',
        options: ['أ', 'ب'],
        correctIndex: 0,
      },
    });
    expect(startQuiz.status()).toBe(403);
  });

  test('T2-F22-02: Lucky Wheel / Daily Reward cooldown prevents claiming twice inside cooldown window (429/400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const spin1 = await request.post(`${BASE_URL}/api/t/${tenant.slug}/events/wheel`, {
      headers: tenantHeaders(member.token),
    });
    expect([200, 201]).toContain(spin1.status());

    const spin2 = await request.post(`${BASE_URL}/api/t/${tenant.slug}/events/wheel`, {
      headers: tenantHeaders(member.token),
    });
    expect([400, 429]).toContain(spin2.status());
  });

  test('T2-F22-03: Poll double-voting by same member updates vote or rejects without inflating total count', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const pollRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/events/polls`, {
      data: { title: 'استطلاع تكرار التصويت', options: ['خيار 1', 'خيار 2'] },
    });
    expect([200, 201]).toContain(pollRes.status());
    const { event: poll } = (await pollRes.json()) as { event: { id: number } };

    const member = await apiTenantRegister(request, tenant.slug);
    const vote1 = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/polls/${poll.id}/vote`,
      { headers: tenantHeaders(member.token), data: { optionIndex: 0 } }
    );
    expect(vote1.status()).toBe(200);

    const vote2 = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/polls/${poll.id}/vote`,
      { headers: tenantHeaders(member.token), data: { optionIndex: 1 } }
    );
    expect([200, 400, 409]).toContain(vote2.status());
    if (vote2.status() === 200) {
      const body = (await vote2.json()) as { totalVotes?: number };
      if (typeof body.totalVotes === 'number') {
        expect(body.totalVotes).toBe(1);
      }
    }
  });

  test('T2-F22-04: Sending a gift with invalid giftId or non-existent target is rejected cleanly (400/404)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const recipient = await apiTenantRegister(request, tenant.slug);
    const recipientId = await resolveMemberId(request, tenant.slug, recipient);

    const badGift = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
      {
        headers: tenantHeaders(adminToken!),
        data: {
          action: 'send_gift',
          targetMemberId: recipientId,
          giftId: 999999999,
        },
      }
    );
    expect([400, 404]).toContain(badGift.status());
  });

  test('T2-F22-05: Closed or expired quiz/poll rejects late answers/votes cleanly', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const quizRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/events/quiz`, {
      data: {
        title: 'مسابقة منتهية',
        question: 'كم 1+1؟',
        options: ['2', '3'],
        correctIndex: 0,
      },
    });
    expect([200, 201]).toContain(quizRes.status());
    const { event: quiz } = (await quizRes.json()) as { event: { id: number } };

    // Close the event via Admin events API
    const closeRes = await request.patch(
      `${BASE_URL}/api/t/${tenant.slug}/admin/events/${quiz.id}`,
      { data: { status: 'ended' } }
    );
    expect(closeRes.status()).toBe(200);

    const player = await apiTenantRegister(request, tenant.slug);
    const lateAnswer = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/quiz/answer`,
      {
        headers: tenantHeaders(player.token),
        data: { eventId: quiz.id, selectedIndex: 0 },
      }
    );
    expect([400, 403, 409, 410]).toContain(lateAnswer.status());
  });
});

test.describe('Tier 2 — F23 Boundaries: Deployment Error Handling, Secret Leakage & Pool Stability', () => {
  test('T2-F23-01: GET /api/t/unknown-slug/sync returns 404 JSON, never unhandled 500 HTML page', async ({
    request,
  }) => {
    const res = await request.get(`${BASE_URL}/api/t/unknown-tenant-slug-xyz/sync`);
    expect([401, 404]).toContain(res.status());
    expect(res.status()).toBeLessThan(500);
    expect(res.headers()['content-type'] ?? '').toContain('application/json');
    const json = (await res.json()) as { error?: string; code?: string };
    expect(typeof json.error).toBe('string');
  });

  test('T2-F23-02: Malformed JSON body on API endpoints returns 400 Bad Request, never 500', async ({
    request,
  }) => {
    const platRes = await request.post(`${BASE_URL}/api/platform/auth/login`, {
      headers: { 'content-type': 'application/json' },
      data: '{broken-json:::',
    });
    expect(platRes.status()).toBe(400);

    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const adminRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
      {
        headers: { 'content-type': 'application/json' },
        data: '{not-valid-json',
      }
    );
    expect(adminRes.status()).toBe(400);
  });

  test('T2-F23-03: HTML/JSON responses and error pages never leak DB credentials or stack traces', async ({
    page,
    request,
  }) => {
    const probes = [
      await request.get(`${BASE_URL}/`),
      await request.get(`${BASE_URL}/platform/login`),
      await request.get(`${BASE_URL}/c/${SEEDED_TENANTS.sultanVip.slug}`),
      await request.get(`${BASE_URL}/api/t/nonexistent-999/sync`),
      await request.post(`${BASE_URL}/api/platform/auth/login`, {
        data: { username: 'bad', password: 'bad' },
      }),
    ];

    for (const res of probes) {
      const body = await res.text();
      for (const secret of FORBIDDEN_SECRET_PATTERNS) {
        expect(body, `Secret/stack leak (${secret}) in ${res.url()}`).not.toContain(secret);
      }
    }

    await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}`);
    const pageHtml = await page.content();
    for (const secret of FORBIDDEN_SECRET_PATTERNS) {
      expect(pageHtml).not.toContain(secret);
    }
  });

  test('T2-F23-04: Reloading deep routes works directly via SSR/App Router without 404 on refresh', async ({
    page,
  }) => {
    for (const deepRoute of [
      '/platform/login',
      `/c/${SEEDED_TENANTS.sultanVip.slug}/rules`,
      `/c/${SEEDED_TENANTS.sultanVip.slug}/staff-login`,
      `/c/${SEEDED_TENANTS.sultanVip.slug}/admin`,
    ]) {
      const res = await page.goto(deepRoute);
      expect(res?.status(), `Route ${deepRoute} returned unexpected status`).toBe(200);
      const reloadRes = await page.reload({ waitUntil: 'domcontentloaded' });
      expect(reloadRes?.status(), `Reload of ${deepRoute} failed`).toBe(200);
    }
  });

  test('T2-F23-05: Burst of 15 concurrent sync requests succeeds (200 OK) without exhausting TiDB connection pool', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const requests = Array.from({ length: 15 }, () =>
      request.get(`${BASE_URL}/api/t/${tenant.slug}/sync?afterMessageId=0`, {
        headers: tenantHeaders(member.token),
      })
    );
    const responses = await Promise.all(requests);
    for (const res of responses) {
      expect(res.status()).toBe(200);
    }
  });
});
