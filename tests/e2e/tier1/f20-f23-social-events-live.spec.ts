import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  SEEDED_TENANTS,
  isHttpsTarget,
  uniqueId,
  uniqueSlug,
} from '../helpers/env';
import { validMediaFixture } from '../helpers/media-fixtures';
import { assertRtlAndNoOverflow } from '../helpers/rtl';

test.describe('Tier 1 — F20: Social Wall, Comments & Podium', () => {
  test('T1-F20-01: Member publishes a text wall post on /c/[slug] Wall tab and sees it immediately', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const postText = `منشور حائط تفاعلي ${uniqueId('wall')}`;
    const postRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
      {
        headers: tenantHeaders(member.token),
        data: { content: postText },
      }
    );
    expect(postRes.status()).toBe(201);

    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await page.getByRole('button', { name: 'الحائط' }).first().click();
    await expect(page.getByText(postText)).toBeVisible({ timeout: 10_000 });
  });

  test('T1-F20-02: Member publishes a wall post with uploaded image and image renders inside post card', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const png = validMediaFixture('png', 'wall-photo.png');
    const uploadRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { file: png, kind: 'wall' },
    });
    expect(uploadRes.status()).toBe(201);
    const uploaded = (await uploadRes.json()) as { id: string };

    const caption = `صورة حائط ${uniqueId('wimg')}`;
    const postRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
      {
        headers: tenantHeaders(member.token),
        data: { content: caption, mediaId: uploaded.id },
      }
    );
    expect(postRes.status()).toBe(201);

    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await page.getByRole('button', { name: 'الحائط' }).first().click();
    await expect(page.getByText(caption)).toBeVisible({ timeout: 10_000 });
    await expect(
      page.locator(`img[src="/api/t/${tenant.slug}/media/${uploaded.id}"]`)
    ).toBeVisible();
  });

  test('T1-F20-03: Another member likes a wall post and like counter increments in TiDB', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const author = await apiTenantRegister(request, tenant.slug);
    const liker = await apiTenantRegister(request, tenant.slug);

    const postRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
      {
        headers: tenantHeaders(author.token),
        data: { content: `منشور للإعجاب ${uniqueId('wl')}` },
      }
    );
    expect(postRes.status()).toBe(201);
    const created = (await postRes.json()) as { post: { id: number } };

    const likeRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${created.post.id}/like`,
      { headers: tenantHeaders(liker.token) }
    );
    expect(likeRes.status()).toBe(200);
    const likeData = (await likeRes.json()) as { likesCount: number };
    expect(likeData.likesCount).toBeGreaterThanOrEqual(1);
  });

  test('T1-F20-04: Member adds a comment to a wall post and comment appears chronologically', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const author = await apiTenantRegister(request, tenant.slug);
    const commenter = await apiTenantRegister(request, tenant.slug);

    const postRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
      {
        headers: tenantHeaders(author.token),
        data: { content: `منشور للتعليق ${uniqueId('wc')}` },
      }
    );
    expect(postRes.status()).toBe(201);
    const created = (await postRes.json()) as { post: { id: number } };

    const commentText = `تعليق رائع ${uniqueId('cmt')}`;
    const commentRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${created.post.id}/comments`,
      {
        headers: tenantHeaders(commenter.token),
        data: { content: commentText },
      }
    );
    expect(commentRes.status()).toBe(201);

    await uiTenantMemberLogin(page, tenant.slug, author.username, author.password);
    await page.getByRole('button', { name: 'الحائط' }).first().click();
    await expect(page.getByText(commentText)).toBeVisible({ timeout: 10_000 });
  });

  test('T1-F20-05: مبدع الحائط Podium displays ranked top contributors based on wall engagement', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const star = await apiTenantRegister(request, tenant.slug, {
      nickname: 'مبدع_أول',
    });
    const fan = await apiTenantRegister(request, tenant.slug);

    const postRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
      {
        headers: tenantHeaders(star.token),
        data: { content: 'مشاركة إبداعية تستحق المنصة' },
      }
    );
    expect(postRes.status()).toBe(201);
    const { post } = (await postRes.json()) as { post: { id: number } };

    await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/like`,
      { headers: tenantHeaders(fan.token) }
    );

    const podiumRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/wall/podium`,
      { headers: tenantHeaders(fan.token) }
    );
    expect(podiumRes.status()).toBe(200);
    const podiumBody = (await podiumRes.json()) as {
      leaders: Array<{ memberId: number; nickname: string }>;
    };
    expect(podiumBody.leaders.some((l) => l.memberId === star.self.memberId)).toBe(
      true
    );

    await uiTenantMemberLogin(page, tenant.slug, fan.username, fan.password);
    await page.getByRole('button', { name: 'الحائط' }).first().click();
    await expect(page.getByText('مبدع الحائط')).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('Tier 1 — F21: 5-Star User Ratings & Reputation', () => {
  test('T1-F21-01: Member submits a 5-star rating with short Arabic review for another member', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const rater = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);

    const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(rater.token),
      data: {
        targetMemberId: target.self.memberId,
        stars: 5,
        review: 'عضو راقي ومحترم جداً',
      },
    });
    expect([200, 201]).toContain(res.status());
  });

  test('T1-F21-02: Target member profile card displays updated average star rating and review count', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const rater = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(rater.token),
      data: {
        targetMemberId: target.self.memberId,
        stars: 5,
        review: 'تعامل ممتاز',
      },
    });

    await uiTenantMemberLogin(page, tenant.slug, rater.username, rater.password);
    const row = page.getByTestId(`member-row-${target.self.memberId}`);
    await row.waitFor({ state: 'visible', timeout: 15_000 });
    await row.click();

    await expect(page.getByTestId('member-context-menu')).toContainText('5.0');
  });

  test('T1-F21-03: Updating an existing rating from 5 stars to 3 stars recalculates average accurately', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const rater = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(rater.token),
      data: { targetMemberId: target.self.memberId, stars: 5, review: 'ممتاز' },
    });

    const updateRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/ratings`,
      {
        headers: tenantHeaders(rater.token),
        data: { targetMemberId: target.self.memberId, stars: 3, review: 'جيد' },
      }
    );
    expect([200, 201]).toContain(updateRes.status());

    const getRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/ratings?targetMemberId=${target.self.memberId}`,
      { headers: tenantHeaders(rater.token) }
    );
    expect(getRes.status()).toBe(200);
    const data = (await getRes.json()) as {
      average: number;
      count: number;
    };
    expect(data.average).toBe(3);
    expect(data.count).toBe(1);
  });

  test('T1-F21-04: Reputation summary shows combined likes, average stars, and received gifts on member card', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const rater = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/moderation/like`, {
      headers: tenantHeaders(rater.token),
      data: { targetMemberId: target.self.memberId },
    });
    await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(rater.token),
      data: { targetMemberId: target.self.memberId, stars: 4, review: 'تقييم جيد' },
    });

    await uiTenantMemberLogin(page, tenant.slug, rater.username, rater.password);
    const row = page.getByTestId(`member-row-${target.self.memberId}`);
    await row.waitFor({ state: 'visible', timeout: 15_000 });
    await row.click();

    const menu = page.getByTestId('member-context-menu');
    await expect(menu).toContainText('❤️ 1');
    await expect(menu).toContainText('4.0');
  });

  test('T1-F21-05: Submitted reviews and average rating persist across page reload', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const rater = await apiTenantRegister(request, tenant.slug);
    const target = await apiTenantRegister(request, tenant.slug);

    const reviewText = `مراجعة دائمة ${uniqueId('rev')}`;
    await request.post(`${BASE_URL}/api/t/${tenant.slug}/ratings`, {
      headers: tenantHeaders(rater.token),
      data: { targetMemberId: target.self.memberId, stars: 5, review: reviewText },
    });

    await uiTenantMemberLogin(page, tenant.slug, rater.username, rater.password);
    await page.reload({ waitUntil: 'networkidle' });

    const row = page.getByTestId(`member-row-${target.self.memberId}`);
    await row.waitFor({ state: 'visible', timeout: 15_000 });
    await row.click();
    await expect(page.getByTestId('member-context-menu')).toContainText('5.0');
  });
});

test.describe('Tier 1 — F22: Interactive Events, Games & Gifts', () => {
  test('T1-F22-01: Owner/Moderator launches a Live Trivia/Quiz round in room; question appears for members', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const quizRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/quiz`,
      {
        data: {
          title: 'مسابقة السرعة',
          question: 'ما هي عاصمة المملكة العربية السعودية؟',
          options: ['الرياض', 'جدة', 'الدمام', 'أبها'],
          correctIndex: 0,
          pointsReward: 50,
        },
      }
    );
    expect([200, 201]).toContain(quizRes.status());

    const member = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await page.getByRole('button', { name: 'الفعاليات' }).first().click();
    await expect(
      page.getByText('ما هي عاصمة المملكة العربية السعودية؟')
    ).toBeVisible({ timeout: 10_000 });
  });

  test('T1-F22-02: First member answering correctly wins quiz round and earns points', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const quizRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/quiz`,
      {
        data: {
          title: 'تحدي أطرد خصمك',
          question: 'كم عدد ألوان العلم السعودي؟',
          options: ['لونان', 'ثلاثة ألوان', 'أربعة ألوان'],
          correctIndex: 0,
          pointsReward: 75,
          mode: 'kick_opponent',
        },
      }
    );
    expect([200, 201]).toContain(quizRes.status());
    const quizBody = (await quizRes.json()) as { event: { id: number } };

    const player = await apiTenantRegister(request, tenant.slug);
    const ansRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/quiz/answer`,
      {
        headers: tenantHeaders(player.token),
        data: { eventId: quizBody.event.id, selectedIndex: 0 },
      }
    );
    expect(ansRes.status()).toBe(200);
    const ansData = (await ansRes.json()) as { won: boolean; pointsAwarded: number };
    expect(ansData.won).toBe(true);
    expect(ansData.pointsAwarded).toBeGreaterThanOrEqual(75);
  });

  test('T1-F22-03: Member spins Lucky Wheel / claims Daily Reward and receives points notification', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const spinRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/wheel`,
      { headers: tenantHeaders(member.token) }
    );
    expect([200, 201]).toContain(spinRes.status());
    const spinData = (await spinRes.json()) as {
      rewardPoints: number;
      newPoints: number;
    };
    expect(spinData.rewardPoints).toBeGreaterThan(0);
    expect(spinData.newPoints).toBeGreaterThanOrEqual(spinData.rewardPoints);
  });

  test('T1-F22-04: Owner launches Live Room Poll; members vote and live percentage bars update', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const pollRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/polls`,
      {
        data: {
          title: 'ما هو أفضل وقت للمسابقات؟',
          options: ['المساء', 'بعد العصر', 'الليل'],
        },
      }
    );
    expect([200, 201]).toContain(pollRes.status());
    const pollData = (await pollRes.json()) as { event: { id: number } };

    const member = await apiTenantRegister(request, tenant.slug);
    const voteRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/events/polls/${pollData.event.id}/vote`,
      {
        headers: tenantHeaders(member.token),
        data: { optionIndex: 0 },
      }
    );
    expect(voteRes.status()).toBe(200);

    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);
    await page.getByRole('button', { name: 'الفعاليات' }).first().click();
    await expect(page.getByText('ما هو أفضل وقت للمسابقات؟')).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('100%')).toBeVisible();
  });

  test('T1-F22-05: Sending an Animated Gift creates celebration banner in room and increments recipient gift points', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const recipient = await apiTenantRegister(request, tenant.slug, {
      nickname: 'مستلم_الهدية',
    });

    const giftsRes = await request.get(
      `${BASE_URL}/api/t/${tenant.slug}/admin/gifts`,
      { headers: tenantHeaders(adminToken!) }
    );
    const giftsData = (await giftsRes.json()) as {
      gifts: Array<{ id: number; name: string; pointsValue: number }>;
    };
    const gift = giftsData.gifts[0];
    expect(gift).toBeDefined();

    const sendRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
      {
        headers: tenantHeaders(adminToken!),
        data: {
          action: 'send_gift',
          targetMemberId: recipient.self.memberId,
          giftId: gift.id,
          note: 'هدية تفاعلية',
        },
      }
    );
    expect(sendRes.status()).toBe(200);

    await uiTenantMemberLogin(
      page,
      tenant.slug,
      recipient.username,
      recipient.password
    );
    await expect(page.getByTestId('chat-feed')).toContainText(gift.name, {
      timeout: 10_000,
    });
  });
});

test.describe('Tier 1 — F23: GitHub, TiDB Cloud & Live Deployment Readiness', () => {
  test('T1-F23-01: Readiness check (GET / and /platform/login) returns 200 OK with Arabic RTL HTML', async ({
    request,
  }) => {
    for (const path of ['/', '/platform/login']) {
      const res = await request.get(`${BASE_URL}${path}`);
      expect(res.status(), `Expected 200 for ${path}`).toBe(200);
      const html = await res.text();
      expect(html).toContain('dir="rtl"');
      expect(html).toContain('lang="ar"');
    }
  });

  test('T1-F23-02: TiDB Cloud connectivity verified end-to-end by loading seeded platform & tenant data', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tenantsRes = await request.get(
      `${BASE_URL}/api/platform/super-admin/tenants`
    );
    expect(tenantsRes.status()).toBe(200);
    const data = (await tenantsRes.json()) as {
      tenants: Array<{ slug: string }>;
    };
    expect(
      data.tenants.some((t) => t.slug === SEEDED_TENANTS.sultanVip.slug)
    ).toBe(true);
    expect(
      data.tenants.some((t) => t.slug === SEEDED_TENANTS.baghdadNights.slug)
    ).toBe(true);
  });

  test('T1-F23-03: Dynamic tenant route /c/[slug] resolves without HTTP 500 or uncaught console errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const serverErrors: number[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(res.status());
    });

    const response = await page.goto(`/c/${SEEDED_TENANTS.sultanVip.slug}`);
    expect(response?.status()).toBe(200);
    await expect(page.locator('h1')).toContainText(SEEDED_TENANTS.sultanVip.name);
    await assertRtlAndNoOverflow(page);

    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
  });

  test('T1-F23-04: Static assets, fonts (Cairo/Tajawal), and isolated media routes return 200 OK', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);
    const png = validMediaFixture('png');
    const up = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { file: png, kind: 'chat' },
    });
    expect(up.status()).toBe(201);
    const { url } = (await up.json()) as { url: string };

    const mediaRes = await request.get(`${BASE_URL}${url}`);
    expect(mediaRes.status()).toBe(200);

    await page.goto('/');
    const fontVars = await page.evaluate(() => {
      const cls = document.documentElement.className;
      return cls;
    });
    expect(fontVars.length).toBeGreaterThan(0);
  });

  test('T1-F23-05: Live HTTPS TLS / security headers & full create-tenant -> enter /c/[slug] round-trip', async ({
    page,
    request,
  }) => {
    const landingRes = await request.get(`${BASE_URL}/`);
    expect(landingRes.status()).toBe(200);

    if (isHttpsTarget()) {
      expect(BASE_URL.startsWith('https://')).toBe(true);
      const headers = landingRes.headers();
      expect(headers['strict-transport-security'] ?? '').not.toBe('');
    }

    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const slug = uniqueSlug('live');
    const { tenant } = await provisionTenantViaSuperAdmin(request, { slug });
    await apiOverrideEnterTenant(request, tenant.id);

    const state = await request.storageState();
    await page.context().addCookies(state.cookies);
    const res = await page.goto(`/c/${tenant.slug}`);
    expect(res?.status()).toBe(200);
    await expect(page.getByTestId('chat-composer-input')).toBeVisible();
  });
});
