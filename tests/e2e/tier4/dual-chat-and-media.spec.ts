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

test.describe('Tier 4 — Dual-Session Chat, Rooms, Media & Member Actions (T4-01..T4-04)', () => {
  test('T4-01: Real-Time Dual Chat, Replies, Mentions & Reactions across two BrowserContexts', async ({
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
        nickname: `أحمد_${uniqueId('a').slice(-4)}`,
      });
      const userB = await apiTenantRegister(request, tenant.slug, {
        nickname: `سارة_${uniqueId('b').slice(-4)}`,
      });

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

      // User A sends Arabic message
      const msgA = `السلام عليكم جميعاً ${uniqueId('t41')}`;
      await pair.pageA.getByTestId('chat-composer-input').fill(msgA);
      await pair.pageA.getByTestId('chat-composer-send').click();

      // User B receives via real-time sync
      const msgArticleB = pair.pageB
        .getByTestId('chat-feed')
        .locator('article')
        .filter({ hasText: msgA });
      await expect(msgArticleB).toBeVisible({ timeout: 10_000 });

      // User B reacts ❤️ and replies with @mention
      await msgArticleB.hover();
      await msgArticleB.locator('button[title="تفاعل ❤️"]').click();
      await expect(msgArticleB).toContainText('❤️');
      await expect(msgArticleB).toContainText('1');

      await msgArticleB.hover();
      await msgArticleB.locator('button[title="رد"]').click();

      const replyText = `وعليكم السلام @${userA.username} ${uniqueId('rep')}`;
      await pair.pageB.getByTestId('chat-composer-input').fill(replyText);
      await pair.pageB.getByTestId('chat-composer-send').click();

      // User A receives reply quote live
      const replyArticleA = pair.pageA
        .getByTestId('chat-feed')
        .locator('article')
        .filter({ hasText: replyText });
      await expect(replyArticleA).toBeVisible({ timeout: 10_000 });
      await expect(replyArticleA).toContainText(msgA);
      await expect(replyArticleA).toContainText(`@${userA.username}`);

      // Reload User A to confirm persisted ❤️ reaction is visible in A's feed
      await pair.pageA.reload({ waitUntil: 'domcontentloaded' });
      await pair.pageA
        .getByTestId('chat-composer-input')
        .waitFor({ state: 'visible', timeout: 20_000 });
      const reloadedArticleA = pair.pageA
        .getByTestId('chat-feed')
        .locator('article')
        .filter({ hasText: msgA })
        .filter({ hasNotText: replyText });
      await expect(reloadedArticleA).toContainText('❤️', { timeout: 15_000 });
      await expect(reloadedArticleA).toContainText('1', { timeout: 15_000 });
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T4-02: Real-Time Multi-Room Switching & Temporary Room Auto-Delete Lifecycle', async ({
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

      const memberB = await apiTenantRegister(request, tenant.slug, {
        nickname: `ضيف_المؤقتة_${uniqueId('mb').slice(-4)}`,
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

      // Owner A creates temporary room via UI
      const tempName = `جلسة_${uniqueId('tr').slice(-5)}`;
      await pair.pageA.getByTestId('create-room-btn').click();
      await pair.pageA.getByPlaceholder('مثال: جلسة السهر').fill(tempName);
      await pair.pageA.getByRole('button', { name: 'إنشاء ودخول الغرفة' }).click();

      await expect(pair.pageA.locator('header')).toContainText(tempName, {
        timeout: 15_000,
      });

      // Member B sees temp room in directory and joins it
      const roomBtnB = pair.pageB
        .locator('aside')
        .getByText(tempName)
        .first();
      await expect(roomBtnB).toBeVisible({ timeout: 10_000 });
      await roomBtnB.click();
      await expect(pair.pageB.locator('header')).toContainText(tempName, {
        timeout: 10_000,
      });

      // Both exchange messages inside temp room
      const msgFromA = `أهلاً بك في المؤقتة ${uniqueId('a')}`;
      await pair.pageA.getByTestId('chat-composer-input').fill(msgFromA);
      await pair.pageA.getByTestId('chat-composer-send').click();
      await expect(pair.pageB.getByTestId('chat-feed')).toContainText(
        msgFromA,
        { timeout: 10_000 }
      );

      const msgFromB = `مرحباً بالمؤسس ${uniqueId('b')}`;
      await pair.pageB.getByTestId('chat-composer-input').fill(msgFromB);
      await pair.pageB.getByTestId('chat-composer-send').click();
      await expect(pair.pageA.getByTestId('chat-feed')).toContainText(
        msgFromB,
        { timeout: 10_000 }
      );

      // Both leave temp room -> auto-deletes and disappears from both directories
      await pair.pageB.locator('button[title="مغادرة الغرفة"]').click();
      await expect(pair.pageB.locator('header')).not.toContainText(tempName, {
        timeout: 15_000,
      });
      await pair.pageA.locator('button[title="مغادرة الغرفة"]').click();

      await expect(pair.pageA.locator('aside').getByText(tempName)).toHaveCount(
        0,
        { timeout: 15_000 }
      );
      await expect(pair.pageB.locator('aside').getByText(tempName)).toHaveCount(
        0,
        { timeout: 15_000 }
      );
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T4-03: Dual-Session Image Upload & Viewing (Avatar + Inline Chat JPEG + Cross-Tenant 404)', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    const tenantCCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(
        request,
        SEEDED_PLATFORM_USERS.superAdmin
      );
      const { tenant } = await provisionTenantViaSuperAdmin(
        request
      );
      const { tenant: tenantC } = await provisionTenantViaSuperAdmin(
        request
      );

      const userA = await apiTenantRegister(request, tenant.slug, {
        nickname: `مصور_${uniqueId('ua').slice(-4)}`,
      });
      const userB = await apiTenantRegister(request, tenant.slug);
      const userC = await apiTenantRegister(request, tenantC.slug);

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

      // User A uploads PNG avatar and updates profile
      const avatarPng = validMediaFixture('png', 'dual-avatar.png');
      const avRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/media`,
        {
          headers: tenantHeaders(userA.token),
          multipart: { file: avatarPng, kind: 'avatar' },
        }
      );
      expect(avRes.status()).toBe(201);
      const { id: avatarId } = (await avRes.json()) as { id: string };

      await pair.contextA.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/auth/profile`,
        {
          headers: tenantHeaders(userA.token),
          data: { avatarMediaId: avatarId },
        }
      );

      // User B sees User A's new avatar in online members list
      await expect(
        pair.pageB
          .getByTestId(`member-row-${userA.self.memberId}`)
          .locator(`img[src="/api/t/${tenant.slug}/media/${avatarId}"]`)
      ).toBeVisible({ timeout: 15_000 });

      // User A uploads JPEG chat image and posts it
      const chatJpg = validMediaFixture('jpeg', 'dual-chat.jpg');
      const imgUpRes = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/media`,
        {
          headers: tenantHeaders(userA.token),
          multipart: { file: chatJpg, kind: 'chat' },
        }
      );
      expect(imgUpRes.status()).toBe(201);
      const { id: chatMediaId } = (await imgUpRes.json()) as { id: string };

      await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(userA.token),
          data: {
            kind: 'image',
            content: 'صورة مشتركة بين الجلستين',
            mediaId: chatMediaId,
          },
        }
      );

      // User B sees inline chat image
      const inlineImgB = pair.pageB.locator(
        `img[src="/api/t/${tenant.slug}/media/${chatMediaId}"]`
      );
      await expect(inlineImgB).toBeVisible({ timeout: 15_000 });

      // Tenant C requesting Tenant A/B's mediaId returns 404
      const crossGet = await tenantCCtx.request.get(
        `${BASE_URL}/api/t/${tenantC.slug}/media/${chatMediaId}`,
        { headers: tenantHeaders(userC.token) }
      );
      expect(crossGet.status()).toBe(404);
    } finally {
      await closeDualContexts(pair);
      await tenantCCtx.close();
    }
  });

  test('T4-04: Dual-Session Regular Member Strictly-4-Option Interactions (Like, PM, Alert, Ignore/Unignore)', async ({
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

      const memberA = await apiTenantRegister(request, tenant.slug, {
        nickname: `عادي_أ_${uniqueId('ra').slice(-4)}`,
      });
      const memberB = await apiTenantRegister(request, tenant.slug, {
        nickname: `عادي_ب_${uniqueId('rb').slice(-4)}`,
      });

      await uiTenantMemberLogin(
        pair.pageA,
        tenant.slug,
        memberA.username,
        memberA.password
      );
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        memberB.username,
        memberB.password
      );

      // Member A clicks Member B -> strictly 4 options
      const rowB = pair.pageA.getByTestId(`member-row-${memberB.self.memberId}`);
      await rowB.waitFor({ state: 'visible', timeout: 15_000 });
      await rowB.click();

      const menu = pair.pageA.getByTestId('member-context-menu');
      await expect(menu).toHaveAttribute('data-menu-mode', 'regular');
      await expect(
        pair.pageA.locator('[data-testid="member-basic-actions"] button')
      ).toHaveCount(4);
      await expect(pair.pageA.getByTestId('member-extended-groups')).toHaveCount(
        0
      );

      // 1. Like
      await pair.pageA.getByTestId('member-action-like').click();
      await expect(pair.pageA.getByText(/تم إرسال إعجاب بنجاح/)).toBeVisible();

      // 2. Alert
      await pair.pageA.getByTestId('member-action-alert').click();
      const alertText = `تنبيه مباشر ${uniqueId('al')}`;
      await pair.pageA.getByPlaceholder('اكتب رسالة التنبيه...').fill(alertText);
      await pair.pageA
        .getByTestId('member-context-menu')
        .getByRole('button', { name: 'إرسال', exact: true })
        .click();
      await expect(pair.pageB.getByText(alertText)).toBeVisible({
        timeout: 10_000,
      });

      // 3. Ignore -> B's new message hidden in A's sync -> Unignore -> restored
      await pair.pageA.getByTestId('member-action-ignore').click();
      await expect(pair.pageA.getByText('تم تجاهل العضو')).toBeVisible();

      const ignoredMsg = `رسالة وقت التجاهل ${uniqueId('igm')}`;
      await pair.pageB.getByTestId('chat-composer-input').fill(ignoredMsg);
      await pair.pageB.getByTestId('chat-composer-send').click();
      await expect(pair.pageB.getByTestId('chat-feed')).toContainText(
        ignoredMsg,
        { timeout: 15_000 }
      );

      const syncIgnored = await pair.contextA.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync?afterMessageId=0`,
        { headers: tenantHeaders(memberA.token) }
      );
      const syncIgnData = (await syncIgnored.json()) as {
        messages: Array<{ content: string }>;
      };
      expect(
        syncIgnData.messages.some((m) => m.content === ignoredMsg)
      ).toBe(false);

      await pair.pageA.getByTestId('member-action-ignore').click();
      await expect(pair.pageA.getByText('تم إلغاء التجاهل')).toBeVisible();

      // 4. PM
      await pair.pageA.getByTestId('member-action-pm').click();
      const pmText = `رسالة خاصة حية ${uniqueId('dpm')}`;
      await pair.pageA.getByPlaceholder('اكتب رسالة خاصة...').fill(pmText);
      await pair.pageA.getByPlaceholder('اكتب رسالة خاصة...').press('Enter');

      // Member B sees PM in inbox via sync/API
      await expect
        .poll(
          async () => {
            const pmRes = await pair.contextB.request.get(
              `${BASE_URL}/api/t/${tenant.slug}/pm?afterId=0`,
              { headers: tenantHeaders(memberB.token) }
            );
            const pmBody = (await pmRes.json()) as {
              privateMessages: Array<{ content: string }>;
            };
            return pmBody.privateMessages.some((p) => p.content === pmText);
          },
          { timeout: 10_000 }
        )
        .toBe(true);

      // Verify B's post-unignore public message arrives in A's feed
      const visibleMsg = `رسالة بعد فك التجاهل ${uniqueId('vsm')}`;
      await pair.pageB.getByTestId('chat-composer-input').fill(visibleMsg);
      await pair.pageB.getByTestId('chat-composer-send').click();
      await expect(pair.pageA.getByTestId('chat-feed')).toContainText(
        visibleMsg,
        { timeout: 10_000 }
      );
    } finally {
      await closeDualContexts(pair);
    }
  });
});
