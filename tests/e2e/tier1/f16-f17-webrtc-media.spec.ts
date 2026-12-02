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
  probeBrowserWebRtcCapabilities,
} from '../helpers/dual-session';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  uniqueId,
} from '../helpers/env';
import { validMediaFixture } from '../helpers/media-fixtures';

test.describe('Tier 1 — F16: WebRTC Audio/Video Calls & Room Mics', () => {
  test('T1-F16-01: Room voice mic bar renders clickable slots (#0..#4) and member claims open mic slot with fake media stream', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug, {
      nickname: 'متحدث_أول',
    });

    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);
    const caps = await probeBrowserWebRtcCapabilities(page, { requestVideo: true });
    expect(caps.hasRTCPeerConnection).toBe(true);
    expect(caps.hasMediaDevices).toBe(true);
    expect(caps.audioTracks).toBeGreaterThanOrEqual(1);

    for (let i = 0; i < 5; i += 1) {
      await expect(page.getByTestId(`mic-slot-${i}`)).toBeVisible();
    }

    await page.getByTestId('mic-slot-0').locator('button').first().click();
    await expect(page.getByTestId('mic-slot-0')).toContainText('متحدث_أول', {
      timeout: 10_000,
    });
  });

  test('T1-F16-02: Member releases active mic slot and slot returns to available state', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const reg = await apiTenantRegister(request, tenant.slug, {
      nickname: 'متحدث_ثاني',
    });

    await uiTenantMemberLogin(page, tenant.slug, reg.username, reg.password);
    await page.getByTestId('mic-slot-1').locator('button').first().click();
    await expect(page.getByTestId('mic-slot-1')).toContainText('متحدث_ثاني', {
      timeout: 10_000,
    });

    await page.getByTestId('mic-slot-1').locator('button[title="ترك المايك"]').click();
    await expect(page.getByTestId('mic-slot-1')).toContainText('مايك 2', {
      timeout: 10_000,
    });
  });

  test('T1-F16-03: Moderator/Owner uses mic control (كتم المايك / سحب المايك) on active speaker', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(pair.contextA.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(pair.contextA.request);
      await apiOverrideEnterTenant(pair.contextA.request, tenant.id);

      const speaker = await apiTenantRegister(request, tenant.slug, {
        nickname: 'صاحب_المايك',
      });

      await pair.pageA.goto(`/c/${tenant.slug}`);
      await uiTenantMemberLogin(
        pair.pageB,
        tenant.slug,
        speaker.username,
        speaker.password
      );

      await pair.pageB.getByTestId('mic-slot-0').locator('button').first().click();
      await expect(pair.pageB.getByTestId('mic-slot-0')).toContainText(
        'صاحب_المايك',
        { timeout: 15_000 }
      );
      await expect(pair.pageA.getByTestId('mic-slot-0')).toContainText(
        'صاحب_المايك',
        { timeout: 15_000 }
      );

      await pair.pageA
        .getByTestId('mic-slot-0')
        .locator('button[title="كتم المايك"]')
        .click();
      await expect(pair.pageA.getByTestId('mic-slot-0')).toContainText('مكتوم', {
        timeout: 10_000,
      });

      await pair.pageA
        .getByTestId('mic-slot-0')
        .locator('button[title="سحب المايك"]')
        .click();
      await expect(pair.pageA.getByTestId('mic-slot-0')).toContainText('مايك 1', {
        timeout: 10_000,
      });
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T1-F16-04: Caller initiates 1-on-1 audio call -> displays outgoing calling modal with hangup control', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(request);

      const caller = await apiTenantRegister(request, tenant.slug);
      const callee = await apiTenantRegister(request, tenant.slug);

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

      const targetRow = pair.pageA.getByTestId(
        `member-row-${callee.self.memberId}`
      );
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();

      await pair.pageA.getByRole('button', { name: 'اتصال صوتي' }).click();
      const modalA = pair.pageA.getByTestId('webrtc-call-modal');
      await expect(modalA).toBeVisible();
      await expect(modalA).toContainText('اتصال صوتي');
      await expect(modalA.getByRole('button', { name: 'إنهاء' })).toBeVisible();
    } finally {
      await closeDualContexts(pair);
    }
  });

  test('T1-F16-05: Callee sees incoming call notification with قبول and رفض; rejecting ends call cleanly for both sides', async ({
    browser,
    request,
  }) => {
    const pair = await createDualContexts(browser);
    try {
      await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(request);

      const caller = await apiTenantRegister(request, tenant.slug);
      const callee = await apiTenantRegister(request, tenant.slug);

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

      const targetRow = pair.pageA.getByTestId(
        `member-row-${callee.self.memberId}`
      );
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();
      await pair.pageA.getByRole('button', { name: 'مكالمة فيديو' }).click();

      const modalB = pair.pageB.getByTestId('webrtc-call-modal');
      await expect(modalB).toBeVisible({ timeout: 12_000 });
      await expect(modalB.getByRole('button', { name: 'قبول' })).toBeVisible();
      await expect(modalB.getByRole('button', { name: 'رفض' })).toBeVisible();

      await modalB.getByRole('button', { name: 'رفض' }).click();
      await expect(modalB).toBeHidden({ timeout: 10_000 });
      await expect(pair.pageA.getByTestId('webrtc-call-modal')).toBeHidden({
        timeout: 10_000,
      });
    } finally {
      await closeDualContexts(pair);
    }
  });
});

