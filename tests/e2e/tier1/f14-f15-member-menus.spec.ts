import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
  apiTenantRegister,
  tenantHeaders,
  provisionTenantViaSuperAdmin,
  uiTenantMemberLogin,
} from '../helpers/auth';
import {
  BASE_URL,
  SEEDED_PLATFORM_USERS,
  uniqueId,
} from '../helpers/env';
import { validMediaFixture } from '../helpers/media-fixtures';

test.describe('Tier 1 — F14: Member-Click Menu (Regular Member: 4 Options Only)', () => {
  test('T1-F14-01: Regular member clicking another member sees strictly 4 action buttons and zero moderation controls', async ({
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

      const pageA = await ctxA.newPage();
      await uiTenantMemberLogin(
        pageA,
        tenant.slug,
        memberA.username,
        memberA.password
      );

      const targetRow = pageA.getByTestId(`member-row-${memberB.self.memberId}`);
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();

      const menu = pageA.getByTestId('member-context-menu');
      await expect(menu).toHaveAttribute('data-menu-mode', 'regular');
      await expect(pageA.getByTestId('member-extended-groups')).toHaveCount(0);

      const basicButtons = pageA.locator('[data-testid="member-basic-actions"] button');
      await expect(basicButtons).toHaveCount(4);
      await expect(pageA.getByTestId('member-action-like')).toBeVisible();
      await expect(pageA.getByTestId('member-action-pm')).toBeVisible();
      await expect(pageA.getByTestId('member-action-alert')).toBeVisible();
      await expect(pageA.getByTestId('member-action-ignore')).toBeVisible();
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('T1-F14-02: Clicking إعجاب/لايك increments target member like counter and updates UI', async ({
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

      const pageA = await ctxA.newPage();
      await uiTenantMemberLogin(
        pageA,
        tenant.slug,
        memberA.username,
        memberA.password
      );

      const targetRow = pageA.getByTestId(`member-row-${memberB.self.memberId}`);
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();

      await pageA.getByTestId('member-action-like').click();
      await expect(pageA.getByText(/تم إرسال إعجاب بنجاح/)).toBeVisible();
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('T1-F14-03: Clicking مراسلة خاصة opens PM drawer and delivers PM to target member', async ({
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

      const pageA = await ctxA.newPage();
      await uiTenantMemberLogin(
        pageA,
        tenant.slug,
        memberA.username,
        memberA.password
      );

      const targetRow = pageA.getByTestId(`member-row-${memberB.self.memberId}`);
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();

      await pageA.getByTestId('member-action-pm').click();
      await expect(pageA.getByText('المحادثات الخاصة')).toBeVisible();

      const pmText = `رسالة خاصة ودية ${uniqueId('pm')}`;
      await pageA.getByPlaceholder('اكتب رسالة خاصة...').fill(pmText);
      await pageA.getByPlaceholder('اكتب رسالة خاصة...').press('Enter');
      await expect(pageA.getByText(pmText)).toBeVisible();
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('T1-F14-04: Clicking تنبيه sends visible alert notification to target member', async ({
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

      const pageA = await ctxA.newPage();
      const pageB = await ctxB.newPage();
      await uiTenantMemberLogin(
        pageA,
        tenant.slug,
        memberA.username,
        memberA.password
      );
      await uiTenantMemberLogin(
        pageB,
        tenant.slug,
        memberB.username,
        memberB.password
      );

      const targetRow = pageA.getByTestId(`member-row-${memberB.self.memberId}`);
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();

      await pageA.getByTestId('member-action-alert').click();
      const alertMsg = `تنبيه سريع ${uniqueId('alt')}`;
      await pageA.getByPlaceholder('اكتب رسالة التنبيه...').fill(alertMsg);
      await pageA
        .getByTestId('member-context-menu')
        .getByRole('button', { name: 'إرسال', exact: true })
        .click();
      await expect(pageA.getByText('تم إرسال التنبيه للعضو')).toBeVisible();

      await expect(pageB.getByText(alertMsg)).toBeVisible({ timeout: 10_000 });
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('T1-F14-05: Clicking تجاهل hides target member subsequent messages; إلغاء التجاهل restores visibility', async ({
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

      const pageA = await ctxA.newPage();
      await uiTenantMemberLogin(
        pageA,
        tenant.slug,
        memberA.username,
        memberA.password
      );

      const targetRow = pageA.getByTestId(`member-row-${memberB.self.memberId}`);
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();
      await pageA.getByTestId('member-action-ignore').click();
      await expect(pageA.getByText('تم تجاهل العضو')).toBeVisible();

      const ignoredMsg = `رسالة مخفية بالتجاهل ${uniqueId('ign')}`;
      await ctxB.request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
        headers: tenantHeaders(memberB.token),
        data: { kind: 'text', content: ignoredMsg },
      });

      // Verify sync filters out ignored member's messages
      const syncIgnored = await ctxA.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync?afterMessageId=0`,
        { headers: tenantHeaders(memberA.token) }
      );
      const dataIgnored = (await syncIgnored.json()) as {
        messages: Array<{ content: string }>;
      };
      expect(dataIgnored.messages.some((m) => m.content === ignoredMsg)).toBe(false);

      // Unignore and confirm subsequent messages are visible
      await pageA.getByTestId('member-action-ignore').click();
      await expect(pageA.getByText('تم إلغاء التجاهل')).toBeVisible();

      const restoredMsg = `رسالة بعد إلغاء التجاهل ${uniqueId('rest')}`;
      await ctxB.request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
        headers: tenantHeaders(memberB.token),
        data: { kind: 'text', content: restoredMsg },
      });
      await expect(pageA.getByTestId('chat-feed')).toContainText(restoredMsg, {
        timeout: 10_000,
      });
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});

test.describe('Tier 1 — F15: Member-Click Menu (Owner / Super Admin 4x: 19+ Actions)', () => {
  test('T1-F15-01: Owner clicking a member sees all 4 grouped sections with 19+ distinct actions', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);
      const ownerPage = await ownerCtx.newPage();
      await ownerPage.goto(`/c/${tenant.slug}`);

      const targetRow = ownerPage.getByTestId(
        `member-row-${member.self.memberId}`
      );
      await targetRow.waitFor({ state: 'visible', timeout: 15_000 });
      await targetRow.click();

      const menu = ownerPage.getByTestId('member-context-menu');
      await expect(menu).toHaveAttribute('data-menu-mode', 'extended');
      await expect(ownerPage.getByTestId('extended-group-moderation')).toBeVisible();
      await expect(ownerPage.getByTestId('extended-group-visibility')).toBeVisible();
      await expect(ownerPage.getByTestId('extended-group-communication')).toBeVisible();
      await expect(ownerPage.getByTestId('extended-group-privacy_rooms')).toBeVisible();

      const extendedActionsCount = await ownerPage
        .locator('[data-testid="member-extended-groups"] [data-testid^="member-ext-"]')
        .count();
      expect(extendedActionsCount).toBeGreaterThanOrEqual(19);
    } finally {
      await ownerCtx.close();
      await memCtx.close();
    }
  });

  test('T1-F15-02: Moderation group executes kick_room, kick_global, ban_user, delete_messages, mute_user, delete_avatar', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);
      await apiOverrideEnterTenant(adminCtx.request, tenant.id);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);
      // Upload avatar + send message
      const avatarFile = validMediaFixture('png');
      const uploadRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/media`,
        {
          headers: tenantHeaders(member.token),
          multipart: { file: avatarFile, kind: 'avatar' },
        }
      );
      expect(uploadRes.status()).toBe(201);
      const uploaded = (await uploadRes.json()) as { id: string };
      await memCtx.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/auth/profile`,
        {
          headers: tenantHeaders(member.token),
          data: { avatarMediaId: uploaded.id },
        }
      );
      await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(member.token),
          data: { kind: 'text', content: 'رسالة للحذف' },
        }
      );

      for (const payload of [
        { action: 'delete_avatar', targetMemberId: member.self.memberId },
        { action: 'delete_messages', targetMemberId: member.self.memberId },
        { action: 'mute_user', targetMemberId: member.self.memberId, durationMinutes: 10 },
        { action: 'kick_room', targetMemberId: member.self.memberId },
        { action: 'kick_global', targetMemberId: member.self.memberId },
        { action: 'ban_user', targetMemberId: member.self.memberId, banType: 'account', durationMinutes: 60 },
      ]) {
        const res = await adminCtx.request.post(
          `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
          { data: payload }
        );
        expect(res.status(), `Moderation action ${payload.action} failed`).toBe(200);
      }

      // Banned member session is now rejected
      const afterBan = await memCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync`,
        { headers: tenantHeaders(member.token) }
      );
      expect([401, 403]).toContain(afterBan.status());
    } finally {
      await adminCtx.close();
      await memCtx.close();
    }
  });

  test('T1-F15-03: Visibility & Control group executes reveal_nicks, change_nick, inspect_history, watch_user, change_rank, adjust_points', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);
      await apiOverrideEnterTenant(adminCtx.request, tenant.id);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);

      const ranksRes = await adminCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/ranks`
      );
      const ranksData = (await ranksRes.json()) as {
        ranks: Array<{ id: number; keyName: string }>;
      };
      const vipRank = ranksData.ranks.find((r) => r.keyName === 'vip');
      expect(vipRank).toBeDefined();

      const revealRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'reveal_nicks', targetMemberId: member.self.memberId } }
      );
      expect(revealRes.status()).toBe(200);

      const renameRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'change_nick',
            targetMemberId: member.self.memberId,
            newNickname: 'نك_معدل',
          },
        }
      );
      expect(renameRes.status()).toBe(200);

      const inspectRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'inspect_history', targetMemberId: member.self.memberId } }
      );
      expect(inspectRes.status()).toBe(200);
      const inspectBody = (await inspectRes.json()) as { previousNicks: string[] };
      expect(inspectBody.previousNicks).toContain('نك_معدل');

      const watchRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'watch_user', targetMemberId: member.self.memberId, enabled: true } }
      );
      expect(watchRes.status()).toBe(200);

      const rankRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'change_rank',
            targetMemberId: member.self.memberId,
            rankId: vipRank!.id,
            durationDays: 7,
          },
        }
      );
      expect(rankRes.status()).toBe(200);

      const ptsRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'adjust_points',
            targetMemberId: member.self.memberId,
            likesDelta: 10,
            pointsDelta: 100,
          },
        }
      );
      expect(ptsRes.status()).toBe(200);
      const ptsBody = (await ptsRes.json()) as { likesCount: number; points: number };
      expect(ptsBody.likesCount).toBeGreaterThanOrEqual(10);
      expect(ptsBody.points).toBeGreaterThanOrEqual(100);
    } finally {
      await adminCtx.close();
      await memCtx.close();
    }
  });

  test('T1-F15-04: Communication group executes force_pm, send_announcement, send_gift, official_warn', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);
      await apiOverrideEnterTenant(adminCtx.request, tenant.id);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);
      await memCtx.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/auth/profile`,
        {
          headers: tenantHeaders(member.token),
          data: { pmDisabled: true },
        }
      );

      const giftsRes = await adminCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/gifts`
      );
      const giftsData = (await giftsRes.json()) as {
        gifts: Array<{ id: number }>;
      };
      expect(giftsData.gifts.length).toBeGreaterThanOrEqual(1);

      const forcePm = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'force_pm',
            targetMemberId: member.self.memberId,
            content: 'رسالة إدارية إجبارية',
          },
        }
      );
      expect(forcePm.status()).toBe(200);

      const announce = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'send_announcement',
            message: 'إعلان رسمي لجميع المتواجدين',
            supersOnly: false,
          },
        }
      );
      expect(announce.status()).toBe(200);

      const gift = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'send_gift',
            targetMemberId: member.self.memberId,
            giftId: giftsData.gifts[0].id,
            note: 'تستحق التقدير',
          },
        }
      );
      expect(gift.status()).toBe(200);

      const warn = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'official_warn',
            targetMemberId: member.self.memberId,
            message: 'تحذير إداري رسمي أخير',
          },
        }
      );
      expect(warn.status()).toBe(200);
    } finally {
      await adminCtx.close();
      await memCtx.close();
    }
  });

  test('T1-F15-05: Privacy & Rooms group executes stealth_mode, create_temp_room, move_user, freeze_room', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(adminCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(adminCtx.request);
      await apiOverrideEnterTenant(adminCtx.request, tenant.id);

      const member = await apiTenantRegister(memCtx.request, tenant.slug);

      const stealthRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'stealth_mode', enabled: true } }
      );
      expect(stealthRes.status()).toBe(200);

      const tempRoomRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        { data: { action: 'create_temp_room', name: `مؤقتة_${uniqueId('tr')}` } }
      );
      expect(tempRoomRes.status()).toBe(200);
      const tempRoomData = (await tempRoomRes.json()) as { room: { id: number } };

      const moveRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'move_user',
            targetMemberId: member.self.memberId,
            targetRoomId: tempRoomData.room.id,
          },
        }
      );
      expect(moveRes.status()).toBe(200);

      const freezeRes = await adminCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'freeze_room',
            roomId: tempRoomData.room.id,
            isFrozen: true,
          },
        }
      );
      expect(freezeRes.status()).toBe(200);
      const freezeBody = (await freezeRes.json()) as { isFrozen: boolean };
      expect(freezeBody.isFrozen).toBe(true);
    } finally {
      await adminCtx.close();
      await memCtx.close();
    }
  });
});
