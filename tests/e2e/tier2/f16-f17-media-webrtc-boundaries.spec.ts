import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantRegister,
  provisionTenantViaSuperAdmin,
  tenantHeaders,
} from '../helpers/auth';
import { BASE_URL, SEEDED_PLATFORM_USERS, uniqueId } from '../helpers/env';
import {
  oversizedPngFixture,
  spoofedExeAsPngFixture,
  spoofedHtmlAsPngFixture,
  validMediaFixture,
  zeroByteFixture,
} from '../helpers/media-fixtures';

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

test.describe('Tier 2 — F16 Boundaries: WebRTC Signaling, Mic Gates & Permissions', () => {
  test('T2-F16-01: Mic Slot Contention & Likes Gate reject unauthorized/duplicate claims cleanly', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(request);
    const { cookieValue: adminToken } = await apiOverrideEnterTenant(request, tenant.id);
    expect(adminToken).toBeTruthy();

    const m1 = await apiTenantRegister(request, tenant.slug);
    const m2 = await apiTenantRegister(request, tenant.slug);

    // m1 claims slot 0 in default room
    const claim1 = await request.post(`${BASE_URL}/api/t/${tenant.slug}/webrtc/mic`, {
      headers: tenantHeaders(m1.token),
      data: { action: 'claim', roomId: defaultRoomId, slotIndex: 0 },
    });
    expect(claim1.status()).toBe(200);

    // m2 tries to claim already-occupied slot 0 -> 409 conflict
    const claim2 = await request.post(`${BASE_URL}/api/t/${tenant.slug}/webrtc/mic`, {
      headers: tenantHeaders(m2.token),
      data: { action: 'claim', roomId: defaultRoomId, slotIndex: 0 },
    });
    expect(claim2.status()).toBe(409);

    // Room with micMinLikes = 25 blocks m2 on open slot 1 -> 403
    const gatedRoomRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms`, {
      headers: tenantHeaders(adminToken!),
      data: {
        name: `صوتية_مقيدة_${uniqueId('vc')}`,
        voiceEnabled: true,
        micMinLikes: 25,
        isTemporary: false,
      },
    });
    expect(gatedRoomRes.status()).toBe(201);
    const { room: gatedRoom } = (await gatedRoomRes.json()) as { room: { id: number } };

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/rooms/${gatedRoom.id}/join`, {
      headers: tenantHeaders(m2.token),
      data: {},
    });
    const gatedMic = await request.post(`${BASE_URL}/api/t/${tenant.slug}/webrtc/mic`, {
      headers: tenantHeaders(m2.token),
      data: { action: 'claim', roomId: gatedRoom.id, slotIndex: 0 },
    });
    expect(gatedMic.status()).toBe(403);
    expect(((await gatedMic.json()) as { code: string }).code).toBe('MIC_MIN_LIKES_REQUIRED');
  });

  test('T2-F16-02: Cross-Tenant Signal Rejection: Tenant A member signaling Tenant B member returns 403/404', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const memA = await apiTenantRegister(request, tA.tenant.slug);
    const memB = await apiTenantRegister(request, tB.tenant.slug);
    const memBId = await resolveMemberId(request, tB.tenant.slug, memB);

    const sigRes = await request.post(
      `${BASE_URL}/api/t/${tA.tenant.slug}/webrtc/signal`,
      {
        headers: tenantHeaders(memA.token),
        data: {
          toMemberId: memBId,
          callMode: 'audio',
          signalType: 'ring',
          payload: { callerNick: 'متصل_عابر' },
        },
      }
    );
    expect([403, 404]).toContain(sigRes.status());
  });

  test('T2-F16-03: Ignored Target Call Rejection returns 403 IGNORED_BY_TARGET', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const caller = await apiTenantRegister(request, tenant.slug);
    const callee = await apiTenantRegister(request, tenant.slug);
    const callerId = await resolveMemberId(request, tenant.slug, caller);
    const calleeId = await resolveMemberId(request, tenant.slug, callee);

    const ignoreRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/moderation/ignore`,
      { headers: tenantHeaders(callee.token), data: { targetMemberId: callerId } }
    );
    expect(ignoreRes.status()).toBe(200);

    const callRes = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/webrtc/signal`,
      {
        headers: tenantHeaders(caller.token),
        data: {
          toMemberId: calleeId,
          callMode: 'video',
          signalType: 'ring',
          payload: {},
        },
      }
    );
    expect(callRes.status()).toBe(403);
    expect(((await callRes.json()) as { code: string }).code).toBe('IGNORED_BY_TARGET');
  });

  test('T2-F16-04: Hangup cleanup allows target to receive subsequent new calls cleanly', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const caller = await apiTenantRegister(request, tenant.slug);
    const callee = await apiTenantRegister(request, tenant.slug);
    const calleeId = await resolveMemberId(request, tenant.slug, callee);

    const callId1 = uniqueId('call1');
    const ring1 = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/webrtc/signal`,
      {
        headers: tenantHeaders(caller.token),
        data: {
          callId: callId1,
          toMemberId: calleeId,
          callMode: 'audio',
          signalType: 'ring',
          payload: {},
        },
      }
    );
    expect(ring1.status()).toBe(201);

    const hangup1 = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/webrtc/signal`,
      {
        headers: tenantHeaders(caller.token),
        data: {
          callId: callId1,
          toMemberId: calleeId,
          callMode: 'audio',
          signalType: 'hangup',
          payload: {},
        },
      }
    );
    expect(hangup1.status()).toBe(201);

    const callId2 = uniqueId('call2');
    const ring2 = await request.post(
      `${BASE_URL}/api/t/${tenant.slug}/webrtc/signal`,
      {
        headers: tenantHeaders(caller.token),
        data: {
          callId: callId2,
          toMemberId: calleeId,
          callMode: 'video',
          signalType: 'ring',
          payload: {},
        },
      }
    );
    expect(ring2.status()).toBe(201);

    const syncRes = await request.get(`${BASE_URL}/api/t/${tenant.slug}/sync`, {
      headers: tenantHeaders(callee.token),
    });
    expect(syncRes.status()).toBe(200);
    const syncData = (await syncRes.json()) as {
      signals: Array<{ callId: string; signalType: string }>;
    };
    expect(syncData.signals.some((s) => s.callId === callId2 && s.signalType === 'ring')).toBe(
      true
    );
  });

  test('T2-F16-05: Regular member attempting to force-pull or mod-mute another user mic receives 403', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant, defaultRoomId } = await provisionTenantViaSuperAdmin(request);

    const speaker = await apiTenantRegister(request, tenant.slug);
    const attacker = await apiTenantRegister(request, tenant.slug);

    await request.post(`${BASE_URL}/api/t/${tenant.slug}/webrtc/mic`, {
      headers: tenantHeaders(speaker.token),
      data: { action: 'claim', roomId: defaultRoomId, slotIndex: 2 },
    });

    for (const action of ['mod_mute', 'mod_pull', 'mute_all']) {
      const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/webrtc/mic`, {
        headers: tenantHeaders(attacker.token),
        data: { action, roomId: defaultRoomId, slotIndex: 2 },
      });
      expect(res.status(), `Action ${action} by regular member must be 403`).toBe(403);
    }
  });
});

test.describe('Tier 2 — F17 Boundaries: Isolated Media Validation & Security', () => {
  test('T2-F17-01: Cross-Tenant Media Isolation: GET /api/t/<slugB>/media/<idFromA> returns 404', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const tA = await provisionTenantViaSuperAdmin(request);
    const tB = await provisionTenantViaSuperAdmin(request);

    const memA = await apiTenantRegister(request, tA.tenant.slug);
    const png = validMediaFixture('png', 'secret-a.png');
    const upRes = await request.post(`${BASE_URL}/api/t/${tA.tenant.slug}/media`, {
      headers: tenantHeaders(memA.token),
      multipart: { file: png, kind: 'chat' },
    });
    expect(upRes.status()).toBe(201);
    const { id: mediaIdA } = (await upRes.json()) as { id: string };

    const crossFetch = await request.get(
      `${BASE_URL}/api/t/${tB.tenant.slug}/media/${mediaIdA}`
    );
    expect(crossFetch.status()).toBe(404);
  });

  test('T2-F17-02: Invalid Magic Bytes: .png file containing HTML or EXE bytes is rejected (415)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    for (const spoofed of [spoofedHtmlAsPngFixture(), spoofedExeAsPngFixture()]) {
      const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
        headers: tenantHeaders(member.token),
        multipart: { file: spoofed, kind: 'chat' },
      });
      expect(res.status(), `Expected 415 for spoofed ${spoofed.name}`).toBe(415);
      expect(((await res.json()) as { code: string }).code).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
  });

  test('T2-F17-03: Oversized Upload (> 2 MiB) is rejected with 413 FILE_TOO_LARGE', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const bigFile = oversizedPngFixture(Math.floor(2.5 * 1024 * 1024));
    const res = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { file: bigFile, kind: 'chat' },
    });
    expect(res.status()).toBe(413);
    expect(((await res.json()) as { code: string }).code).toBe('FILE_TOO_LARGE');
  });

  test('T2-F17-04: Zero-byte or missing file upload payload is rejected cleanly (400)', async ({
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);
    const member = await apiTenantRegister(request, tenant.slug);

    const emptyRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { file: zeroByteFixture(), kind: 'chat' },
    });
    expect(emptyRes.status()).toBe(400);

    const missingRes = await request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
      headers: tenantHeaders(member.token),
      multipart: { kind: 'chat' },
    });
    expect(missingRes.status()).toBe(400);
  });

  test('T2-F17-05: Unauthenticated POST /api/t/[slug]/media returns 401', async ({
    browser,
    request,
  }) => {
    await apiPlatformLogin(request, SEEDED_PLATFORM_USERS.superAdmin);
    const { tenant } = await provisionTenantViaSuperAdmin(request);

    const cleanCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      const res = await cleanCtx.request.post(`${BASE_URL}/api/t/${tenant.slug}/media`, {
        multipart: { file: validMediaFixture('png'), kind: 'chat' },
      });
      expect(res.status()).toBe(401);
    } finally {
      await cleanCtx.close();
    }
  });
});