test.describe('Tier 1 — F17: Per-Tenant Isolated Image Upload/Serving', () => {
  test('T1-F17-01: Member uploads valid PNG avatar via /api/t/[slug]/media and serves with 200 OK image/png', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const png = validMediaFixture('png');
    const uploadRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { file: png, kind: 'avatar' },
    });
    expect(uploadRes.status()).toBe(201);
    const body = (await uploadRes.json()) as {
      id: string;
      url: string;
      mimeType: string;
    };
    expect(body.mimeType).toBe('image/png');
    expect(body.url).toBe(`/api/t/${tenant.slug}/media/${body.id}`);

    const serveRes = await request.get(`${BASE_URL}${body.url}`);
    expect(serveRes.status()).toBe(200);
    expect(serveRes.headers()['content-type']).toContain('image/png');
    expect(serveRes.headers()['x-content-type-options']).toBe('nosniff');
  });

  test('T1-F17-02: Member uploads valid JPEG image in chat room and message renders inline image', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);
    await uiTenantMemberLogin(page, tenant.slug, member.username, member.password);

    const jpeg = validMediaFixture('jpeg');
    const uploadRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { file: jpeg, kind: 'chat' },
    });
    expect(uploadRes.status()).toBe(201);
    const uploaded = (await uploadRes.json()) as { id: string };

    const msgRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
      headers: tenantHeaders(member.token),
      data: {
        kind: 'image',
        content: `صورة ${uniqueId('img')}`,
        mediaId: uploaded.id,
      },
    });
    expect(msgRes.status()).toBe(201);

    const img = page.locator(`img[src="/api/t/${tenant.slug}/media/${uploaded.id}"]`);
    await expect(img).toBeVisible({ timeout: 10_000 });
  });

  test('T1-F17-03: Owner uploads valid WEBP/GIF banner in Admin Banner Manager and /c/[slug] displays it', async ({
    page,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const gif = validMediaFixture('gif', 'promo.gif');
    const upRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/media`,
      { multipart: { file: gif, kind: 'banner' } }
    );
    expect(upRes.status()).toBe(201);
    const uploaded = (await upRes.json()) as { id: string };

    const bannerRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/admin/banners`,
      {
        data: {
          title: 'بنر مرفوع صورة',
          placement: 'login_top',
          mediaId: uploaded.id,
          isActive: true,
        },
      }
    );
    expect(bannerRes.status()).toBe(201);

    // Clear tenant session so login gate shows top banner
    await request.post(`${BASE_URL}/api/t/${tenant.slug}/auth/logout`);
    await page.goto(`/c/${tenant.slug}`);
    await expect(
      page.locator(`img[src="/api/t/${tenant.slug}/media/${uploaded.id}"]`)
    ).toBeVisible();
  });

  test('T1-F17-04: Uploaded WEBP room cover image serves with X-Content-Type-Options: nosniff and image/webp', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    await apiOverrideEnterTenant(request, tenant.id);

    const webp = validMediaFixture('webp');
    const uploadRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      multipart: { file: webp, kind: 'room' },
    });
    expect(uploadRes.status()).toBe(201);
    const body = (await uploadRes.json()) as { url: string; mimeType: string };
    expect(body.mimeType).toBe('image/webp');

    const serveRes = await request.get(`${BASE_URL}${body.url}`);
    expect(serveRes.status()).toBe(200);
    expect(serveRes.headers()['content-type']).toContain('image/webp');
    expect(serveRes.headers()['x-content-type-options']).toBe('nosniff');
    expect(serveRes.headers()['content-security-policy']).toContain('sandbox');
  });

  test('T1-F17-05: Uploaded wall media image persists in tenant_media and loads cleanly after reload', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const png = validMediaFixture('png', 'wall.png');
    const upRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { file: png, kind: 'wall' },
    });
    expect(upRes.status()).toBe(201);
    const { id, url } = (await upRes.json()) as { id: string; url: string };
    expect(id.length).toBeGreaterThan(10);

    // Fetch twice to verify persisted BLOB serving
    const r1 = await request.get(`${BASE_URL}${url}`);
    const r2 = await request.get(`${BASE_URL}${url}`);
    expect(r1.status()).toBe(200);
    expect(r2.status()).toBe(200);
    expect((await r2.body()).byteLength).toBe(png.buffer.byteLength);
  });
});
