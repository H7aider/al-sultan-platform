import { test, expect } from '@playwright/test';
import {
  apiOverrideEnterTenant,
  apiPlatformLogin,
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
import { validMediaFixture } from '../helpers/media-fixtures';

test.describe('Tier 3 — Moderation, Ranks, Wall, Ratings & Events (T3-11..T3-18)', () => {
  test('T3-11: Avatar Upload + Delete Avatar Moderation + Audit Log', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const member = await apiTenantRegister(request, tenant.slug);
      const png = validMediaFixture('png', 'avatar-mod.png');
      const upRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/media`,
        {
          headers: tenantHeaders(member.token),
          multipart: { file: png, kind: 'avatar' },
        }
      );
      expect(upRes.status()).toBe(201);
      const uploaded = (await upRes.json()) as { id: string };

      const profRes = await memCtx.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/auth/profile`,
        {
          headers: tenantHeaders(member.token),
          data: { avatarMediaId: uploaded.id },
        }
      );
      expect(profRes.status()).toBe(200);

      const memPage = await memCtx.newPage();
      await uiTenantMemberLogin(
        memPage,
        tenant.slug,
        member.username,
        member.password
      );
      await expect(
        memPage
          .getByTestId(`member-row-${member.self.memberId}`)
          .locator(`img[src="/api/t/${tenant.slug}/media/${uploaded.id}"]`)
      ).toBeVisible();

      // Owner deletes avatar
      const delRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'delete_avatar',
            targetMemberId: member.self.memberId,
            reason: 'صورة مخالفة',
          },
        }
      );
      expect(delRes.status()).toBe(200);

      const meAfter = await memCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/auth/me`,
        { headers: tenantHeaders(member.token) }
      );
      const meBody = (await meAfter.json()) as {
        self: { avatarMediaId: string | null };
      };
      expect(meBody.self.avatarMediaId).toBeNull();

      const auditRes = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/audit-logs?action=delete_avatar`
      );
      const auditData = (await auditRes.json()) as {
        logs: Array<{ action: string; targetId: string | null }>;
      };
      expect(
        auditData.logs.some(
          (l) =>
            l.action === 'delete_avatar' &&
            l.targetId === String(member.self.memberId)
        )
      ).toBe(true);
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });

  test('T3-12: Member Rename (change_nick) + Message Cleanup (delete_messages)', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const member = await apiTenantRegister(memCtx.request, tenant.slug, {
        nickname: `اسم_قديم_${uniqueId('old').slice(-4)}`,
      });
      const spamMsgs: string[] = [];
      for (let i = 1; i <= 3; i += 1) {
        const text = `رسالة مخالفة رقم ${i} ${uniqueId('sp')}`;
        spamMsgs.push(text);
        const r = await memCtx.request.post(
          `${BASE_URL}/api/t/${tenant.slug}/messages`,
          {
            headers: tenantHeaders(member.token),
            data: { kind: 'text', content: text },
          }
        );
        expect(r.status()).toBe(201);
      }

      const newNick = `اسم_مهذب_${uniqueId('new').slice(-4)}`;
      const renameRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'change_nick',
            targetMemberId: member.self.memberId,
            newNickname: newNick,
          },
        }
      );
      expect(renameRes.status()).toBe(200);

      const cleanRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'delete_messages',
            targetMemberId: member.self.memberId,
          },
        }
      );
      expect(cleanRes.status()).toBe(200);
      const cleanBody = (await cleanRes.json()) as { deletedCount: number };
      expect(cleanBody.deletedCount).toBeGreaterThanOrEqual(3);

      const ownerPage = await ownerCtx.newPage();
      await ownerPage.goto(`/c/${tenant.slug}`);
      await expect(ownerPage.getByTestId('members-list')).toContainText(newNick);
      for (const s of spamMsgs) {
        await expect(ownerPage.getByTestId('chat-feed')).not.toContainText(s);
      }
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });

  test('T3-13: Custom Rank Builder + Permission Bitmask (KICK_ROOM + DELETE_MESSAGES without BAN_USER)', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const superModCtx = await browser.newContext({ baseURL: BASE_URL });
    const regularCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const rankRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/ranks`,
        {
          data: {
            keyName: `golden_${uniqueId('g').slice(-6)}`,
            nameAr: 'سوبر ذهبي',
            weight: 65,
            color: '#f59e0b',
            permissions: ['KICK_ROOM', 'DELETE_MESSAGES'],
          },
        }
      );
      expect(rankRes.status()).toBe(201);
      const { rank } = (await rankRes.json()) as { rank: { id: number } };

      const superMod = await apiTenantRegister(superModCtx.request, tenant.slug);
      const regular = await apiTenantRegister(regularCtx.request, tenant.slug);

      const assignRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'change_rank',
            targetMemberId: superMod.self.memberId,
            rankId: rank.id,
          },
        }
      );
      expect(assignRes.status()).toBe(200);

      // Re-login so JWT gets updated rank permissions
      const freshMod = await apiTenantLogin(superModCtx.request, tenant.slug, {
        username: superMod.username,
        password: superMod.password,
      });

      const msgRes = await regularCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(regular.token),
          data: { kind: 'text', content: 'رسالة للحذف برتبة مخصصة' },
        }
      );
      const { message } = (await msgRes.json()) as { message: { id: number } };

      // Allowed: delete_messages & kick_room
      const delMsg = await superModCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          headers: tenantHeaders(freshMod.token),
          data: { action: 'delete_messages', messageId: message.id },
        }
      );
      expect(delMsg.status()).toBe(200);

      const kickRoom = await superModCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          headers: tenantHeaders(freshMod.token),
          data: { action: 'kick_room', targetMemberId: regular.self.memberId },
        }
      );
      expect(kickRoom.status()).toBe(200);

      // Forbidden: ban_user (403)
      const banAttempt = await superModCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          headers: tenantHeaders(freshMod.token),
          data: { action: 'ban_user', targetMemberId: regular.self.memberId },
        }
      );
      expect(banAttempt.status()).toBe(403);
    } finally {
      await Promise.all([
        ownerCtx.close(),
        superModCtx.close(),
        regularCtx.close(),
      ]);
    }
  });

  test('T3-14: Auto-Mod Escalation (auto-ban word filter) + Ban Center Unban + Re-login', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const memCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const triggerWord = `تخريب_${uniqueId('ab').slice(-5)}`;
      const wfRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/admin/word-filters`,
        {
          data: {
            pattern: triggerWord,
            matchType: 'substring',
            action: 'ban',
          },
        }
      );
      expect(wfRes.status()).toBe(201);

      const fp = `fp-autoban-${uniqueId('f')}`;
      const member = await apiTenantRegister(memCtx.request, tenant.slug, {
        deviceFingerprint: fp,
      });

      // Member triggers auto-ban
      const violRes = await memCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/messages`,
        {
          headers: tenantHeaders(member.token, fp),
          data: { kind: 'text', content: `محاولة ${triggerWord} فورية` },
        }
      );
      expect(violRes.status()).toBe(403);

      // Appears in Admin Ban Center
      const bansRes = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/bans?status=active`
      );
      expect(bansRes.status()).toBe(200);
      const bansData = (await bansRes.json()) as {
        bans: Array<{ id: number; targetMemberId: number | null; isActive: boolean }>;
      };
      const activeBan = bansData.bans.find(
        (b) => b.targetMemberId === member.self.memberId && b.isActive
      );
      expect(activeBan).toBeDefined();

      // Owner unbans from Ban Center
      const unbanRes = await ownerCtx.request.patch(
        `${BASE_URL}/api/t/${tenant.slug}/admin/bans/${activeBan!.id}`
      );
      expect(unbanRes.status()).toBe(200);

      // Member can log back in cleanly
      const relogin = await apiTenantLogin(memCtx.request, tenant.slug, {
        username: member.username,
        password: member.password,
        deviceFingerprint: fp,
      });
      expect(relogin.ok).toBe(true);
    } finally {
      await Promise.all([ownerCtx.close(), memCtx.close()]);
    }
  });

  test('T3-15: Wall Post + Media Upload + Likes & Comments + مبدع الحائط Podium + Owner Points Adjust', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    const ctxB = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const memberA = await apiTenantRegister(ctxA.request, tenant.slug, {
        nickname: `مبدع_${uniqueId('wa').slice(-4)}`,
      });
      const memberB = await apiTenantRegister(ctxB.request, tenant.slug);

      const png = validMediaFixture('png', 'podium.png');
      const mediaRes = await ctxA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/media`,
        {
          headers: tenantHeaders(memberA.token),
          multipart: { file: png, kind: 'wall' },
        }
      );
      expect(mediaRes.status()).toBe(201);
      const { id: mediaId } = (await mediaRes.json()) as { id: string };

      const postRes = await ctxA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/wall/posts`,
        {
          headers: tenantHeaders(memberA.token),
          data: { content: 'مشاركة مميزة على الحائط', mediaId },
        }
      );
      expect(postRes.status()).toBe(201);
      const { post } = (await postRes.json()) as { post: { id: number } };

      expect(
        (
          await ctxB.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/like`,
            { headers: tenantHeaders(memberB.token) }
          )
        ).status()
      ).toBe(200);

      expect(
        (
          await ctxB.request.post(
            `${BASE_URL}/api/t/${tenant.slug}/wall/posts/${post.id}/comments`,
            {
              headers: tenantHeaders(memberB.token),
              data: { content: 'عمل مبدع جداً!' },
            }
          )
        ).status()
      ).toBe(201);

      const podiumRes = await ctxB.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/wall/podium`,
        { headers: tenantHeaders(memberB.token) }
      );
      expect(podiumRes.status()).toBe(200);
      const podium = (await podiumRes.json()) as {
        leaders: Array<{ memberId: number }>;
      };
      expect(podium.leaders.some((l) => l.memberId === memberA.self.memberId)).toBe(true);

      // Owner adjusts points & likes via 4x menu action
      const adjRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'adjust_points',
            targetMemberId: memberA.self.memberId,
            likesDelta: 15,
            pointsDelta: 200,
          },
        }
      );
      expect(adjRes.status()).toBe(200);
      const adjData = (await adjRes.json()) as { likesCount: number; points: number };
      expect(adjData.likesCount).toBeGreaterThanOrEqual(15);
      expect(adjData.points).toBeGreaterThanOrEqual(200);
    } finally {
      await Promise.all([ownerCtx.close(), ctxA.close(), ctxB.close()]);
    }
  });

  test('T3-16: 5-Star Rating + Member Card + Ignore (Messages Hidden While Rating Remains)', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    const ctxB = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);

      const memA = await apiTenantRegister(request, tenant.slug);
      const memB = await apiTenantRegister(ctxB.request, tenant.slug);

      const rateRes = await ctxA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/ratings`,
        {
          headers: tenantHeaders(memA.token),
          data: {
            targetMemberId: memB.self.memberId,
            stars: 5,
            review: 'عضو مميز جداً',
          },
        }
      );
      expect([200, 201]).toContain(rateRes.status());

      const pageA = await ctxA.newPage();
      await uiTenantMemberLogin(pageA, tenant.slug, memA.username, memA.password);

      const rowB = pageA.getByTestId(`member-row-${memB.self.memberId}`);
      await rowB.waitFor({ state: 'visible', timeout: 15_000 });
      await rowB.click();
      await expect(pageA.getByTestId('member-context-menu')).toContainText('5.0');

      // Member A ignores Member B
      await pageA.getByTestId('member-action-ignore').click();
      await expect(pageA.getByText('تم تجاهل العضو')).toBeVisible();

      const hiddenMsg = `رسالة متجاهلة ${uniqueId('ig')}`;
      await ctxB.request.post(`${BASE_URL}/api/t/${tenant.slug}/messages`, {
        headers: tenantHeaders(memB.token),
        data: { kind: 'text', content: hiddenMsg },
      });

      const syncA = await ctxA.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/sync?afterMessageId=0`,
        { headers: tenantHeaders(memA.token) }
      );
      const syncData = (await syncA.json()) as {
        messages: Array<{ content: string }>;
      };
      expect(syncData.messages.some((m) => m.content === hiddenMsg)).toBe(false);

      // Rating remains visible
      const ratingsRes = await ctxA.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/ratings?targetMemberId=${memB.self.memberId}`,
        { headers: tenantHeaders(memA.token) }
      );
      expect(ratingsRes.status()).toBe(200);
      const rBody = (await ratingsRes.json()) as { average: number; count: number };
      expect(rBody.average).toBe(5);
      expect(rBody.count).toBe(1);
    } finally {
      await Promise.all([ownerCtx.close(), ctxA.close(), ctxB.close()]);
    }
  });

  test('T3-17: Live Quiz (أطرد خصمك) + Winner Selects Rival for Room Kick Outcome', async ({
    browser,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const ctxA = await browser.newContext({ baseURL: BASE_URL });
    const ctxB = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const memA = await apiTenantRegister(ctxA.request, tenant.slug);
      const memB = await apiTenantRegister(ctxB.request, tenant.slug);

      // Create second room & move both players there so kick_room moves rival back to default
      const roomRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms`,
        { data: { name: 'ساحة المسابقة', isTemporary: false } }
      );
      expect(roomRes.status()).toBe(201);
      const { room: arenaRoom } = (await roomRes.json()) as {
        room: { id: number };
      };

      await ctxA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${arenaRoom.id}/join`,
        { headers: tenantHeaders(memA.token), data: {} }
      );
      await ctxB.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/rooms/${arenaRoom.id}/join`,
        { headers: tenantHeaders(memB.token), data: {} }
      );

      const quizRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/quiz`,
        {
          data: {
            roomId: arenaRoom.id,
            title: 'مسابقة أطرد خصمك',
            question: 'ما هو أكبر محيط في العالم؟',
            options: ['المحيط الهادئ', 'المحيط الأطلسي', 'المحيط الهندي'],
            correctIndex: 0,
            pointsReward: 100,
            mode: 'kick_opponent',
          },
        }
      );
      expect([200, 201]).toContain(quizRes.status());
      const { event } = (await quizRes.json()) as { event: { id: number } };

      const ansRes = await ctxA.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/events/quiz/answer`,
        {
          headers: tenantHeaders(memA.token),
          data: {
            eventId: event.id,
            selectedIndex: 0,
            targetKickMemberId: memB.self.memberId,
          },
        }
      );
      expect(ansRes.status()).toBe(200);
      const ansData = (await ansRes.json()) as {
        won: boolean;
        pointsAwarded: number;
      };
      expect(ansData.won).toBe(true);
      expect(ansData.pointsAwarded).toBeGreaterThanOrEqual(100);

      // Verify Member B was kicked/moved out of arenaRoom
      const memBMe = await ctxB.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/auth/me`,
        { headers: tenantHeaders(memB.token) }
      );
      const memBData = (await memBMe.json()) as {
        self: { currentRoomId: number | null };
      };
      expect(memBData.self.currentRoomId).not.toBe(arenaRoom.id);
    } finally {
      await Promise.all([ownerCtx.close(), ctxA.close(), ctxB.close()]);
    }
  });

  test('T3-18: Send Gift + Points Increment + Room Celebration + Profile Badge/History', async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({ baseURL: BASE_URL });
    const recCtx = await browser.newContext({ baseURL: BASE_URL });
    try {
      await apiPlatformLogin(ownerCtx.request, SEEDED_PLATFORM_USERS.superAdmin);
      const { tenant } = await provisionTenantViaSuperAdmin(ownerCtx.request);
      await apiOverrideEnterTenant(ownerCtx.request, tenant.id);

      const recipient = await apiTenantRegister(request, tenant.slug, {
        nickname: `متألق_${uniqueId('gf').slice(-4)}`,
      });
      const initialPoints = recipient.self.points;

      const giftsRes = await ownerCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/admin/gifts`
      );
      const giftsData = (await giftsRes.json()) as {
        gifts: Array<{ id: number; name: string; pointsValue: number }>;
      };
      const gift = giftsData.gifts[0];
      expect(gift).toBeDefined();

      const sendRes = await ownerCtx.request.post(
        `${BASE_URL}/api/t/${tenant.slug}/moderation/action`,
        {
          data: {
            action: 'send_gift',
            targetMemberId: recipient.self.memberId,
            giftId: gift.id,
            note: 'تستاهل كل خير',
          },
        }
      );
      expect(sendRes.status()).toBe(200);

      const recPage = await recCtx.newPage();
      await uiTenantMemberLogin(
        recPage,
        tenant.slug,
        recipient.username,
        recipient.password
      );
      await expect(recPage.getByTestId('chat-feed')).toContainText(gift.name, {
        timeout: 10_000,
      });

      const meAfter = await recCtx.request.get(
        `${BASE_URL}/api/t/${tenant.slug}/auth/me`,
        { headers: tenantHeaders(recipient.token) }
      );
      const meData = (await meAfter.json()) as { self: { points: number } };
      expect(meData.self.points).toBeGreaterThanOrEqual(
        initialPoints + gift.pointsValue
      );
    } finally {
      await Promise.all([ownerCtx.close(), recCtx.close()]);
    }
  });
});
