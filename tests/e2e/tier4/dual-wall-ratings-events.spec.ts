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
  closeDualContexts,
  createDualContexts,
} from '../helpers/dual-session';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  uniqueId,
} from '../helpers/env';
import { validMediaFixture } from '../helpers/media-fixtures';

test.describe('Tier 4 — Dual-Session Wall, Ratings, Events & Live Moderation (T4-05..T4-08)', () => {
  test('T4-05: Dual-Session Social Wall, Comments & مبدع الحائط Podium Updates', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(
        request,
        SEEDED_PLATFORM_USERS.superAdmin
      );
      const { tenant } = await provisionTenantViaSuperAdmin(
        request
      );

      const userA = await apiTenantRegister(request, tenant.slug, {
        nickname: `صانع_حائط_${uniqueId('wa').slice(-4)}`,
      });
      const userB = await apiTenantRegister(request, tenant.slug);

      // User A uploads wall image and publishes wall post
      const png = validMediaFixture('png', 'dual-wall.png');
      const upRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/media`,
        {
          headers: tenantHeaders(userA.token),
          multipart: { file: png, kind: 'wall' },
        }
      );
      expect(upRes.status()).toBe(201);
      const { id: wallMediaId } = (await upRes.json()) as { id: string };

      const postText = `منشور حائط مشترك ${uniqueId('wp')}`;
      const postRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
        {
          headers: tenantHeaders(userA.token),
          data: { content: postText, mediaId: wallMediaId },
        }
      );
      expect(postRes.status()).toBe(201);
      const { post } = (await postRes.json()) as { post: { id: number } };

      // Both users open Wall tab
      await uiTenantMemberLogin(
        pair.pageA,
        tenant.slug,
        userA.username,
        userA.password
      );
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        userB.username,
        userB.password
      );

      await pair.pageA.getByRole('button', { name: 'الحائط' }).first().click();
      await pair.pageB.getByRole('button', { name: 'الحائط' }).first().click();

      await expect(pair.pageB.getByText(postText)).toBeVisible({
        timeout: 10_000,
      });
      await expect(
        pair.pageB.locator(`img[src="/api/t/${tenant.slug}/media/${wallMediaId}"]`)
      ).toBeVisible();

      // User B likes & comments
      expect(
        (
          await pair.contextB.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/like`,
            { headers: tenantHeaders(userB.token) }
          )
        ).status()
      ).toBe(200);

      const commentText = `تعليق رائع على الصورة ${uniqueId('wc')}`;
      expect(
        (
          await pair.contextB.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/comments`,
            {
              headers: tenantHeaders(userB.token),
              data: { content: commentText },
            }
          )
        ).status()
      ).toBe(201);

      // Podium reflects User A in both sessions
      const podiumRes = await pair.contextB.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/wall/podium`,
        { headers: tenantHeaders(userB.token) }
      );
      expect(podiumRes.status()).toBe(200);
      const podiumBody = (await podiumRes.json()) as {
        leaders: Array<{ memberId: number }>;
      };
      expect(
        podiumBody.leaders.some((l) => l.memberId === userA.self.memberId)
      ).toBe(true);

      await pair.pageA.reload({ waitUntil: 'domcontentloaded' });
      const wallTabA = pair.pageA.getByRole('button', { name: 'الحائط' }).first();
      await wallTabA.waitFor({ state: 'visible', timeout: 20_000 });
      await wallTabA.click();
      await expect(pair.pageA.getByText(commentText)).toBeVisible({
        timeout: 15_000,
      });
      const podiumSection = pair.pageA.locator('section').filter({
        has: pair.pageA.getByRole('heading', { name: 'منصة مبدع الحائط' }),
      });
      await expect(podiumSection).toBeVisible({ timeout: 15_000 });
      await expect(podiumSection).toContainText(userA.self.nickname, {
        timeout: 15_000,
      });
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T4-06: Dual-Session 5-Star Ratings & Live Reputation Card', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(
        request,
        SEEDED_PLATFORM_USERS.superAdmin
      );
      const { tenant } = await provisionTenantViaSuperAdmin(
        request
      );

      const userA = await apiTenantRegister(request, tenant.slug);
      const userB = await apiTenantRegister(request, tenant.slug);

      await uiTenantMemberLogin(
        pair.pageA,
        tenant.slug,
        userA.username,
        userA.password
      );
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        userB.username,
        userB.password
      );

      const reviewText = `سمعة ذهبية وأخلاق عالية ${uniqueId('rv')}`;
      const rateRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/ratings`,
        {
          headers: tenantHeaders(userA.token),
          data: {
            targetMemberId: userB.self.memberId,
            stars: 5,
            review: reviewText,
          },
        }
      );
      expect([200, 201]).toContain(rateRes.status());

      // User B checks ratings API and clicks self row in UI to see live 5.0 reputation card
      const getRatings = await pair.contextB.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/ratings?targetMemberId=${userB.self.memberId}`,
        { headers: tenantHeaders(userB.token) }
      );
      expect(getRatings.status()).toBe(200);
      const ratingsBody = (await getRatings.json()) as {
        average: number;
        count: number;
      };
      expect(ratingsBody.average).toBe(5);
      expect(ratingsBody.count).toBe(1);

      // User A opens User B's member card after sync to observe updated 5.0 rating
      await expect
        .poll(
          async () => {
            const syncA = await pair.contextA.request.get(
              `${BASE_URL}/api/t/${tenant.slug}/sync`,
              { headers: tenantHeaders(userA.token) }
            );
            const data = (await syncA.json()) as {
              onlineMembers: Array<{ id: number; ratingSum: number; ratingCount: number }>;
            };
            const target = data.onlineMembers.find(
              (m) => m.id === userB.self.memberId
            );
            return target?.ratingCount ?? 0;
          },
          { timeout: 10_000 }
        )
        .toBeGreaterThanOrEqual(1);

      const rowBonA = pair.pageA.getByTestId(`member-row-${userB.self.memberId}`);
      await rowBonA.waitFor({ state: 'visible', timeout: 15_000 });
      await rowBonA.click();
      await expect(pair.pageA.getByTestId('member-context-menu')).toContainText(
        '5.0'
      );
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T4-07: Dual-Session Live Quiz Bot (أطرد خصمك), Poll & Animated Gift Celebration', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(
        pair.contextA.request,
        SEEDED_PLATFORM_USERS.superAdmin
      );
      const { tenant } = await provisionTenantViaSuperAdmin(
        pair.contextA.request
      );
      await apiOverrideEnterTenant(pair.contextA.request, tenant.id);

      const playerB = await apiTenantRegister(request, tenant.slug, {
        nickname: `بطل_المسابقة_${uniqueId('qb').slice(-4)}`,
      });

      await pair.pageA.goto(`/c/${tenant.slug}`);
      await pair.pageA
        .getByTestId('chat-composer-input')
        .waitFor({ state: 'visible', timeout: 20_000 });
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        playerB.username,
        playerB.password
      );

      // Owner A launches Poll + Quiz Bot
      const pollTitle = `تصويت الفعالية ${uniqueId('pl')}`;
      const pollRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/polls`,
        {
          data: { title: pollTitle, options: ['نعم بالتأكيد', 'لاحقاً'] },
        }
      );
      expect([200, 201]).toContain(pollRes.status());
      const { event: poll } = (await pollRes.json()) as {
        event: { id: number };
      };

      const quizRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/quiz`,
        {
          data: {
            title: 'بطولة أطرد خصمك المباشرة',
            question: 'ما هي أطول سورة في القرآن الكريم؟',
            options: ['سورة البقرة', 'سورة آل عمران', 'سورة النساء'],
            correctIndex: 0,
            pointsReward: 80,
            mode: 'kick_opponent',
          },
        }
      );
      expect([200, 201]).toContain(quizRes.status());
      const { event: quiz } = (await quizRes.json()) as {
        event: { id: number };
      };

      // Player B votes in Poll and answers Quiz first
      expect(
        (
          await pair.contextB.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/events/polls/${poll.id}/vote`,
            {
              headers: tenantHeaders(playerB.token),
              data: { optionIndex: 0 },
            }
          )
        ).status()
      ).toBe(200);

      const ansRes = await pair.contextB.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/quiz/answer`,
        {
          headers: tenantHeaders(playerB.token),
          data: { eventId: quiz.id, selectedIndex: 0 },
        }
      );
      expect(ansRes.status()).toBe(200);
      const ansBody = (await ansRes.json()) as {
        won: boolean;
        pointsAwarded: number;
      };
      expect(ansBody.won).toBe(true);

      // Owner A sends celebratory Gift to Player B -> visible simultaneously in both feeds
      const giftsRes = await pair.contextA.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/gifts`
      );
      const giftsData = (await giftsRes.json()) as {
        gifts: Array<{ id: number; name: string }>;
      };
      const gift = giftsData.gifts[0];
      expect(gift).toBeDefined();

      const giftRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'send_gift',
            targetMemberId: playerB.self.memberId,
            giftId: gift.id,
            note: 'مبروك الفوز في المسابقة!',
          },
        }
      );
      expect(giftRes.status()).toBe(200);

      await expect(pair.pageA.getByTestId('chat-feed')).toContainText(gift.name, {
        timeout: 15_000,
      });
      await expect(pair.pageB.getByTestId('chat-feed')).toContainText(gift.name, {
        timeout: 15_000,
      });
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T4-08: Dual-Session Owner 4x Live Moderation Enforcement (Stealth Delete, Mute, Unmute, Rename, Ban)', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(
        pair.contextA.request,
        SEEDED_PLATFORM_USERS.superAdmin
      );
      const { tenant } = await provisionTenantViaSuperAdmin(
        pair.contextA.request
      );
      // Owner A enters in Stealth mode
      await apiOverrideEnterTenant(pair.contextA.request, tenant.id, {
        stealth: true,
        useOverrideEndpoint: true,
      });

      const memberB = await apiTenantRegister(request, tenant.slug, {
        nickname: `مستخدم_ب_${uniqueId('mb').slice(-4)}`,
      });

      await pair.pageA.goto(`/c/${tenant.slug}`);
      await pair.pageA
        .getByTestId('chat-composer-input')
        .waitFor({ state: 'visible', timeout: 20_000 });
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        memberB.username,
        memberB.password
      );

      // Verify Owner A is invisible in B's members list (Stealth)
      await expect(pair.pageB.getByTestId('members-list')).not.toContainText(
        'المدير الأعلى للمنصة'
      );

      // Member B sends spam messages
      const badMsg = `إزعاج متكرر ${uniqueId('bad')}`;
      await pair.pageB.getByTestId('chat-composer-input').fill(badMsg);
      await pair.pageB.getByTestId('chat-composer-send').click();
      await expect(pair.pageA.getByTestId('chat-feed')).toContainText(badMsg, {
        timeout: 15_000,
      });

      // Owner A opens 4x menu on Member B -> deletes B's messages
      const rowB = pair.pageA.getByTestId(`member-row-${memberB.self.memberId}`);
      await rowB.waitFor({ state: 'visible', timeout: 15_000 });
      await rowB.click();
      await expect(pair.pageA.getByTestId('member-context-menu')).toHaveAttribute(
        'data-menu-mode',
        'extended'
      );
      await pair.pageA.getByTestId('member-ext-delete_messages').click();
      await expect(pair.pageA.getByText('تم مسح رسائل العضو')).toBeVisible();

      // Owner A mutes B -> B's composer locks immediately on sync
      const muteRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'mute_user',
            targetMemberId: memberB.self.memberId,
            durationMinutes: 10,
          },
        }
      );
      expect(muteRes.status()).toBe(200);
      await expect(pair.pageB.getByTestId('chat-composer-input')).toBeDisabled({
        timeout: 10_000,
      });

      // Owner A unmutes & renames B
      await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'mute_user',
            targetMemberId: memberB.self.memberId,
            durationMinutes: 0,
          },
        }
      );
      const renamedNick = `معدل_${uniqueId('rn').slice(-4)}`;
      await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'change_nick',
            targetMemberId: memberB.self.memberId,
            newNickname: renamedNick,
          },
        }
      );
      await expect(pair.pageA.getByTestId('members-list')).toContainText(
        renamedNick,
        { timeout: 10_000 }
      );

      // Owner A bans B -> B is ejected on sync & blocked on reload/re-login
      const banRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'ban_user',
            targetMemberId: memberB.self.memberId,
            banType: 'account',
            durationMinutes: 60,
          },
        }
      );
      expect(banRes.status()).toBe(200);

      await expect(pair.pageB.getByTestId('chat-composer-input')).toBeHidden({
        timeout: 10_000,
      });

      const reloginAttempt = await pair.contextB.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/auth/login`,
        {
          data: { username: memberB.username, password: memberB.password },
        }
      );
      expect(reloginAttempt.status()).toBe(403);
    } finally {
      await closeDualContexts(pair);
    }
  });
});
