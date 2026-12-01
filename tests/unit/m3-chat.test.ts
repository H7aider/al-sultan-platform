import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDbPool, db } from '@/db';
import {
  announcements,
  auditLogs,
  bans,
  gifts,
  giftTransactions,
  memberAlerts,
  memberIgnores,
  memberLikes,
  messages,
  platformUsers,
  privateMessages,
  roomMics,
  rooms,
  tenantMedia,
  tenantMembers,
  tenantRanks,
  tenants,
  tenantSessions,
  tenantSettings,
  watchLogs,
  webrtcSignals,
  wordFilters,
} from '@/db/schema';
import { matchWordFilters } from '@/lib/arabic';
import { hashPassword } from '@/lib/auth';
import {
  decodePermissions,
  DEFAULT_RANK_TIERS,
  serializePermissionsMask,
} from '@/lib/permissions';
import {
  createTenantScope,
  resolveTenantBySlug,
  type ResolvedTenant,
  type TenantScope,
} from '@/lib/tenant-dal';

// Route handlers under test
import { GET as getLobby } from '@/app/api/t/[slug]/auth/lobby/route';
import { POST as postGuest } from '@/app/api/t/[slug]/auth/guest/route';
import { POST as postLogin } from '@/app/api/t/[slug]/auth/login/route';
import { POST as postRegister } from '@/app/api/t/[slug]/auth/register/route';
import { POST as postStaffLogin } from '@/app/api/t/[slug]/auth/staff-login/route';
import { POST as postLogout } from '@/app/api/t/[slug]/auth/logout/route';
import { GET as getMe } from '@/app/api/t/[slug]/auth/me/route';
import { PATCH as patchProfile } from '@/app/api/t/[slug]/auth/profile/route';
import { GET as getSync } from '@/app/api/t/[slug]/sync/route';
import { GET as getRooms, POST as postRooms } from '@/app/api/t/[slug]/rooms/route';
import { POST as postJoinRoom } from '@/app/api/t/[slug]/rooms/[id]/join/route';
import { POST as postLeaveRoom } from '@/app/api/t/[slug]/rooms/[id]/leave/route';
import { POST as postFreezeRoom } from '@/app/api/t/[slug]/rooms/[id]/freeze/route';
import { GET as getMessages, POST as postMessages } from '@/app/api/t/[slug]/messages/route';
import { DELETE as deleteMessage } from '@/app/api/t/[slug]/messages/[id]/route';
import { POST as postReactMessage } from '@/app/api/t/[slug]/messages/[id]/react/route';
import { GET as getPm, POST as postPm } from '@/app/api/t/[slug]/pm/route';
import { POST as postLike } from '@/app/api/t/[slug]/moderation/like/route';
import { POST as postAlert } from '@/app/api/t/[slug]/moderation/alert/route';
import { POST as postIgnore } from '@/app/api/t/[slug]/moderation/ignore/route';
import { GET as getAliases } from '@/app/api/t/[slug]/moderation/aliases/[memberId]/route';
import { GET as getInspect } from '@/app/api/t/[slug]/moderation/inspect/[memberId]/route';
import { POST as postModAction } from '@/app/api/t/[slug]/moderation/action/route';
import { POST as postWebrtcSignal } from '@/app/api/t/[slug]/webrtc/signal/route';
import { POST as postWebrtcMic } from '@/app/api/t/[slug]/webrtc/mic/route';
import { POST as postMedia } from '@/app/api/t/[slug]/media/route';
import { GET as getMediaById } from '@/app/api/t/[slug]/media/[id]/route';

