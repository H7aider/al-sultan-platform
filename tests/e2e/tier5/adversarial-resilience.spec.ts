import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiTenantMemberLogin,
  uiTenantStaffLogin,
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

test.describe('Tier 5 — Adversarial Resilience & Security E2E (T5-E1..T5-E3)', () => {
  test('T5-E1: WebRTC stale Call #1 hangup signal does not tear down active Call #2 during rapid redial', async ({
    browser,
    request,
  }) => {
    test.setTimeout(120_000);
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(request);

      const caller = await apiTenantRegister(request, tenant.slug, {
        nickname: `متصل_ت5_${uniqueId('c1').slice(-4)}`,
      });
      const callee = await apiTenantRegister(request, tenant.slug, {
        nickname: `مستقبل_ت5_${uniqueId('c2').slice(-4)}`,
      });

      await uiTenantMemberLogin(
        pair.pageA,
        tenant.slug,
        caller.username,
        caller.password
      );
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        callee.username,
        callee.password
      );

      // 1. Caller initiates Call #1
      const rowB = pair.pageA.getByTestId(`member-row-${callee.self.memberId}`);
      await rowB.waitFor({ state: 'visible', timeout: 15_000 });
      await rowB.click();
      await pair.pageA.getByRole('button', { name: 'مكالمة فيديو' }).click();

      const modalA = pair.pageA.getByTestId('webrtc-call-modal');
      const modalB = pair.pageB.getByTestId('webrtc-call-modal');
      await expect(modalA).toBeVisible();
      await expect(modalB).toBeVisible({ timeout: 12_000 });

      // Capture Call #1's callId from real backend signal history
      const sigSyncRes = await request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync?afterSignalId=0`,
        { headers: tenantHeaders(callee.token) }
      );
      expect(sigSyncRes.status()).toBe(200);
      const sigSyncJson = (await sigSyncRes.json()) as {
        signals: Array<{ callId: string; signalType: string }>;
      };
      const ringSig = sigSyncJson.signals.find((s) => s.signalType === 'ring');
      expect(ringSig).toBeDefined();
      const staleCall1Id = ringSig!.callId;

      // 2. Caller hangs up Call #1 -> both modals close
      await modalA.getByRole('button', { name: 'إنهاء' }).click();
      await expect(modalA).toBeHidden({ timeout: 10_000 });
      await expect(modalB).toBeHidden({ timeout: 10_000 });

      // 3. Rapid redial: Caller immediately starts Call #2 and Callee accepts
      await rowB.click();
      await pair.pageA.getByRole('button', { name: 'مكالمة فيديو' }).click();
      await expect(modalA).toBeVisible();
      await expect(modalB).toBeVisible({ timeout: 12_000 });

      await modalB.getByRole('button', { name: 'قبول' }).click();
      await expect(modalA).toContainText(/\d{2}:\d{2}/, { timeout: 25_000 });
      await expect(modalB).toContainText(/\d{2}:\d{2}/, { timeout: 25_000 });

      // 4. Inject/replay stale hangup signal from Call #1 via real API endpoint to both peers
      const replayToCallee = await request.post(
        `${BASE_URL}/api/t/${tenant.slug}/webrtc/signal`,
        {
          headers: tenantHeaders(caller.token),
          data: {
            callId: staleCall1Id,
            toMemberId: callee.self.memberId,
            callMode: 'video',
            signalType: 'hangup',
            payload: {},
          },
        }
      );
      expect(replayToCallee.status()).toBe(201);

      const replayToCaller = await request.post(
        `${BASE_URL}/api/t/${tenant.slug}/webrtc/signal`,
        {
          headers: tenantHeaders(callee.token),
          data: {
            callId: staleCall1Id,
            toMemberId: caller.self.memberId,
            callMode: 'video',
            signalType: 'hangup',
            payload: {},
          },
        }
      );
      expect(replayToCaller.status()).toBe(201);

      // Wait across >= 2 sync poll intervals and verify Call #2 remains connected on both sides
      await pair.pageA.waitForTimeout(2800);
      await expect(modalA).toBeVisible();
      await expect(modalB).toBeVisible();
      await expect(modalA).toContainText(/\d{2}:\d{2}/);
      await expect(modalB).toContainText(/\d{2}:\d{2}/);

      // 5. Clean teardown of Call #2
      await modalA.getByRole('button', { name: 'إنهاء' }).click();
      await expect(modalA).toBeHidden({ timeout: 10_000 });
      await expect(modalB).toBeHidden({ timeout: 10_000 });
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T5-E2: Arabic confusable, combining-mark & separator evasions are blocked in live chat composer and Social Wall', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      // Owner adds two block filters
      for (const rule of [
        { pattern: 'كلمة', matchType: 'substring', action: 'block' },
        { pattern: 'كلب', matchType: 'exact', action: 'block' },
      ]) {
        const wfRes = await ownerCtx.request.post(
          `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
          { data: rule }
        );
        expect(wfRes.status()).toBe(201);
      }

      const member = await apiTenantRegister(request, tenant.slug, {
        nickname: `متحايل_${uniqueId('ev').slice(-4)}`,
      });

      // Seed a clean Social Wall post so the member can test comment filtering in UI
      const cleanWallPostText = `منشور نظيف للنقاش ${uniqueId('wp')}`;
      const postRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
        {
          headers: tenantHeaders(member.token),
          data: { content: cleanWallPostText },
        }
      );
      expect(postRes.status()).toBe(201);
      const { post } = (await postRes.json()) as { post: { id: number } };

      const page = await memCtx.newPage();
      await uiTenantMemberLogin(
        page,
        tenant.slug,
        member.username,
        member.password
      );

      // 1. Live chat composer blocks Urdu Heh Goal confusable 'کلمہ'
      const evasionSamples = ['کلمہ', 'ك\u0301ل\u0301ب', 'ك=ل=ب'];
      for (const payload of evasionSamples) {
        await page.getByTestId('chat-composer-input').fill(payload);
        await page.getByTestId('chat-composer-send').click();
        await page.waitForTimeout(400);
        await expect(page.getByTestId('chat-feed')).not.toContainText(payload);
      }

      // Confirm via real API that all 3 vectors return 400 WORD_FILTER_BLOCKED and nothing persisted in DB
      for (const payload of evasionSamples) {
        const msgRes = await memCtx.request.post(
          `${BASE_URL}/api/t/${tenant.slug}/messages`,
          {
            headers: tenantHeaders(member.token),
            data: { kind: 'text', content: payload },
          }
        );
        expect(msgRes.status()).toBe(400);
        const msgBody = (await msgRes.json()) as { code: string };
        expect(msgBody.code).toBe('WORD_FILTER_BLOCKED');
      }

      // 2. Social Wall comment UI blocks obfuscated evasion and rejects in DB
      await page.getByRole('button', { name: 'الحائط' }).first().click();
      await expect(page.getByText(cleanWallPostText)).toBeVisible({ timeout: 10_000 });

      await page.getByPlaceholder('أضف تعليقاً...').first().fill('ك=ل=ب');
      await page.getByRole('button', { name: 'تعليق' }).first().click();
      await page.waitForTimeout(500);

      const wallCheckRes = await memCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
        { headers: tenantHeaders(member.token) }
      );
      expect(wallCheckRes.status()).toBe(200);
      const wallData = (await wallCheckRes.json()) as {
        posts: Array<{ id: number; comments: Array<{ content: string }> }>;
      };
      const targetPost = wallData.posts.find((p) => p.id === post.id);
      expect(targetPost).toBeDefined();
      expect(targetPost!.comments.some((c) => c.content.includes('ك=ل=ب'))).toBe(false);
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });

  test('T5-E3: Delegated ADMIN_PANEL-only rank is blocked (403) from word-filters, theme allowGuests, password reset & member deletion', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const delegatedCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      // Owner creates delegated rank with ONLY ADMIN_PANEL (weight 65)
      const rankRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/ranks`,
        {
          data: {
            keyName: `delegated_${uniqueId('r').slice(-6)}`,
            nameAr: 'مساعد لوحة مقيد',
            weight: 65,
            permissions: ['ADMIN_PANEL'],
          },
        }
      );
      expect(rankRes.status()).toBe(201);
      const { rank } = (await rankRes.json()) as { rank: { id: number } };

      const delegated = await apiTenantRegister(request, tenant.slug, {
        nickname: `مساعد_مقيد_${uniqueId('dl').slice(-4)}`,
      });
      const victim = await apiTenantRegister(request, tenant.slug, {
        nickname: `ضحية_مفترضة_${uniqueId('vc').slice(-4)}`,
      });

      const assignRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'change_rank',
            targetMemberId: delegated.self.memberId,
            rankId: rank.id,
          },
        }
      );
      expect(assignRes.status()).toBe(200);

      // Delegated admin logs into /c/[slug]/admin via UI staff-login
      const delPage = await delegatedCtx.newPage();
      await uiTenantStaffLogin(
        delPage,
        tenant.slug,
        delegated.username,
        delegated.password,
        { destination: 'admin' }
      );
      await expect(
        delPage.getByRole('heading', { name: `لوحة إدارة ${tenant.name}` })
      ).toBeVisible();

      // UI attempt: open Word Filters tab and try adding a ban filter -> rejected (403)
      await delPage.getByRole('button', { name: 'حظر الكلمات والفلاتر' }).click();
      await delPage
        .getByPlaceholder('مثال: اعلان شات أو تعبير Regex آمن')
        .fill('ا');
      const wfResponsePromise = delPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/t/${tenant.slug}/admin/word-filters`) &&
          res.request().method() === 'POST'
      );
      await delPage.getByRole('button', { name: 'إضافة الفلتر' }).click();
      const wfResponse = await wfResponsePromise;
      expect(wfResponse.status()).toBe(403);

      // Direct API attempts with delegated browser context session -> all 403
      const themeAttempt = await delegatedCtx.request.put(
        `${BASE_URL}/api/t/${tenant.slug}/admin/theme`,
        { data: { allowGuests: false } }
      );
      expect(themeAttempt.status()).toBe(403);

      const pwdResetAttempt = await delegatedCtx.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/admin/members/${victim.self.memberId}`,
        { data: { newPassword: 'HijackedPassword#2026' } }
      );
      expect(pwdResetAttempt.status()).toBe(403);

      const delMemberAttempt = await delegatedCtx.request.delete(
        `${BASE_URL}/api/t/${tenant.slug}/admin/members/${victim.self.memberId}`
      );
      expect(delMemberAttempt.status()).toBe(403);

      // Verify victim's account & password remain intact
      const victimLogin = await apiTenantLogin(request, tenant.slug, {
        username: victim.username,
        password: victim.password,
      });
      expect(victimLogin.ok).toBe(true);
    } finally {
      await Promise.all([ownerCtx.close(), delegatedCtx.close()]);
    }
  });
});
