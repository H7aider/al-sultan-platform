import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantRegister,
  createPlatformUserViaSuperAdmin,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
  uiPlatformLogin,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  closeDualContexts,
  createDualContexts,
  probeBrowserWebRtcCapabilities,
} from '../helpers/dual-session';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  uniqueId,
  uniqueSlug,
} from '../helpers/env';
import { validMediaFixture } from '../helpers/media-fixtures';
import { assertRtlAndNoOverflow } from '../helpers/rtl';

test.describe('Tier 4 — Dual-Session WebRTC Calls, Room Mics, Full SaaS & RTL Parity (T4-09..T4-12)', () => {
  test('T4-09: Dual-Session 1-on-1 WebRTC Audio/Video Call (Ring -> Accept -> Offer/Answer/ICE -> Connected -> Hangup)', async ({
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

      const caller = await apiTenantRegister(request, tenant.slug, {
        nickname: `متصل_أ_${uniqueId('ca').slice(-4)}`,
      });
      const callee = await apiTenantRegister(request, tenant.slug, {
        nickname: `مستقبل_ب_${uniqueId('cb').slice(-4)}`,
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

      // Verify fake WebRTC audio/video media devices are active on both contexts
      const capsA = await probeBrowserWebRtcCapabilities(pair.pageA, {
        requestVideo: true,
      });
      const capsB = await probeBrowserWebRtcCapabilities(pair.pageB, {
        requestVideo: true,
      });
      expect(capsA.hasRTCPeerConnection).toBe(true);
      expect(capsA.audioTracks).toBeGreaterThanOrEqual(1);
      expect(capsB.hasRTCPeerConnection).toBe(true);
      expect(capsB.audioTracks).toBeGreaterThanOrEqual(1);

      // Caller clicks Callee -> starts video call
      const rowB = pair.pageA.getByTestId(`member-row-${callee.self.memberId}`);
      await rowB.waitFor({ state: 'visible', timeout: 15_000 });
      await rowB.click();
      await pair.pageA.getByRole('button', { name: 'مكالمة فيديو' }).click();

      const modalA = pair.pageA.getByTestId('webrtc-call-modal');
      const modalB = pair.pageB.getByTestId('webrtc-call-modal');
      await expect(modalA).toBeVisible();
      await expect(modalB).toBeVisible({ timeout: 12_000 });

      // Callee accepts -> Offer/Answer/ICE complete -> active call timer appears on both
      await modalB.getByRole('button', { name: 'قبول' }).click();
      await expect(modalA).toContainText(/\d{2}:\d{2}/, { timeout: 25_000 });
      await expect(modalB).toContainText(/\d{2}:\d{2}/, { timeout: 25_000 });

      // Toggle mute button on caller side (first round button before hangup)
      await modalA.locator('button').first().click();

      // Caller hangs up -> call closes cleanly for both sides
      await modalA.getByRole('button', { name: 'إنهاء' }).click();
      await expect(modalA).toBeHidden({ timeout: 10_000 });
      await expect(modalB).toBeHidden({ timeout: 10_000 });
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T4-10: Dual-Session Room Voice Mic Stage & Moderator Mic Mute/Pull Control', async ({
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

      const speaker = await apiTenantRegister(request, tenant.slug, {
        nickname: `متحدث_ستيج_${uniqueId('st').slice(-4)}`,
      });

      await pair.pageA.goto(`/c/${tenant.slug}`);
      await pair.pageA
        .getByTestId('chat-composer-input')
        .waitFor({ state: 'visible', timeout: 20_000 });
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        speaker.username,
        speaker.password
      );

      // Member B claims Mic #0
      await pair.pageB.getByTestId('mic-slot-0').locator('button').first().click();
      await expect(pair.pageB.getByTestId('mic-slot-0')).toContainText(
        speaker.self.nickname,
        { timeout: 15_000 }
      );
      await expect(pair.pageA.getByTestId('mic-slot-0')).toContainText(
        speaker.self.nickname,
        { timeout: 15_000 }
      );

      // Owner A mutes Member B's mic -> both see مكتوم
      await pair.pageA
        .getByTestId('mic-slot-0')
        .locator('button[title="كتم المايك"]')
        .click();
      await expect(pair.pageA.getByTestId('mic-slot-0')).toContainText('مكتوم', {
        timeout: 15_000,
      });
      await expect(pair.pageB.getByTestId('mic-slot-0')).toContainText('مكتوم', {
        timeout: 15_000,
      });

      // Owner A pulls Member B's mic -> slot releases immediately in both views
      await pair.pageA
        .getByTestId('mic-slot-0')
        .locator('button[title="سحب المايك"]')
        .click();
      await expect(pair.pageA.getByTestId('mic-slot-0')).toContainText('مايك 1', {
        timeout: 15_000,
      });
      await expect(pair.pageB.getByTestId('mic-slot-0')).toContainText('مايك 1', {
        timeout: 15_000,
      });
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T4-11: Dual-Session Full SaaS Journey (Super Admin -> Owner -> Support -> Member Dual Chat + Media)', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    const superCtx = await browser.newContext({ baseURL: BASE_URL });
    const supCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      // 1. Super Admin provisions brand-new owner, support, and live tenant
      await apiPlatformLogin(superCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const ownerCreds = await createPlatformUserViaSuperAdmin(superCtx.request, {
        role: 'owner',
      });
      const supportCreds = await createPlatformUserViaSuperAdmin(
        superCtx.request,
        { role: 'support' }
      );
      const liveSlug = uniqueSlug('e2e-live');
      const { tenant } = await provisionTenantViaSuperAdmin(superCtx.request, {
        slug: liveSlug,
        name: `شات رحلة ${liveSlug.slice(-4)}`,
        ownerUserId: ownerCreds.user.id,
      });

      // 2. Owner logs into /platform/owner -> opens /c/[slug]/admin -> configures theme, rules, word-filter
      await uiPlatformLogin(pair.pageA, {
        username: ownerCreds.username,
        password: ownerCreds.password,
      });
      await expect(pair.pageA).toHaveURL(/\/platform\/owner/);

      await pair.pageA.goto(`/c/${tenant.slug}/admin`);
      await expect(
        pair.pageA.getByText(`لوحة إدارة ${tenant.name}`)
      ).toBeVisible();

      expect(
        (
          await pair.contextA.request.patch(
            `${BASE_URL}/api/t/${tenant.slug}/admin/theme`,
            { data: { themePreset: 'tech-blue' } }
          )
        ).status()
      ).toBe(200);

      expect(
        (
          await pair.contextA.request.put(
            `${BASE_URL}/api/t/${tenant.slug}/admin/rules`,
            {
              data: {
                intro: 'أهلاً في الشات الجديد',
                sections: [{ title: 'قواعد عامة', items: ['الاحترام المتبادل'] }],
              },
            }
          )
        ).status()
      ).toBe(200);

      expect(
        (
          await pair.contextA.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
            {
              data: {
                pattern: 'دعاية_مخالفة',
                matchType: 'substring',
                action: 'replace',
                replacement: '***',
              },
            }
          )
        ).status()
      ).toBe(201);

      // 3. Member B enters /c/[slug] cleanly
      const memberB = await apiTenantRegister(request, tenant.slug, {
        nickname: `عضو_رحلة_${uniqueId('jr').slice(-4)}`,
      });
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        memberB.username,
        memberB.password
      );
      await expect(
        pair.pageB.locator(`[data-tenant-slug="${tenant.slug}"]`)
      ).toHaveAttribute('data-theme-preset', 'tech-blue');

      // 4. Support Staff enters with دعم فني المنصة badge
      await apiPlatformLogin(supCtx.request, {
        username: supportCreds.username,
        password: supportCreds.password,
      });
      await apiOverrideEnterTenant(supCtx.request, tenant.id);
      const supPage = await supCtx.newPage();
      await supPage.goto(`/c/${tenant.slug}`);
      await supPage
        .getByTestId('chat-composer-input')
        .waitFor({ state: 'visible', timeout: 20_000 });
      await expect(pair.pageB.getByTestId('members-list')).toContainText(
        'دعم فني المنصة',
        { timeout: 15_000 }
      );

      // 5. Support & Member exchange chat + media seamlessly
      const png = validMediaFixture('png', 'journey.png');
      const upRes = await pair.contextB.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/media`,
        {
          headers: tenantHeaders(memberB.token),
          multipart: { file: png, kind: 'chat' },
        }
      );
      expect(upRes.status()).toBe(201);
      const { id: mediaId } = (await upRes.json()) as { id: string };

      await pair.contextB.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(memberB.token),
          data: { kind: 'image', content: 'صورة الرحلة', mediaId },
        }
      );
      await expect(
        supPage.locator(`img[src="/api/t/${tenant.slug}/media/${mediaId}"]`)
      ).toBeVisible({ timeout: 15_000 });
    } finally {
      await closeDualContexts(pair);
      await superCtx.close();
      await supCtx.close();
    }
  });

  test('T4-12: Dual-Session Cross-Tenant Isolation + Desktop (1440x900) vs Mobile (390x844) RTL Parity', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser, {
      viewportA: { width: 1440, height: 900 },
      viewportB: { width: 390, height: 844 },
    });
    try {
      await apiPlatformLogin(
        request,
        SEEDED_PLATFORM_USERS.superAdmin
      );
      const { tenant: tenant1 } = await provisionTenantViaSuperAdmin(
        request
      );
      const { tenant: tenant2 } = await provisionTenantViaSuperAdmin(
        request
      );

      const mem1 = await apiTenantRegister(request, tenant1.slug, {
        nickname: `ديسكتوب_${uniqueId('d1').slice(-4)}`,
      });
      const mem2 = await apiTenantRegister(request, tenant2.slug, {
        nickname: `موبايل_${uniqueId('m2').slice(-4)}`,
      });

      await uiTenantMemberLogin(
        pair.pageA,
        tenant1.slug,
        mem1.username,
        mem1.password
      );
      await uiTenantMemberLogin(
        pair.pageB,
        tenant2.slug,
        mem2.username,
        mem2.password
      );

      // Post message + image in Tenant 1 (Desktop)
      const msg1 = `سري للشات الأول ${uniqueId('t1')}`;
      await pair.pageA.getByTestId('chat-composer-input').fill(msg1);
      await pair.pageA.getByTestId('chat-composer-send').click();
      await expect(pair.pageA.getByTestId('chat-feed')).toContainText(msg1);

      const png = validMediaFixture('png', 't1-only.png');
      const up1 = await pair.contextA.request.post(
        `${BASE_URL}/api/t/${tenant1.slug}/media`,
        {
          headers: tenantHeaders(mem1.token),
          multipart: { file: png, kind: 'chat' },
        }
      );
      expect(up1.status()).toBe(201);
      const { id: media1Id } = (await up1.json()) as { id: string };

      // Post message in Tenant 2 (Mobile)
      const msg2 = `سري للشات الثاني ${uniqueId('t2')}`;
      await pair.pageB.getByTestId('chat-composer-input').fill(msg2);
      await pair.pageB.getByTestId('chat-composer-send').click();
      await expect(pair.pageB.getByTestId('chat-feed')).toContainText(msg2);

      // Verify zero cross-tenant messages/members/media leak
      await expect(pair.pageB.getByTestId('chat-feed')).not.toContainText(msg1);
      await expect(pair.pageA.getByTestId('chat-feed')).not.toContainText(msg2);

      const sync2 = await pair.contextB.request.get(
        `${BASE_URL}/api/t/${tenant2.slug}/sync?afterMessageId=0`,
        { headers: tenantHeaders(mem2.token) }
      );
      const sync2Data = (await sync2.json()) as {
        onlineMembers: Array<{ nickname: string }>;
      };
      expect(
        sync2Data.onlineMembers.some((m) => m.nickname === mem1.self.nickname)
      ).toBe(false);

      const crossMedia = await pair.contextB.request.get(
        `${BASE_URL}/api/t/${tenant2.slug}/media/${media1Id}`,
        { headers: tenantHeaders(mem2.token) }
      );
      expect(crossMedia.status()).toBe(404);

      // Verify zero RTL horizontal overflow on both viewports
      await assertRtlAndNoOverflow(pair.pageA);
      await assertRtlAndNoOverflow(pair.pageB, {
        navSelector: 'nav[aria-label="التنقل السفلي"] button',
      });
    } finally {
      await closeDualContexts(pair);
    }
  });
});