function ctx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function makeJsonReq(
  url: string,
  method: string,
  body?: unknown,
  token?: string,
  headers?: Record<string, string>
) {
  return new Request(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(headers ?? {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function makePngBytes(size = 128): Uint8Array {
  const buf = new Uint8Array(size);
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf[4] = 0x0d;
  buf[5] = 0x0a;
  buf[6] = 0x1a;
  buf[7] = 0x0a;
  return buf;
}

async function seedEphemeralTenant(opts: {
  slug: string;
  name: string;
  ownerUserId: number;
  withFixtures: boolean;
  memberPassHash: string;
}) {
  const now = new Date();
  const [tRes] = await db.insert(tenants).values({
    slug: opts.slug,
    name: opts.name,
    ownerUserId: opts.ownerUserId,
    status: 'active',
    plan: 'royal',
    maxRooms: 25,
    maxOnline: 500,
    maxStorageMb: 512,
    createdAt: now,
    updatedAt: now,
  });
  const tenantId = Number(tRes.insertId);
  const resolved = await resolveTenantBySlug(opts.slug);
  if (!resolved) throw new Error(`Failed to resolve ephemeral tenant ${opts.slug}`);
  const scope = createTenantScope(tenantId);

  const rankMap = new Map<string, number>();
  for (const tier of DEFAULT_RANK_TIERS) {
    const [rRes] = await db.insert(tenantRanks).values({
      tenantId,
      keyName: tier.keyName,
      nameAr: tier.nameAr,
      weight: tier.weight,
      color: tier.color,
      badgeIcon: tier.badgeIcon,
      permissionsMask: serializePermissionsMask(tier.mask),
      permissionsJson: decodePermissions(tier.mask),
      isSystem: tier.isSystem,
      createdAt: now,
    });
    rankMap.set(tier.keyName, Number(rRes.insertId));
  }

  const defRoom = await scope.createRoom({
    name: 'الغرفة العامة',
    isDefault: true,
    maxUsers: 100,
  });

  await db.insert(tenantSettings).values({
    tenantId,
    chatTitle: opts.name,
    welcomeMessage: 'أهلاً بكم',
    themePreset: 'royal-dark',
    primaryColor: '#d97706',
    accentColor: '#6366f1',
    bgColor: '#0f172a',
    allowGuests: true,
    allowRegistration: true,
    defaultRoomId: defRoom?.id ?? null,
    rulesJson: { sections: [] },
    staffLoginTitle: 'بوابة الإدارة',
    staffLoginSubtitle: 'للمشرفين فقط',
    staffLoginShowRoster: true,
    likeCooldownHours: 24,
    updatedAt: now,
  });

  if (opts.withFixtures) {
    await scope.createRoom({
      name: 'ركن الأصدقاء',
      isDefault: false,
      maxUsers: 50,
    });

    await scope.upsertWordFilter({
      pattern: 'سبام اعلاني',
      matchType: 'substring',
      action: 'replace',
      replacement: '***',
    });
    await scope.upsertWordFilter({
      pattern: 'احتيال',
      matchType: 'substring',
      action: 'block',
    });

    await db.insert(gifts).values({
      tenantId,
      name: 'وردة السلطان',
      iconEmoji: '🌹',
      pointsValue: 15,
      animationStyle: 'sparkle',
      isActive: true,
      createdAt: now,
    });

    await scope.createMember({
      platformUserId: opts.ownerUserId,
      username: 'owner_fahad',
      nickname: 'فهد_المالك',
      decoratedNick: '👑 فهد_المالك',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('owner') ?? null,
      nickColor: '#f59e0b',
      currentRoomId: defRoom?.id ?? null,
    });
    await scope.createMember({
      username: 'mod_sultan',
      nickname: 'مراقب_الشات',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('moderator') ?? null,
      nickColor: '#10b981',
      currentRoomId: defRoom?.id ?? null,
    });
    const zaidMember = await scope.createMember({
      username: 'zaid_vip',
      nickname: 'زيد_الشات',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('member') ?? null,
      nickColor: '#38bdf8',
      currentRoomId: defRoom?.id ?? null,
    });
    if (zaidMember) {
      await scope.updateMember(zaidMember.id, { likesCount: 12 });
    }
    const vipMember = await scope.createMember({
      username: 'vip_sultan',
      nickname: 'سلطان_VIP',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('vip') ?? null,
      nickColor: '#ec4899',
      currentRoomId: defRoom?.id ?? null,
    });
    if (vipMember) {
      await scope.updateMember(vipMember.id, { likesCount: 40 });
    }
    await scope.createMember({
      username: 'reem_chat',
      nickname: 'ريم_الشات',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('member') ?? null,
      nickColor: '#38bdf8',
      currentRoomId: defRoom?.id ?? null,
    });
  } else {
    await scope.createMember({
      username: 'member_b',
      nickname: 'عضو_المستأجر_ب',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('member') ?? null,
      currentRoomId: defRoom?.id ?? null,
    });
  }

  return { tenant: resolved, scope, defaultRoomId: defRoom!.id };
}

describe('Milestone M3 — White-Label Chat APIs, Realtime Sync, 4x Menu, WebRTC & Media', () => {
  const runTag = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const slugA = `m3-chat-a-${runTag}`.replace(/[^a-z0-9-]/g, '-');
  const slugB = `m3-chat-b-${runTag}`.replace(/[^a-z0-9-]/g, '-');
  const superUsername = `m3_super_${runTag}`.slice(0, 60);
  const superPassword = 'SuperTest#2026';

  let tenantA!: ResolvedTenant;
  let tenantB!: ResolvedTenant;
  let scopeA!: TenantScope;
  let scopeB!: TenantScope;
  let defaultRoomAId = 0;
  let ownerUserId = 0;
  let superUserId = 0;

  beforeAll(async () => {
    const now = new Date();
    const [memberPassHash, superPassHash, ownerPassHash] = await Promise.all([
      hashPassword('MemberPass#2026'),
      hashPassword(superPassword),
      hashPassword('OwnerTest#2026'),
    ]);

    const [ownerRes] = await db.insert(platformUsers).values({
      username: `m3_owner_${runTag}`.slice(0, 60),
      displayName: 'مالك اختبار م3',
      email: `m3_owner_${runTag}@test.local`,
      passwordHash: ownerPassHash,
      role: 'owner',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    ownerUserId = Number(ownerRes.insertId);

    const [superRes] = await db.insert(platformUsers).values({
      username: superUsername,
      displayName: 'مدير أعلى اختبار م3',
      email: `m3_super_${runTag}@test.local`,
      passwordHash: superPassHash,
      role: 'super_admin',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    superUserId = Number(superRes.insertId);

    const seededA = await seedEphemeralTenant({
      slug: slugA,
      name: 'شات اختبار م3 الرئيسي',
      ownerUserId,
      withFixtures: true,
      memberPassHash,
    });
    tenantA = seededA.tenant;
    scopeA = seededA.scope;
    defaultRoomAId = seededA.defaultRoomId;

    const seededB = await seedEphemeralTenant({
      slug: slugB,
      name: 'شات اختبار م3 المعزول',
      ownerUserId,
      withFixtures: false,
      memberPassHash,
    });
    tenantB = seededB.tenant;
    scopeB = seededB.scope;
  }, 60_000);

  afterAll(async () => {
    try {
      const tenantIds = [tenantA?.id, tenantB?.id].filter(
        (id): id is number => typeof id === 'number' && id > 0
      );
      if (tenantIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.tenantId, tenantIds));
        await db.delete(giftTransactions).where(inArray(giftTransactions.tenantId, tenantIds));
        await db.delete(watchLogs).where(inArray(watchLogs.tenantId, tenantIds));
        await db.delete(webrtcSignals).where(inArray(webrtcSignals.tenantId, tenantIds));
        await db.delete(privateMessages).where(inArray(privateMessages.tenantId, tenantIds));
        await db.delete(memberAlerts).where(inArray(memberAlerts.tenantId, tenantIds));
        await db.delete(memberIgnores).where(inArray(memberIgnores.tenantId, tenantIds));
        await db.delete(memberLikes).where(inArray(memberLikes.tenantId, tenantIds));
        await db.delete(announcements).where(inArray(announcements.tenantId, tenantIds));
        await db.delete(messages).where(inArray(messages.tenantId, tenantIds));
        await db.delete(bans).where(inArray(bans.tenantId, tenantIds));
        await db.delete(wordFilters).where(inArray(wordFilters.tenantId, tenantIds));
        await db.delete(gifts).where(inArray(gifts.tenantId, tenantIds));
        await db.delete(roomMics).where(inArray(roomMics.tenantId, tenantIds));
        await db.delete(rooms).where(inArray(rooms.tenantId, tenantIds));
        await db.delete(tenantMedia).where(inArray(tenantMedia.tenantId, tenantIds));
        await db.delete(tenantSessions).where(inArray(tenantSessions.tenantId, tenantIds));
        await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, tenantIds));
        await db.delete(tenantRanks).where(inArray(tenantRanks.tenantId, tenantIds));
        await db.delete(tenantSettings).where(inArray(tenantSettings.tenantId, tenantIds));
        await db.delete(tenants).where(inArray(tenants.id, tenantIds));
      }

      const pUserIds = [ownerUserId, superUserId].filter((id) => id > 0);
      if (pUserIds.length > 0) {
        await db.delete(platformUsers).where(inArray(platformUsers.id, pUserIds));
      }
    } finally {
      await closeDbPool();
    }
  }, 60_000);

  it('1. Auth: Lobby, Guest, Register, Login, Stealth gating, Staff-Login, Logout & Cross-Tenant 403', async () => {
    const lobbyRes = await getLobby(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/lobby`, 'GET'),
      ctx({ slug: slugA })
    );
    expect(lobbyRes.status).toBe(200);
    const lobbyJson = await lobbyRes.json();
    expect(lobbyJson.tenant.slug).toBe(slugA);

    // Guest login
    const guestRes = await postGuest(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/guest`, 'POST', {
        nickname: `زائر_${runTag}`,
        country: 'SA',
        deviceFingerprint: `fp_guest_${runTag}`,
      }),
      ctx({ slug: slugA })
    );
    expect(guestRes.status).toBe(201);
    const guestJson = await guestRes.json();
    expect(guestJson.roleKey).toBe('visitor');
    expect(guestJson.rankWeight).toBe(0);

    // Register & duplicate 409
    const regUser = `m3user_${runTag}`;
    const regRes = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: regUser,
        nickname: `عضو_${runTag}`,
        password: 'TestUser#2026',
        deviceFingerprint: `fp_reg_${runTag}`,
      }),
      ctx({ slug: slugA })
    );
    expect(regRes.status).toBe(201);
    const regJson = await regRes.json();

    const dupRes = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: regUser,
        nickname: 'اسم مكرر',
        password: 'TestUser#2026',
      }),
      ctx({ slug: slugA })
    );
    expect(dupRes.status).toBe(409);

    // Wrong password -> 401
    const badLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: regUser,
        password: 'WrongPassword',
      }),
      ctx({ slug: slugA })
    );
    expect(badLogin.status).toBe(401);

    // Regular member stealth -> 403 STEALTH_NOT_ALLOWED
    const regStealth = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'zaid_vip',
        password: 'MemberPass#2026',
        isStealth: true,
      }),
      ctx({ slug: slugA })
    );
    expect(regStealth.status).toBe(403);

    // Owner stealth login -> wrong pwd 401, right pwd 200 & hidden from regular member's /sync
    const ownerStealth = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'owner_fahad',
        password: 'WrongOwnerPassword',
        isStealth: true,
      }),
      ctx({ slug: slugA })
    );
    expect(ownerStealth.status).toBe(401);

    const ownerStealthOk = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'owner_fahad',
        password: 'MemberPass#2026',
        isStealth: true,
      }),
      ctx({ slug: slugA })
    );
    expect(ownerStealthOk.status).toBe(200);
    const ownerStealthJson = await ownerStealthOk.json();
    expect(ownerStealthJson.isStealth).toBe(true);

    // Regular member sync should NOT see stealth owner
    const syncReg = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync`, 'GET', undefined, regJson.token),
      ctx({ slug: slugA })
    );
    expect(syncReg.status).toBe(200);
    const syncRegJson = await syncReg.json();
    expect(
      syncRegJson.onlineMembers.some((m: { id: number }) => m.id === ownerStealthJson.memberId)
    ).toBe(false);

    // Owner sync DOES see stealth owner
    const syncOwner = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync`, 'GET', undefined, ownerStealthJson.token),
      ctx({ slug: slugA })
    );
    const syncOwnerJson = await syncOwner.json();
    expect(
      syncOwnerJson.onlineMembers.some((m: { id: number }) => m.id === ownerStealthJson.memberId)
    ).toBe(true);

    // Cross-tenant token -> 403 CROSS_TENANT_TOKEN
    const crossSync = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugB}/sync`, 'GET', undefined, regJson.token),
      ctx({ slug: slugB })
    );
    expect(crossSync.status).toBe(403);
    const crossJson = await crossSync.json();
    expect(crossJson.code).toBe('CROSS_TENANT_TOKEN');

    // Staff-login: regular member rejected 403, mod_sultan allowed 200
    const staffRegFail = await postStaffLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/staff-login`, 'POST', {
        username: 'zaid_vip',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    expect(staffRegFail.status).toBe(403);

    const staffModOk = await postStaffLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/staff-login`, 'POST', {
        username: 'mod_sultan',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    expect(staffModOk.status).toBe(200);

    // Logout revokes session -> subsequent sync returns 401
    const logoutRes = await postLogout(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/logout`, 'POST', undefined, guestJson.token),
      ctx({ slug: slugA })
    );
    expect(logoutRes.status).toBe(200);

    const afterLogoutSync = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync`, 'GET', undefined, guestJson.token),
      ctx({ slug: slugA })
    );
    expect(afterLogoutSync.status).toBe(401);
  }, 150_000);

  it('2. Rooms: Protected Gates (minLikes, password, POST /messages gate), Immediate Temp Room Cleanup & Freeze', async () => {
    const ownerRes = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'owner_fahad',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const ownerJson = await ownerRes.json();

    const zaidRes = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'zaid_vip',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const zaidJson = await zaidRes.json();

    const vipRes = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'vip_sultan',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const vipJson = await vipRes.json();

    // Create gated room (minLikes: 30, password: 'secret-room')
    const createGated = await postRooms(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms`,
        'POST',
        {
          name: `غرفة محمية ${runTag}`,
          password: 'secret-room',
          minLikes: 30,
          isTemporary: false,
        },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(createGated.status).toBe(201);
    const gatedRoom = (await createGated.json()).room;

    // Bug 1 Regression: Posting directly to an unjoined gated room MUST return 403!
    const zaidUnjoinedPost = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: gatedRoom.id, content: 'محاولة إرسال لغرفة لم أنضم إليها' },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(zaidUnjoinedPost.status).toBe(403);

    const vipUnjoinedNoPwdPost = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: gatedRoom.id, content: 'محاولة إرسال لغرفة محمية بكلمة مرور بدون انضمام' },
        vipJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(vipUnjoinedNoPwdPost.status).toBe(403);

    // zaid_vip (12 likes) -> 403 MIN_LIKES_REQUIRED
    const zaidJoin = await postJoinRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${gatedRoom.id}/join`,
        'POST',
        { password: 'secret-room' },
        zaidJson.token
      ),
      ctx({ slug: slugA, id: String(gatedRoom.id) })
    );
    expect(zaidJoin.status).toBe(403);
    expect((await zaidJoin.json()).code).toBe('MIN_LIKES_REQUIRED');

    // vip_sultan (40 likes) wrong password -> 403 ROOM_PASSWORD_REQUIRED
    const vipWrongPwd = await postJoinRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${gatedRoom.id}/join`,
        'POST',
        { password: 'wrong' },
        vipJson.token
      ),
      ctx({ slug: slugA, id: String(gatedRoom.id) })
    );
    expect(vipWrongPwd.status).toBe(403);
    expect((await vipWrongPwd.json()).code).toBe('ROOM_PASSWORD_REQUIRED');

    // vip_sultan right password -> 200, then POST /messages into joined gatedRoom -> 201
    const vipRightPwd = await postJoinRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${gatedRoom.id}/join`,
        'POST',
        { password: 'secret-room' },
        vipJson.token
      ),
      ctx({ slug: slugA, id: String(gatedRoom.id) })
    );
    expect(vipRightPwd.status).toBe(200);

    const vipJoinedPost = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: gatedRoom.id, content: 'رسالة بعد الانضمام الصحيح للغرفة' },
        vipJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(vipJoinedPost.status).toBe(201);
    const vipJoinedMsgId = (await vipJoinedPost.json()).message.id;

    // Iteration 3 Regression: Unjoined member reacting to a gated room's message MUST return 403
    const zaidUnjoinedReact = await postReactMessage(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages/${vipJoinedMsgId}/react`,
        'POST',
        { emoji: '🔥' },
        zaidJson.token
      ),
      ctx({ slug: slugA, id: String(vipJoinedMsgId) })
    );
    expect(zaidUnjoinedReact.status).toBe(403);

    const vipJoinedReact = await postReactMessage(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages/${vipJoinedMsgId}/react`,
        'POST',
        { emoji: '🔥' },
        vipJson.token
      ),
      ctx({ slug: slugA, id: String(vipJoinedMsgId) })
    );
    expect(vipJoinedReact.status).toBe(200);

    // Create temp room, join, leave -> immediately deleted!
    const createTemp = await postRooms(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms`,
        'POST',
        { name: `مؤقتة ${runTag}`, isTemporary: true },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(createTemp.status).toBe(201);
    const tempRoom = (await createTemp.json()).room;

    const joinTemp = await postJoinRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${tempRoom.id}/join`,
        'POST',
        {},
        ownerJson.token
      ),
      ctx({ slug: slugA, id: String(tempRoom.id) })
    );
    expect(joinTemp.status).toBe(200);

    const leaveTemp = await postLeaveRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${tempRoom.id}/leave`,
        'POST',
        {},
        ownerJson.token
      ),
      ctx({ slug: slugA, id: String(tempRoom.id) })
    );
    expect(leaveTemp.status).toBe(200);
    const leaveJson = await leaveTemp.json();
    expect(leaveJson.tempRoomDeleted).toBe(true);

    const roomsAfterLeave = await getRooms(
      makeJsonReq(`http://localhost/api/t/${slugA}/rooms`, 'GET', undefined, ownerJson.token),
      ctx({ slug: slugA })
    );
    const roomsListJson = await roomsAfterLeave.json();
    expect(roomsListJson.rooms.some((r: { id: number }) => r.id === tempRoom.id)).toBe(false);

    // Freeze default room -> regular member blocked, owner allowed
    const freezeOn = await postFreezeRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${defaultRoomAId}/freeze`,
        'POST',
        { isFrozen: true },
        ownerJson.token
      ),
      ctx({ slug: slugA, id: String(defaultRoomAId) })
    );
    expect(freezeOn.status).toBe(200);

    const zaidFrozenMsg = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: 'رسالة أثناء التجميد' },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(zaidFrozenMsg.status).toBe(403);
    expect((await zaidFrozenMsg.json()).code).toBe('ROOM_FROZEN');

    const ownerFrozenMsg = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: 'رسالة الإدارة أثناء التجميد' },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(ownerFrozenMsg.status).toBe(201);

    // Unfreeze
    await postFreezeRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${defaultRoomAId}/freeze`,
        'POST',
        { isFrozen: false },
        ownerJson.token
      ),
      ctx({ slug: slugA, id: String(defaultRoomAId) })
    );
  }, 150_000);

  it('3. Messages, Arabic Word Filters, Post-Filter Nick Validation, Profile Sync, Reactions & PM Override', async () => {
    const warnFilter = await scopeA.upsertWordFilter({
      pattern: `تحذير_${runTag}`,
      matchType: 'substring',
      action: 'warn',
    });
    const muteFilter = await scopeA.upsertWordFilter({
      pattern: `كتم_${runTag}`,
      matchType: 'substring',
      action: 'mute',
      muteDurationMinutes: 10,
    });
    const banFilter = await scopeA.upsertWordFilter({
      pattern: `حظر_${runTag}`,
      matchType: 'substring',
      action: 'ban',
    });
    // Bug 4 Regression: empty replacement filter that wipes nickname below 2 chars
    await scopeA.upsertWordFilter({
      pattern: 'نكسيء',
      matchType: 'substring',
      action: 'replace',
      replacement: '',
    });
    expect(warnFilter.id).toBeGreaterThan(0);
    expect(muteFilter.id).toBeGreaterThan(0);
    expect(banFilter.id).toBeGreaterThan(0);

    const ownerLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'owner_fahad',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const ownerJson = await ownerLogin.json();

    const reemLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'reem_chat',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const reemJson = await reemLogin.json();

    // Bug 4 Regression: Post-filter nickname < 2 chars rejected in register, guest, and profile;
    // valid profile update returns new member.nickname immediately!
    const badRegNick = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `badnick_${runTag}`,
        nickname: 'نكسيء',
        password: 'TestUser#2026',
      }),
      ctx({ slug: slugA })
    );
    expect(badRegNick.status).toBe(400);
    expect((await badRegNick.json()).code).toBe('INVALID_NICKNAME');

    const badGuestNick = await postGuest(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/guest`, 'POST', {
        nickname: 'نكسيء',
      }),
      ctx({ slug: slugA })
    );
    expect(badGuestNick.status).toBe(400);
    expect((await badGuestNick.json()).code).toBe('INVALID_NICKNAME');

    const badProfileNick = await patchProfile(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/auth/profile`,
        'PATCH',
        { nickname: 'نكسيء' },
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(badProfileNick.status).toBe(400);
    expect((await badProfileNick.json()).code).toBe('INVALID_NICKNAME');

    const goodProfileNick = await patchProfile(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/auth/profile`,
        'PATCH',
        { nickname: 'ريم_المحدثة' },
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(goodProfileNick.status).toBe(200);
    const goodProfileBody = await goodProfileNick.json();
    expect(goodProfileBody.self.nickname).toBe('ريم_المحدثة');
    expect(goodProfileBody.self.decoratedNick).toBe('ريم_المحدثة');

    // > 4000 chars rejected
    const tooLong = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: 'أ'.repeat(4001) },
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(tooLong.status).toBe(400);

    // Seeded replace filter with obfuscation
    const replaceMsg = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: 'مرحبا سـ.ـبـا.م اعلاني هنا' },
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(replaceMsg.status).toBe(201);
    const replaceBody = await replaceMsg.json();
    expect(replaceBody.message.content).toContain('***');
    expect(replaceBody.message.content).not.toContain('اعلاني');

    // Seeded block filter
    const blockMsg = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: 'يوجد احتيال مالي خطير' },
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(blockMsg.status).toBe(400);

    // Iteration 3 Regression: Arabic word-filter bypasses (U+061C, U+2060, U+034F, space+digit, emoji interleaving)
    // and UTF-16 emoji-offset preservation for replace mode
    const fraudRule = [
      {
        id: 901,
        pattern: 'احتيال',
        matchType: 'substring' as const,
        action: 'block' as const,
        isActive: true,
      },
    ];
    for (const bypassPayload of [
      'اح\u061Cتيال',
      'اح\u2060تيال',
      'اح\u2061تيال',
      'اح\u034Fتيال',
      'ا 1 ح 2 ت 3 ي 4 ا 5 ل',
      'ا1 ح2 ت3 ي4 ا5 ل',
      'ا😀ح😀ت😀ي😀ا😀ل',
      'ا 😀 ح 😀 ت 😀 ي 😀 ا 😀 ل',
    ]) {
      const wfRes = matchWordFilters(bypassPayload, fraudRule);
      expect(wfRes.blocked).toBe(true);
      expect(wfRes.matched).toBe(true);

      const postBypass = await postMessages(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/messages`,
          'POST',
          { roomId: defaultRoomAId, content: bypassPayload },
          reemJson.token
        ),
        ctx({ slug: slugA })
      );
      expect(postBypass.status).toBe(400);
      expect((await postBypass.json()).code).toBe('WORD_FILTER_BLOCKED');
    }

    const emojiOffsetReplace = matchWordFilters('😀🔥 كلمة محظوره هنا', [
      {
        id: 902,
        pattern: 'كلمة',
        matchType: 'substring',
        action: 'replace',
        replacement: '[محذوف]',
        isActive: true,
      },
    ]);
    expect(emojiOffsetReplace.matched).toBe(true);
    expect(emojiOffsetReplace.sanitizedText).toBe('😀🔥 [محذوف] محظوره هنا');

    const interleavedEmojiReplace = matchWordFilters('😀🔥 ا😀ح😀ت😀ي😀ا😀ل هنا', [
      {
        id: 903,
        pattern: 'احتيال',
        matchType: 'substring',
        action: 'replace',
        replacement: '[محذوف]',
        isActive: true,
      },
    ]);
    expect(interleavedEmojiReplace.matched).toBe(true);
    expect(interleavedEmojiReplace.sanitizedText).toBe('😀🔥 [محذوف] هنا');

    // Warn filter -> allowed + alert created
    const warnMsg = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: `نص مع تحذير_${runTag}` },
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(warnMsg.status).toBe(201);
    const warnBody = await warnMsg.json();
    expect(warnBody.warning).toBeTruthy();

    // Reaction toggle & Delete
    const reactRes = await postReactMessage(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages/${warnBody.message.id}/react`,
        'POST',
        { emoji: '🔥' },
        ownerJson.token
      ),
      ctx({ slug: slugA, id: String(warnBody.message.id) })
    );
    expect(reactRes.status).toBe(200);
    const reactJson = await reactRes.json();
    expect(reactJson.reactionsJson['🔥']).toContain(ownerJson.memberId);

    const delRes = await deleteMessage(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages/${warnBody.message.id}`,
        'DELETE',
        undefined,
        ownerJson.token
      ),
      ctx({ slug: slugA, id: String(warnBody.message.id) })
    );
    expect(delRes.status).toBe(200);

    // Register disposable test user for mute & ban filter tests
    const filtUser = `filt_${runTag}`;
    const filtReg = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: filtUser,
        nickname: `اختبار_فلتر_${runTag}`,
        password: 'TestUser#2026',
      }),
      ctx({ slug: slugA })
    );
    const filtJson = await filtReg.json();

    // Mute filter
    const muteRes = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: `تجربة كتم_${runTag}` },
        filtJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(muteRes.status).toBe(403);
    expect((await muteRes.json()).code).toBe('WORD_FILTER_MUTED');

    // Subsequent message blocked by mute
    const mutedFollowup = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: 'هل أنا مكتوم؟' },
        filtJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(mutedFollowup.status).toBe(403);
    expect((await mutedFollowup.json()).code).toBe('MEMBER_MUTED');

    // Clear mute and trigger ban filter
    await scopeA.updateMember(filtJson.memberId, { isMutedUntil: null });
    const banFilterRes = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: `كلمة حظر_${runTag}` },
        filtJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(banFilterRes.status).toBe(403);
    expect((await banFilterRes.json()).code).toBe('WORD_FILTER_BAN');

    // PM nopm override
    const zaidLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'zaid_vip',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const zaidJson = await zaidLogin.json();

    const patchRes = await patchProfile(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/auth/profile`,
        'PATCH',
        { pmDisabled: true },
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(patchRes.status).toBe(200);
    const patchBody = await patchRes.json();
    expect(patchBody.self.pmDisabled).toBe(true);

    const regularPmBlocked = await postPm(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/pm`,
        'POST',
        { toMemberId: reemJson.memberId, content: 'مرحبا خاص' },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(regularPmBlocked.status).toBe(403);
    expect((await regularPmBlocked.json()).code).toBe('PM_DISABLED');

    const ownerPmOverride = await postPm(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/pm`,
        'POST',
        { toMemberId: reemJson.memberId, content: 'رسالة إدارية عاجلة' },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(ownerPmOverride.status).toBe(201);
    const pmBody = await ownerPmOverride.json();
    expect(pmBody.privateMessage.isForcedOverride).toBe(true);

    const getPmRes = await getPm(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/pm?peerMemberId=${ownerJson.memberId}`,
        'GET',
        undefined,
        reemJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(getPmRes.status).toBe(200);
    const getPmJson = await getPmRes.json();
    expect(getPmJson.privateMessages.length).toBeGreaterThan(0);

    // Check getMessages & getMe
    const meRes = await getMe(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/me`, 'GET', undefined, ownerJson.token),
      ctx({ slug: slugA })
    );
    expect(meRes.status).toBe(200);
    const msgsRes = await getMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages?roomId=${defaultRoomAId}`,
        'GET',
        undefined,
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(msgsRes.status).toBe(200);
  }, 150_000);

  it('4. 4-Action Regular Menu vs 4x Owner/SuperAdmin Moderation & Super Admin Immunity', async () => {
    const ownerLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'owner_fahad',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const ownerJson = await ownerLogin.json();

    const modLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'mod_sultan',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const modJson = await modLogin.json();

    const superLogin = await postStaffLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/staff-login`, 'POST', {
        username: superUsername,
        password: superPassword,
      }),
      ctx({ slug: slugA })
    );
    expect(superLogin.status).toBe(200);
    const superJson = await superLogin.json();

    const zaidLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'zaid_vip',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const zaidJson = await zaidLogin.json();

    // Bug 2 Regression: Rank hierarchy & Super Admin immunity on moderation/action delete_messages (messageId)
    const ownerMsgRes = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: `رسالة المالك ${runTag}` },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(ownerMsgRes.status).toBe(201);
    const ownerMsgId = (await ownerMsgRes.json()).message.id;

    const superMsgRes = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: `رسالة المدير الأعلى ${runTag}` },
        superJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(superMsgRes.status).toBe(201);
    const superMsgId = (await superMsgRes.json()).message.id;

    const modDeleteOwnerMsg = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'delete_messages', messageId: ownerMsgId },
        modJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(modDeleteOwnerMsg.status).toBe(403);
    expect((await modDeleteOwnerMsg.json()).code).toBe('RANK_FORBIDDEN');

    const modDeleteSuperMsg = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'delete_messages', messageId: superMsgId },
        modJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(modDeleteSuperMsg.status).toBe(403);
    expect((await modDeleteSuperMsg.json()).code).toBe('RANK_FORBIDDEN');

    const ownerDeleteSuperMsg = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'delete_messages', messageId: superMsgId },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(ownerDeleteSuperMsg.status).toBe(403);
    expect((await ownerDeleteSuperMsg.json()).code).toBe('RANK_FORBIDDEN');

    const missingMsgDelete = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'delete_messages', messageId: 999_999_999 },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(missingMsgDelete.status).toBe(404);

    const superDeleteOwnerMsg = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'delete_messages', messageId: ownerMsgId },
        superJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(superDeleteOwnerMsg.status).toBe(200);
    expect((await superDeleteOwnerMsg.json()).deletedCount).toBe(1);

    // Register target member with unique fingerprint
    const targetReg = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `target_${runTag}`,
        nickname: `مستهدف_${runTag}`,
        password: 'TestUser#2026',
        deviceFingerprint: `fp_target_${runTag}`,
      }),
      ctx({ slug: slugA })
    );
    const targetJson = await targetReg.json();

    // Regular member basic 4 actions
    const likeRes = await postLike(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/like`,
        'POST',
        { targetMemberId: targetJson.memberId },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(likeRes.status).toBe(200);

    const likeCooldown = await postLike(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/like`,
        'POST',
        { targetMemberId: targetJson.memberId },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(likeCooldown.status).toBe(429);

    const alertRes = await postAlert(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/alert`,
        'POST',
        { targetMemberId: targetJson.memberId, message: 'تحية طيبة' },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(alertRes.status).toBe(201);

    // Regular member calling 4x moderation/action -> 403
    const regForbidden = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'ban_user', targetMemberId: targetJson.memberId },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(regForbidden.status).toBe(403);

    // Ignore hides target's messages in sync
    const targetMsgRes = await postMessages(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/messages`,
        'POST',
        { roomId: defaultRoomAId, content: `رسالة متجاهلة ${runTag}` },
        targetJson.token
      ),
      ctx({ slug: slugA })
    );
    const targetMsgId = (await targetMsgRes.json()).message.id;

    await postIgnore(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/ignore`,
        'POST',
        { targetMemberId: targetJson.memberId },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );

    const zaidSync = await getSync(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}&afterMessageId=${targetMsgId - 1}`,
        'GET',
        undefined,
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    const zaidSyncJson = await zaidSync.json();
    expect(
      zaidSyncJson.messages.some((m: { id: number }) => m.id === targetMsgId)
    ).toBe(false);

    // Super Admin immunity: Owner CANNOT ban/kick/mute Super Admin!
    for (const badAction of ['ban_user', 'kick_global', 'kick_room', 'mute_user']) {
      const immRes = await postModAction(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/moderation/action`,
          'POST',
          { action: badAction, targetMemberId: superJson.memberId },
          ownerJson.token
        ),
        ctx({ slug: slugA })
      );
      expect(immRes.status).toBe(403);
    }

    // Owner 4x actions on target member
    const watchRes = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'watch_user', targetMemberId: targetJson.memberId, enabled: true },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(watchRes.status).toBe(200);

    const changeNickRes = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        {
          action: 'change_nick',
          targetMemberId: targetJson.memberId,
          newNickname: `معدل_${runTag}`,
          newDecoratedNick: `✨ معدل_${runTag}`,
        },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(changeNickRes.status).toBe(200);

    const aliasesRes = await getAliases(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/aliases/${targetJson.memberId}`,
        'GET',
        undefined,
        ownerJson.token
      ),
      ctx({ slug: slugA, memberId: String(targetJson.memberId) })
    );
    expect(aliasesRes.status).toBe(200);
    const aliasesJson = await aliasesRes.json();
    expect(aliasesJson.aliases).toContain(`مستهدف_${runTag}`);
    expect(aliasesJson.aliases).toContain(`معدل_${runTag}`);

    const inspectRes = await getInspect(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/inspect/${targetJson.memberId}`,
        'GET',
        undefined,
        ownerJson.token
      ),
      ctx({ slug: slugA, memberId: String(targetJson.memberId) })
    );
    expect(inspectRes.status).toBe(200);
    const inspectJson = await inspectRes.json();
    expect(inspectJson.member.passwordHash).toBeUndefined();

    const ranks = await scopeA.listRanks();
    const vipRank = ranks.find((r) => r.keyName === 'vip')!;
    const secondRoom = (await scopeA.listRooms()).find((r) => !r.isDefault)!;
    const giftList = await scopeA.listGifts();

    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            {
              action: 'change_rank',
              targetMemberId: targetJson.memberId,
              rankId: vipRank.id,
              durationDays: 7,
            },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            {
              action: 'adjust_points',
              targetMemberId: targetJson.memberId,
              likesDelta: 10,
              pointsDelta: 50,
            },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    const annRes = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        {
          action: 'send_announcement',
          message: `إعلان تجريبي ${runTag}`,
          supersOnly: false,
          roomId: defaultRoomAId,
        },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(annRes.status).toBe(200);

    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            {
              action: 'send_gift',
              targetMemberId: targetJson.memberId,
              giftId: giftList[0].id,
              roomId: defaultRoomAId,
            },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            {
              action: 'official_warn',
              targetMemberId: targetJson.memberId,
              message: 'تحذير رسمي تجريبي',
            },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            {
              action: 'move_user',
              targetMemberId: targetJson.memberId,
              targetRoomId: secondRoom.id,
            },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    // Iteration 3 Regression: After move_user (defaultRoomAId -> secondRoom.id),
    // polling /sync with stale ?roomId=defaultRoomAId MUST return 200 with secondRoom.id!
    const movedSync = await getSync(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}&afterMessageId=0`,
        'GET',
        undefined,
        targetJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(movedSync.status).toBe(200);
    const movedSyncJson = await movedSync.json();
    expect(movedSyncJson.self.currentRoomId).toBe(secondRoom.id);
    expect(movedSyncJson.activeRoomState.room.id).toBe(secondRoom.id);

    // Kick room blocks re-joining that room
    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            {
              action: 'kick_room',
              targetMemberId: targetJson.memberId,
              roomId: secondRoom.id,
              reason: 'طرد غرفة تجريبي',
            },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    // Iteration 3 Regression: After kick_room from secondRoom.id,
    // polling /sync with stale ?roomId=secondRoom.id MUST return 200 with defaultRoomAId (no 403 loop)!
    const kickedSync = await getSync(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/sync?roomId=${secondRoom.id}&afterMessageId=0`,
        'GET',
        undefined,
        targetJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(kickedSync.status).toBe(200);
    const kickedSyncJson = await kickedSync.json();
    expect(kickedSyncJson.self.currentRoomId).toBe(defaultRoomAId);
    expect(kickedSyncJson.activeRoomState.room.id).toBe(defaultRoomAId);

    const rejoinKicked = await postJoinRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${secondRoom.id}/join`,
        'POST',
        {},
        targetJson.token
      ),
      ctx({ slug: slugA, id: String(secondRoom.id) })
    );
    expect(rejoinKicked.status).toBe(403);
    expect((await rejoinKicked.json()).code).toBe('ROOM_KICKED');

    // Delete member messages & delete avatar & ban + unban
    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            { action: 'delete_messages', targetMemberId: targetJson.memberId },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await postModAction(
          makeJsonReq(
            `http://localhost/api/t/${slugA}/moderation/action`,
            'POST',
            { action: 'delete_avatar', targetMemberId: targetJson.memberId },
            ownerJson.token
          ),
          ctx({ slug: slugA })
        )
      ).status
    ).toBe(200);

    const banRes = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        {
          action: 'ban_user',
          targetMemberId: targetJson.memberId,
          banType: 'combined',
          durationMinutes: 60,
          reason: 'حظر اختباري',
        },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(banRes.status).toBe(200);
    const banId = (await banRes.json()).ban.id;

    // Banned fingerprint cannot even enter as guest!
    const bannedGuest = await postGuest(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/guest`, 'POST', {
        nickname: 'محاولة_التفاف',
        deviceFingerprint: `fp_target_${runTag}`,
      }),
      ctx({ slug: slugA })
    );
    expect(bannedGuest.status).toBe(403);

    // Unban
    const unbanRes = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        { action: 'unban_user', banId },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(unbanRes.status).toBe(200);
  }, 150_000);

  it('5. WebRTC Signaling, Room Mic Stage (incl. empty-slot mute guard & clean claim) & Isolated Media Upload/Quota', async () => {
    const ownerLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'owner_fahad',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const ownerJson = await ownerLogin.json();

    const modLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'mod_sultan',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const modJson = await modLogin.json();

    const zaidLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'zaid_vip',
        password: 'MemberPass#2026',
      }),
      ctx({ slug: slugA })
    );
    const zaidJson = await zaidLogin.json();

    // Ensure zaid in defaultRoomAId
    await postJoinRoom(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/rooms/${defaultRoomAId}/join`,
        'POST',
        {},
        zaidJson.token
      ),
      ctx({ slug: slugA, id: String(defaultRoomAId) })
    );

    // WebRTC signaling: ring -> accept -> cross-tenant 404 -> /sync delivery
    const sigRing = await postWebrtcSignal(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/signal`,
        'POST',
        {
          toMemberId: zaidJson.memberId,
          callMode: 'audio',
          signalType: 'ring',
          payload: {},
        },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(sigRing.status).toBe(201);
    const { callId } = await sigRing.json();

    const sigAccept = await postWebrtcSignal(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/signal`,
        'POST',
        {
          callId,
          toMemberId: ownerJson.memberId,
          callMode: 'audio',
          signalType: 'accept',
          payload: {},
        },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(sigAccept.status).toBe(201);

    // Cross-tenant target -> 404
    const memberB = (await scopeB.listMembers({ limit: 1 }))[0];
    const crossSig = await postWebrtcSignal(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/signal`,
        'POST',
        {
          toMemberId: memberB.id,
          callMode: 'audio',
          signalType: 'ring',
        },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(crossSig.status).toBe(404);

    // Verify zaid receives the ring signal via /sync
    const zaidSync = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync?afterSignalId=0`, 'GET', undefined, zaidJson.token),
      ctx({ slug: slugA })
    );
    const zaidSyncJson = await zaidSync.json();
    expect(
      zaidSyncJson.signals.some(
        (s: { callId: string; signalType: string }) =>
          s.callId === callId && s.signalType === 'ring'
      )
    ).toBe(true);

    // Bug 3 Regression: mod_mute / mod_unmute on unoccupied slot -> 400 MIC_SLOT_EMPTY
    const emptyModMute = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'mod_mute', roomId: defaultRoomAId, slotIndex: 4 },
        modJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(emptyModMute.status).toBe(400);
    expect((await emptyModMute.json()).code).toBe('MIC_SLOT_EMPTY');

    const emptyModUnmute = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'mod_unmute', roomId: defaultRoomAId, slotIndex: 4 },
        modJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(emptyModUnmute.status).toBe(400);
    expect((await emptyModUnmute.json()).code).toBe('MIC_SLOT_EMPTY');

    // Even if slot 4 had a stale isMutedByMod=true in DB, claiming it resets isMutedByMod to false
    await scopeA.setRoomMic(defaultRoomAId, 4, { isMutedByMod: true });
    const claim4 = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'claim', roomId: defaultRoomAId, slotIndex: 4 },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(claim4.status).toBe(200);
    const claim4Json = await claim4.json();
    const slot4After = claim4Json.mics.find((m: { slotIndex: number }) => m.slotIndex === 4);
    expect(slot4After.holderMemberId).toBe(ownerJson.memberId);
    expect(slot4After.isMutedByMod).toBe(false);

    // Room Mic Stage: claim, 409 conflict, speaking, mod_mute, mod_pull
    const claim0 = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'claim', roomId: defaultRoomAId, slotIndex: 0 },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(claim0.status).toBe(200);

    const conflict0 = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'claim', roomId: defaultRoomAId, slotIndex: 0 },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(conflict0.status).toBe(409);

    const speak0 = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'speaking', roomId: defaultRoomAId, slotIndex: 0, isSpeaking: true },
        zaidJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(speak0.status).toBe(200);

    const modMute0 = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'mod_mute', roomId: defaultRoomAId, slotIndex: 0 },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(modMute0.status).toBe(200);

    const modPull0 = await postWebrtcMic(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/webrtc/mic`,
        'POST',
        { action: 'mod_pull', roomId: defaultRoomAId, slotIndex: 0 },
        ownerJson.token
      ),
      ctx({ slug: slugA })
    );
    expect(modPull0.status).toBe(200);

    // Isolated Media Upload: reject SVG (415), accept PNG (201), 404 cross-tenant GET, enforce maxStorageMb
    const svgForm = new FormData();
    svgForm.append('kind', 'chat');
    svgForm.append(
      'file',
      new File([Buffer.from('<svg></svg>')], 'evil.svg', { type: 'image/svg+xml' })
    );
    const svgRes = await postMedia(
      new Request(`http://localhost/api/t/${slugA}/media`, {
        method: 'POST',
        headers: { authorization: `Bearer ${zaidJson.token}` },
        body: svgForm,
      }),
      ctx({ slug: slugA })
    );
    expect(svgRes.status).toBe(415);

    const pngForm = new FormData();
    pngForm.append('kind', 'chat');
    pngForm.append(
      'file',
      new File([new Uint8Array(makePngBytes(256))], 'ok.png', { type: 'image/png' })
    );
    const pngRes = await postMedia(
      new Request(`http://localhost/api/t/${slugA}/media`, {
        method: 'POST',
        headers: { authorization: `Bearer ${zaidJson.token}` },
        body: pngForm,
      }),
      ctx({ slug: slugA })
    );
    expect(pngRes.status).toBe(201);
    const pngJson = await pngRes.json();

    // Same-tenant media GET -> 200
    const sameGet = await getMediaById(
      new Request(`http://localhost/api/t/${slugA}/media/${pngJson.id}`, { method: 'GET' }),
      ctx({ slug: slugA, id: pngJson.id })
    );
    expect(sameGet.status).toBe(200);
    expect(sameGet.headers.get('content-type')).toBe('image/png');

    // Cross-tenant media GET -> 404
    const crossGet = await getMediaById(
      new Request(`http://localhost/api/t/${slugB}/media/${pngJson.id}`, { method: 'GET' }),
      ctx({ slug: slugB, id: pngJson.id })
    );
    expect(crossGet.status).toBe(404);

    // Quota test: set maxStorageMb = 1, upload 1.2 MiB PNG -> 413 STORAGE_QUOTA_EXCEEDED
    await db
      .update(tenants)
      .set({ maxStorageMb: 1 })
      .where(eq(tenants.id, tenantA.id));
    const bigForm = new FormData();
    bigForm.append('kind', 'chat');
    bigForm.append(
      'file',
      new File([new Uint8Array(makePngBytes(1_200_000))], 'big.png', { type: 'image/png' })
    );
    const quotaRes = await postMedia(
      new Request(`http://localhost/api/t/${slugA}/media`, {
        method: 'POST',
        headers: { authorization: `Bearer ${zaidJson.token}` },
        body: bigForm,
      }),
      ctx({ slug: slugA })
    );
    expect(quotaRes.status).toBe(413);
    expect((await quotaRes.json()).code).toBe('STORAGE_QUOTA_EXCEEDED');
  }, 150_000);
});
