import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDbPool, db } from '@/db';
import {
  auditLogs,
  bans,
  eventEntries,
  events,
  gifts,
  giftTransactions,
  memberAlerts,
  messages,
  platformUsers,
  roomMics,
  rooms,
  tenantMedia,
  tenantMembers,
  tenantRanks,
  tenants,
  tenantSessions,
  tenantSettings,
  userRatings,
  wallComments,
  wallPosts,
  watchLogs,
  wordFilters,
} from '@/db/schema';
import { normalizeArabicText } from '@/lib/arabic';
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

// Auth & media route handlers for realistic end-to-end test tokens
import { POST as postGuest } from '@/app/api/t/[slug]/auth/guest/route';
import { POST as postLogin } from '@/app/api/t/[slug]/auth/login/route';
import { POST as postRegister } from '@/app/api/t/[slug]/auth/register/route';
import { POST as postMedia } from '@/app/api/t/[slug]/media/route';
import { POST as postModAction } from '@/app/api/t/[slug]/moderation/action/route';
import { GET as getSync } from '@/app/api/t/[slug]/sync/route';
import { getLatestActiveEvent } from '@/components/chat/server/chat-helpers';

// M5 Route handlers under test
import {
  GET as getWallPosts,
  POST as postWallPost,
} from '@/app/api/t/[slug]/wall/posts/route';
import {
  DELETE as deleteWallPost,
  PATCH as patchWallPost,
} from '@/app/api/t/[slug]/wall/posts/[postId]/route';
import { POST as postWallLike } from '@/app/api/t/[slug]/wall/posts/[postId]/like/route';
import {
  GET as getWallComments,
  POST as postWallComment,
} from '@/app/api/t/[slug]/wall/posts/[postId]/comments/route';
import { DELETE as deleteWallComment } from '@/app/api/t/[slug]/wall/posts/[postId]/comments/[commentId]/route';
import { GET as getWallPodium } from '@/app/api/t/[slug]/wall/podium/route';
import {
  GET as getRatings,
  POST as postRating,
} from '@/app/api/t/[slug]/ratings/route';
import { GET as getEvents } from '@/app/api/t/[slug]/events/route';
import { POST as postQuiz } from '@/app/api/t/[slug]/events/quiz/route';
import { POST as postQuizAnswer } from '@/app/api/t/[slug]/events/quiz/answer/route';
import { POST as postQuizKickRival } from '@/app/api/t/[slug]/events/quiz/kick-rival/route';
import {
  GET as getWheel,
  POST as postWheel,
} from '@/app/api/t/[slug]/events/wheel/route';
import { POST as postPoll } from '@/app/api/t/[slug]/events/polls/route';
import { POST as postPollVote } from '@/app/api/t/[slug]/events/polls/[eventId]/vote/route';

function ctx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function makeJsonReq(
  url: string,
  method: string,
  body?: unknown,
  token?: string
) {
  return new Request(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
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
  memberPassHash: string;
  withFixtures: boolean;
}) {
  const now = new Date();
  const [tRes] = await db.insert(tenants).values({
    slug: opts.slug,
    name: opts.name,
    ownerUserId: opts.ownerUserId,
    status: 'active',
    plan: 'royal',
    maxRooms: 20,
    maxOnline: 300,
    maxStorageMb: 256,
    createdAt: now,
    updatedAt: now,
  });
  const tenantId = Number(tRes.insertId);
  const resolved = await resolveTenantBySlug(opts.slug);
  if (!resolved) throw new Error(`Failed to resolve tenant ${opts.slug}`);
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
    likeCooldownHours: 24,
    updatedAt: now,
  });

  if (opts.withFixtures) {
    await scope.upsertGift({
      name: 'تاج السلطان',
      iconEmoji: '👑',
      pointsValue: 100,
      animationStyle: 'royal-gold',
    });
    await scope.createMember({
      platformUserId: opts.ownerUserId,
      username: 'owner_m5',
      nickname: 'مالك_م5',
      decoratedNick: '👑 مالك_م5',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('owner') ?? null,
      nickColor: '#f59e0b',
      currentRoomId: defRoom?.id ?? null,
    });
    await scope.createMember({
      username: 'mod_m5',
      nickname: 'مراقب_م5',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('moderator') ?? null,
      nickColor: '#10b981',
      currentRoomId: defRoom?.id ?? null,
    });
  } else {
    await scope.createMember({
      username: 'member_b_m5',
      nickname: 'عضو_معزول_ب',
      passwordHash: opts.memberPassHash,
      rankId: rankMap.get('member') ?? null,
      currentRoomId: defRoom?.id ?? null,
    });
  }

  return { tenant: resolved, scope, rankMap, defaultRoomId: defRoom!.id };
}

describe('Milestone M5 — Social Wall, Ratings, Events, Quiz, Wheel, Polls & Isolation', () => {
  const runTag = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const slugA = `m5-soc-a-${runTag}`.replace(/[^a-z0-9-]/g, '-');
  const slugB = `m5-soc-b-${runTag}`.replace(/[^a-z0-9-]/g, '-');
  const memberPass = 'M5Pass#2026';

  let tenantA!: ResolvedTenant;
  let tenantB!: ResolvedTenant;
  let scopeA!: TenantScope;
  let defaultRoomAId = 0;
  let ownerUserId = 0;

  let ownerToken = '';
  let modToken = '';
  let aliceToken = '';
  let aliceMemberId = 0;
  let bobToken = '';
  let bobMemberId = 0;
  let carolToken = '';
  let carolMemberId = 0;
  let guestToken = '';
  let tenantBToken = '';
  let tenantBMemberId = 0;

  beforeAll(async () => {
    const now = new Date();
    const memberPassHash = await hashPassword(memberPass);

    const [ownerRes] = await db.insert(platformUsers).values({
      username: `m5_owner_${runTag}`.slice(0, 60),
      displayName: 'مالك اختبار م5',
      email: `m5_owner_${runTag}@test.local`,
      passwordHash: memberPassHash,
      role: 'owner',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    ownerUserId = Number(ownerRes.insertId);

    const seededA = await seedEphemeralTenant({
      slug: slugA,
      name: 'شات م5 الاجتماعي',
      ownerUserId,
      memberPassHash,
      withFixtures: true,
    });
    tenantA = seededA.tenant;
    scopeA = seededA.scope;
    defaultRoomAId = seededA.defaultRoomId;

    const seededB = await seedEphemeralTenant({
      slug: slugB,
      name: 'شات م5 المعزول',
      ownerUserId,
      memberPassHash,
      withFixtures: false,
    });
    tenantB = seededB.tenant;

    // Login owner & moderator
    const ownerLoginRes = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'owner_m5',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(ownerLoginRes.status).toBe(200);
    ownerToken = (await ownerLoginRes.json()).token;

    const modLoginRes = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/login`, 'POST', {
        username: 'mod_m5',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(modLoginRes.status).toBe(200);
    modToken = (await modLoginRes.json()).token;

    // Register 3 regular members in Tenant A
    const regAlice = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `alice_${runTag}`.slice(0, 40),
        nickname: 'أليس_م5',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(regAlice.status).toBe(201);
    const aliceJson = await regAlice.json();
    aliceToken = aliceJson.token;
    aliceMemberId = aliceJson.memberId;

    const regBob = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `bob_${runTag}`.slice(0, 40),
        nickname: 'بوب_م5',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(regBob.status).toBe(201);
    const bobJson = await regBob.json();
    bobToken = bobJson.token;
    bobMemberId = bobJson.memberId;

    const regCarol = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `carol_${runTag}`.slice(0, 40),
        nickname: 'كارول_م5',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(regCarol.status).toBe(201);
    const carolJson = await regCarol.json();
    carolToken = carolJson.token;
    carolMemberId = carolJson.memberId;

    // Guest in Tenant A
    const guestRes = await postGuest(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/guest`, 'POST', {
        nickname: `زائر_م5_${runTag.slice(0, 5)}`,
        country: 'SA',
      }),
      ctx({ slug: slugA })
    );
    expect(guestRes.status).toBe(201);
    guestToken = (await guestRes.json()).token;

    // Login member in Tenant B
    const bLogin = await postLogin(
      makeJsonReq(`http://localhost/api/t/${slugB}/auth/login`, 'POST', {
        username: 'member_b_m5',
        password: memberPass,
      }),
      ctx({ slug: slugB })
    );
    expect(bLogin.status).toBe(200);
    const bJson = await bLogin.json();
    tenantBToken = bJson.token;
    tenantBMemberId = bJson.memberId;
  }, 60_000);

  afterAll(async () => {
    try {
      const tenantIds = [tenantA?.id, tenantB?.id].filter(
        (id): id is number => typeof id === 'number' && id > 0
      );
      if (tenantIds.length > 0) {
        await db.delete(wallComments).where(inArray(wallComments.tenantId, tenantIds));
        await db.delete(wallPosts).where(inArray(wallPosts.tenantId, tenantIds));
        await db.delete(userRatings).where(inArray(userRatings.tenantId, tenantIds));
        await db.delete(eventEntries).where(inArray(eventEntries.tenantId, tenantIds));
        await db.delete(events).where(inArray(events.tenantId, tenantIds));
        await db.delete(giftTransactions).where(inArray(giftTransactions.tenantId, tenantIds));
        await db.delete(gifts).where(inArray(gifts.tenantId, tenantIds));
        await db.delete(auditLogs).where(inArray(auditLogs.tenantId, tenantIds));
        await db.delete(watchLogs).where(inArray(watchLogs.tenantId, tenantIds));
        await db.delete(memberAlerts).where(inArray(memberAlerts.tenantId, tenantIds));
        await db.delete(messages).where(inArray(messages.tenantId, tenantIds));
        await db.delete(bans).where(inArray(bans.tenantId, tenantIds));
        await db.delete(wordFilters).where(inArray(wordFilters.tenantId, tenantIds));
        await db.delete(roomMics).where(inArray(roomMics.tenantId, tenantIds));
        await db.delete(rooms).where(inArray(rooms.tenantId, tenantIds));
        await db.delete(tenantMedia).where(inArray(tenantMedia.tenantId, tenantIds));
        await db.delete(tenantSessions).where(inArray(tenantSessions.tenantId, tenantIds));
        await db.delete(tenantMembers).where(inArray(tenantMembers.tenantId, tenantIds));
        await db.delete(tenantRanks).where(inArray(tenantRanks.tenantId, tenantIds));
        await db.delete(tenantSettings).where(inArray(tenantSettings.tenantId, tenantIds));
        await db.delete(tenants).where(inArray(tenants.id, tenantIds));
      }
      if (ownerUserId > 0) {
        await db.delete(platformUsers).where(eq(platformUsers.id, ownerUserId));
      }
    } finally {
      await closeDbPool();
    }
  }, 60_000);

  it('1. Social Wall: CRUD, YouTube sanitization, media binding, cross-tenant media 404, likes & comments & podium', async () => {
    // Empty post -> 400
    const emptyRes = await postWallPost(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts`, 'POST', { content: '   ' }, aliceToken),
      ctx({ slug: slugA })
    );
    expect(emptyRes.status).toBe(400);

    // Invalid YouTube URLs -> 400
    for (const badYt of ['javascript:alert(1)', 'data:text/html,hi', 'https://evil.com/watch?v=123456']) {
      const badYtRes = await postWallPost(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/wall/posts`,
          'POST',
          { content: 'تجربة يوتيوب', youtubeUrl: badYt },
          aliceToken
        ),
        ctx({ slug: slugA })
      );
      expect(badYtRes.status).toBe(400);
    }

    // Upload media to Tenant B and verify Tenant A rejects it with 404
    const formB = new FormData();
    formB.append('file', new Blob([Buffer.from(makePngBytes(200))], { type: 'image/png' }), 'b.png');
    formB.append('kind', 'wall');
    const upB = await postMedia(
      new Request(`http://localhost/api/t/${slugB}/media`, {
        method: 'POST',
        headers: { authorization: `Bearer ${tenantBToken}` },
        body: formB,
      }),
      ctx({ slug: slugB })
    );
    expect(upB.status).toBe(201);
    const mediaBId = (await upB.json()).id as string;

    const crossMediaPost = await postWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts`,
        'POST',
        { content: 'محاولة وسائط عابرة', mediaId: mediaBId },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(crossMediaPost.status).toBe(404);

    // Upload valid wall image in Tenant A and publish post with YouTube URL
    const formA = new FormData();
    formA.append('file', new Blob([Buffer.from(makePngBytes(250))], { type: 'image/png' }), 'a.png');
    formA.append('kind', 'wall');
    const upA = await postMedia(
      new Request(`http://localhost/api/t/${slugA}/media`, {
        method: 'POST',
        headers: { authorization: `Bearer ${aliceToken}` },
        body: formA,
      }),
      ctx({ slug: slugA })
    );
    expect(upA.status).toBe(201);
    const mediaAId = (await upA.json()).id as string;

    const createRes = await postWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts`,
        'POST',
        {
          content: 'منشور أليس الرائع مع صورة',
          mediaId: mediaAId,
          youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ',
        },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(createRes.status).toBe(201);
    const createdPost = (await createRes.json()).post;
    expect(createdPost.mediaId).toBe(mediaAId);
    expect(createdPost.mediaUrl).toBe(`/api/t/${slugA}/media/${mediaAId}`);
    expect(createdPost.youtubeUrl).toBe('https://youtu.be/dQw4w9WgXcQ');

    // Badge 'نجم الحائط' awarded
    const aliceRec = await scopeA.getMemberById(aliceMemberId);
    expect(aliceRec?.badgesJson ?? []).toContain('نجم الحائط');

    // Like & atomic toggle
    const like1 = await postWallLike(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/like`, 'POST', undefined, bobToken),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(like1.status).toBe(200);
    const l1Json = await like1.json();
    expect(l1Json.liked).toBe(true);
    expect(l1Json.likesCount).toBe(1);

    const like2 = await postWallLike(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/like`, 'POST', undefined, bobToken),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(like2.status).toBe(200);
    const l2Json = await like2.json();
    expect(l2Json.liked).toBe(false);
    expect(l2Json.likesCount).toBe(0);

    // Re-like by Bob + Carol so Alice leads podium
    await postWallLike(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/like`, 'POST', undefined, bobToken),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    await postWallLike(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/like`, 'POST', undefined, carolToken),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );

    // Comments CRUD
    const emptyCmt = await postWallComment(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/comments`,
        'POST',
        { content: '   ' },
        bobToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(emptyCmt.status).toBe(400);

    const addCmt = await postWallComment(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/comments`,
        'POST',
        { content: 'أحسنت يا أليس' },
        bobToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(addCmt.status).toBe(201);
    const cmtJson = await addCmt.json();
    expect(cmtJson.commentsCount).toBe(1);

    const listCmt = await getWallComments(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/comments`, 'GET', undefined, carolToken),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(listCmt.status).toBe(200);
    expect((await listCmt.json()).comments).toHaveLength(1);

    // Carol cannot delete Bob's comment (403); Bob can (200)
    const carolDelCmt = await deleteWallComment(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/comments/${cmtJson.comment.id}`,
        'DELETE',
        undefined,
        carolToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id), commentId: String(cmtJson.comment.id) })
    );
    expect(carolDelCmt.status).toBe(403);

    const bobDelCmt = await deleteWallComment(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}/comments/${cmtJson.comment.id}`,
        'DELETE',
        undefined,
        bobToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id), commentId: String(cmtJson.comment.id) })
    );
    expect(bobDelCmt.status).toBe(200);

    // Podium ranking (Alice #1 gold, Bob #2 silver after posting)
    await postWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts`,
        'POST',
        { content: 'منشور بوب الثاني' },
        bobToken
      ),
      ctx({ slug: slugA })
    );

    const podiumRes = await getWallPodium(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/podium?period=week`, 'GET', undefined, carolToken),
      ctx({ slug: slugA })
    );
    expect(podiumRes.status).toBe(200);
    const podiumData = await podiumRes.json();
    expect(podiumData.period).toBe('week');
    expect(podiumData.leaders[0].memberId).toBe(aliceMemberId);
    expect(podiumData.leaders[0].tier).toBe('gold');
    expect(podiumData.leaders[0].score).toBe(20); // 1 post * 10 + 2 likes * 5
    expect(podiumData.leaders[1].memberId).toBe(bobMemberId);
    expect(podiumData.leaders[1].tier).toBe('silver');

    // Pin & Delete auth
    const regPin = await patchWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}`,
        'PATCH',
        { isPinned: true },
        bobToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(regPin.status).toBe(403);

    const modPin = await patchWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}`,
        'PATCH',
        { isPinned: true },
        modToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(modPin.status).toBe(200);

    // Non-author regular member delete -> 403; moderator delete -> 200
    const bobDelPost = await deleteWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}`,
        'DELETE',
        undefined,
        bobToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(bobDelPost.status).toBe(403);

    const modDelPost = await deleteWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdPost.id}`,
        'DELETE',
        undefined,
        modToken
      ),
      ctx({ slug: slugA, postId: String(createdPost.id) })
    );
    expect(modDelPost.status).toBe(200);

    // Verify feed returns Bob's post and cursor pagination works
    const feedRes = await getWallPosts(
      makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts?limit=10`, 'GET', undefined, aliceToken),
      ctx({ slug: slugA })
    );
    expect(feedRes.status).toBe(200);
    const feedJson = await feedRes.json();
    expect(feedJson.posts.some((p: { id: number }) => p.id === createdPost.id)).toBe(false);
    expect(feedJson.posts.some((p: { content: string }) => p.content === 'منشور بوب الثاني')).toBe(true);
  }, 150_000);

  it('2. Arabic Word Filter & Mute enforcement on Social Wall & Comments', async () => {
    const now = new Date();
    await db.insert(wordFilters).values([
      {
        tenantId: tenantA.id,
        pattern: 'كلمة_محظورة_حائط',
        normalizedPattern: normalizeArabicText('كلمة_محظورة_حائط'),
        matchType: 'substring',
        action: 'block',
        replacement: '***',
        isActive: true,
        createdAt: now,
      },
      {
        tenantId: tenantA.id,
        pattern: 'لفظ_مبدل',
        normalizedPattern: normalizeArabicText('لفظ_مبدل'),
        matchType: 'substring',
        action: 'replace',
        replacement: '[محذوف]',
        isActive: true,
        createdAt: now,
      },
    ]);

    // Evasion via tashkeel + tatweel on blocked word -> 400
    const blockedRes = await postWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts`,
        'POST',
        { content: 'هذا نص يحتوي كَـلِـمَـة_مَـحْـظُـورَة_حَـائِـط' },
        carolToken
      ),
      ctx({ slug: slugA })
    );
    expect(blockedRes.status).toBe(400);

    // Replace rule sanitizes post
    const replacedRes = await postWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts`,
        'POST',
        { content: 'نص عادي مع لفظ_مبدل هنا' },
        carolToken
      ),
      ctx({ slug: slugA })
    );
    expect(replacedRes.status).toBe(201);
    const repPost = (await replacedRes.json()).post;
    expect(repPost.content).toContain('[محذوف]');
    expect(repPost.content).not.toContain('لفظ_مبدل');

    // Muted member rejected with 403 MEMBER_MUTED on wall post & comment
    await scopeA.updateMember(carolMemberId, {
      isMutedUntil: new Date(Date.now() + 10 * 60_000),
    });
    const mutedPost = await postWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts`,
        'POST',
        { content: 'محاولة نشر أثناء الكتم' },
        carolToken
      ),
      ctx({ slug: slugA })
    );
    expect(mutedPost.status).toBe(403);
    expect((await mutedPost.json()).code).toBe('MEMBER_MUTED');

    const mutedCmt = await postWallComment(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${repPost.id}/comments`,
        'POST',
        { content: 'تعليق أثناء الكتم' },
        carolToken
      ),
      ctx({ slug: slugA, postId: String(repPost.id) })
    );
    expect(mutedCmt.status).toBe(403);

    // Unmute carol
    await scopeA.updateMember(carolMemberId, { isMutedUntil: null });
  }, 150_000);

  it('3. 5-Star Ratings: 201 create, 200 update, validations, guest 403, cross-tenant 404 & member summary sync', async () => {
    // Guest forbidden -> 403
    const guestRate = await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: bobMemberId, stars: 5, review: 'من زائر' },
        guestToken
      ),
      ctx({ slug: slugA })
    );
    expect(guestRate.status).toBe(403);

    // Self-rating -> 400
    const selfRate = await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: aliceMemberId, stars: 5 },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(selfRate.status).toBe(400);

    // Invalid stars -> 400
    for (const bad of [0, -1, 6, 3.5, 'five']) {
      const badStarRes = await postRating(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/ratings`,
          'POST',
          { targetMemberId: bobMemberId, stars: bad },
          aliceToken
        ),
        ctx({ slug: slugA })
      );
      expect(badStarRes.status).toBe(400);
    }

    // Review > 255 chars -> 400
    const longRev = await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: bobMemberId, stars: 5, review: 'أ'.repeat(256) },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(longRev.status).toBe(400);

    // Cross-tenant target -> 404
    const crossTarget = await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: tenantBMemberId, stars: 5 },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(crossTarget.status).toBe(404);

    // First create -> 201
    const r1 = await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: bobMemberId, stars: 5, review: 'عضو مميز جداً' },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(r1.status).toBe(201);
    const r1Json = await r1.json();
    expect(r1Json.isUpdate).toBe(false);
    expect(r1Json.summary).toEqual({ average: 5, count: 1, sum: 5 });

    // Update existing -> 200
    const r2 = await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: bobMemberId, stars: 3, review: 'جيد' },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(r2.status).toBe(200);
    const r2Json = await r2.json();
    expect(r2Json.isUpdate).toBe(true);
    expect(r2Json.summary).toEqual({ average: 3, count: 1, sum: 3 });

    // Upgrade to 5 stars + 2 more 5-star ratings -> count 3, avg 5 -> 'عضو موثوق' badge
    await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: bobMemberId, stars: 5, review: 'ممتاز' },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: bobMemberId, stars: 5, review: 'رائع' },
        carolToken
      ),
      ctx({ slug: slugA })
    );
    await postRating(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings`,
        'POST',
        { targetMemberId: bobMemberId, stars: 5, review: 'خلوق' },
        ownerToken
      ),
      ctx({ slug: slugA })
    );

    const bobRec = await scopeA.getMemberById(bobMemberId);
    expect(bobRec?.ratingSum).toBe(15);
    expect(bobRec?.ratingCount).toBe(3);
    expect(bobRec?.badgesJson ?? []).toContain('عضو موثوق');

    const getRes = await getRatings(
      makeJsonReq(`http://localhost/api/t/${slugA}/ratings?targetMemberId=${bobMemberId}`, 'GET', undefined, aliceToken),
      ctx({ slug: slugA })
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.average).toBe(5);
    expect(getJson.count).toBe(3);
    expect(getJson.myRating?.stars).toBe(5);
    expect(getJson.ratings).toHaveLength(3);
  }, 150_000);

  it('4. Quiz Bot, Concurrent Single-Winner, M4 Text Quiz & أطرد خصمك (kick-rival)', async () => {
    // Non-manager cannot launch quiz -> 403
    const deniedQuiz = await postQuiz(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz`,
        'POST',
        {
          title: 'مسابقة غير مصرح بها',
          question: 'سؤال',
          options: ['أ', 'ب'],
          correctIndex: 0,
        },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(deniedQuiz.status).toBe(403);

    // Owner launches kick_opponent quiz
    const launchRes = await postQuiz(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz`,
        'POST',
        {
          title: 'تحدي أطرد خصمك',
          question: 'ما هي عاصمة السعودية؟',
          options: ['الرياض', 'جدة', 'الدمام'],
          correctIndex: 0,
          pointsReward: 80,
          mode: 'kick_opponent',
          roomId: defaultRoomAId,
        },
        ownerToken
      ),
      ctx({ slug: slugA })
    );
    expect(launchRes.status).toBe(201);
    const quizId = (await launchRes.json()).event.id as number;

    // Regular member GET /events redacts correctIndex while active
    const eventsForPlayer = await getEvents(
      makeJsonReq(`http://localhost/api/t/${slugA}/events?roomId=${defaultRoomAId}`, 'GET', undefined, aliceToken),
      ctx({ slug: slugA })
    );
    expect(eventsForPlayer.status).toBe(200);
    const evList = (await eventsForPlayer.json()).events as Array<{
      id: number;
      payloadJson: Record<string, unknown>;
    }>;
    const activeQ = evList.find((e) => e.id === quizId);
    expect(activeQ?.payloadJson.correctIndex).toBeUndefined();

    // Carol submits wrong answer -> 200 won: false, duplicate -> 409
    const wrongAns = await postQuizAnswer(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/answer`,
        'POST',
        { eventId: quizId, selectedIndex: 1 },
        carolToken
      ),
      ctx({ slug: slugA })
    );
    expect(wrongAns.status).toBe(200);
    expect((await wrongAns.json()).won).toBe(false);

    const dupWrong = await postQuizAnswer(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/answer`,
        'POST',
        { eventId: quizId, selectedIndex: 0 },
        carolToken
      ),
      ctx({ slug: slugA })
    );
    expect(dupWrong.status).toBe(409);

    // Alice & Bob submit correct answer concurrently -> strictly ONE wins (200), other gets 409
    const [resAlice, resBob] = await Promise.all([
      postQuizAnswer(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/events/quiz/answer`,
          'POST',
          { eventId: quizId, selectedIndex: 0 },
          aliceToken
        ),
        ctx({ slug: slugA })
      ),
      postQuizAnswer(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/events/quiz/answer`,
          'POST',
          { eventId: quizId, selectedIndex: 0 },
          bobToken
        ),
        ctx({ slug: slugA })
      ),
    ]);

    const statuses = [resAlice.status, resBob.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winnerToken = resAlice.status === 200 ? aliceToken : bobToken;
    const winnerId = resAlice.status === 200 ? aliceMemberId : bobMemberId;
    const loserId = resAlice.status === 200 ? bobMemberId : aliceMemberId;
    const loserToken = resAlice.status === 200 ? bobToken : aliceToken;

    const winnerRec = await scopeA.getMemberById(winnerId);
    expect(winnerRec?.points).toBeGreaterThanOrEqual(80);
    expect(winnerRec?.badgesJson ?? []).toContain('بطل المسابقات');

    // Non-winner cannot kick rival -> 403
    const loserKick = await postQuizKickRival(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/kick-rival`,
        'POST',
        { eventId: quizId, targetMemberId: winnerId },
        loserToken
      ),
      ctx({ slug: slugA })
    );
    expect(loserKick.status).toBe(403);

    // Winner kicks loser -> 200; second attempt -> 409
    const winKick = await postQuizKickRival(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/kick-rival`,
        'POST',
        { eventId: quizId, targetMemberId: loserId },
        winnerToken
      ),
      ctx({ slug: slugA })
    );
    expect(winKick.status).toBe(200);

    const secondKick = await postQuizKickRival(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/kick-rival`,
        'POST',
        { eventId: quizId, targetMemberId: carolMemberId },
        winnerToken
      ),
      ctx({ slug: slugA })
    );
    expect(secondKick.status).toBe(409);

    // Verify room_kick ban row was created
    const [kickBan] = await db
      .select()
      .from(bans)
      .where(
        and(
          eq(bans.tenantId, tenantA.id),
          eq(bans.targetMemberId, loserId),
          eq(bans.banType, 'room_kick')
        )
      )
      .limit(1);
    expect(kickBan).toBeDefined();

    // M4 text-answer quiz compatibility
    const [m4Res] = await db.insert(events).values({
      tenantId: tenantA.id,
      roomId: defaultRoomAId,
      kind: 'quiz',
      title: 'مسابقة نصية م4',
      payloadJson: { question: 'ما لون السماء؟', answer: 'أزرق', rewardPoints: 40 },
      status: 'active',
      createdAt: new Date(),
    });
    const m4QuizId = Number(m4Res.insertId);

    const m4Ans = await postQuizAnswer(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/answer`,
        'POST',
        { eventId: m4QuizId, answer: 'ازرق' }, // Alef normalization!
        carolToken
      ),
      ctx({ slug: slugA })
    );
    expect(m4Ans.status).toBe(200);
    const m4Json = await m4Ans.json();
    expect(m4Json.won).toBe(true);
    expect(m4Json.pointsAwarded).toBe(40);

    // Ended quiz rejects subsequent answer -> 409
    const lateAns = await postQuizAnswer(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/answer`,
        'POST',
        { eventId: m4QuizId, answer: 'ازرق' },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(lateAns.status).toBe(409);
  }, 150_000);

  it('5. Lucky Wheel atomic cooldown (429), Live Room Polls (409 duplicate) & Gift transactions', async () => {
    const wheelGet = await getWheel(
      makeJsonReq(`http://localhost/api/t/${slugA}/events/wheel`, 'GET', undefined, carolToken),
      ctx({ slug: slugA })
    );
    expect(wheelGet.status).toBe(200);
    expect((await wheelGet.json()).canSpin).toBe(true);

    // Concurrent spin requests -> strictly 1 succeeds (200), 1 fails (429)
    const [spin1, spin2] = await Promise.all([
      postWheel(
        makeJsonReq(`http://localhost/api/t/${slugA}/events/wheel`, 'POST', undefined, carolToken),
        ctx({ slug: slugA })
      ),
      postWheel(
        makeJsonReq(`http://localhost/api/t/${slugA}/events/wheel`, 'POST', undefined, carolToken),
        ctx({ slug: slugA })
      ),
    ]);
    expect([spin1.status, spin2.status].sort()).toEqual([200, 429]);

    // Polls: regular member -> 403, manager -> 201
    const regPoll = await postPoll(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/polls`,
        'POST',
        { title: 'استطلاع غير مصرح', options: ['نعم', 'لا'] },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(regPoll.status).toBe(403);

    const mgrPoll = await postPoll(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/polls`,
        'POST',
        { title: 'أفضل وقت للفعاليات؟', options: ['المساء', 'العصر'], roomId: defaultRoomAId },
        ownerToken
      ),
      ctx({ slug: slugA })
    );
    expect(mgrPoll.status).toBe(201);
    const pollId = (await mgrPoll.json()).event.id as number;

    // Out-of-bounds vote -> 400
    const badVote = await postPollVote(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/polls/${pollId}/vote`,
        'POST',
        { optionIndex: 5 },
        carolToken
      ),
      ctx({ slug: slugA, eventId: String(pollId) })
    );
    expect(badVote.status).toBe(400);

    // Valid vote -> 200 (100%)
    const vote1 = await postPollVote(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/polls/${pollId}/vote`,
        'POST',
        { optionIndex: 0 },
        carolToken
      ),
      ctx({ slug: slugA, eventId: String(pollId) })
    );
    expect(vote1.status).toBe(200);
    const v1Json = await vote1.json();
    expect(v1Json.totalVotes).toBe(1);
    expect(v1Json.percentages).toEqual([100, 0]);

    // Duplicate vote -> 409 without inflating totalVotes
    const dupVote = await postPollVote(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/polls/${pollId}/vote`,
        'POST',
        { optionIndex: 1 },
        carolToken
      ),
      ctx({ slug: slugA, eventId: String(pollId) })
    );
    expect(dupVote.status).toBe(409);

    // Send gift via M3 moderation/action -> reflected in GET /events recentGiftTransactions
    const giftList = await scopeA.listGifts();
    const gift = giftList[0];
    expect(gift).toBeDefined();
    const sendGiftRes = await postModAction(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/moderation/action`,
        'POST',
        {
          action: 'send_gift',
          targetMemberId: carolMemberId,
          giftId: gift.id,
          roomId: defaultRoomAId,
          note: 'هدية م5',
        },
        ownerToken
      ),
      ctx({ slug: slugA })
    );
    expect(sendGiftRes.status).toBe(200);

    const eventsAfterGift = await getEvents(
      makeJsonReq(`http://localhost/api/t/${slugA}/events?roomId=${defaultRoomAId}`, 'GET', undefined, carolToken),
      ctx({ slug: slugA })
    );
    expect(eventsAfterGift.status).toBe(200);
    const eData = await eventsAfterGift.json();
    expect(
      eData.recentGiftTransactions.some(
        (tx: { receiverMemberId: number; giftId: number }) =>
          tx.receiverMemberId === carolMemberId && tx.giftId === gift.id
      )
    ).toBe(true);
  }, 150_000);

  it('6. Cross-Tenant JWT Isolation (403 CROSS_TENANT_TOKEN) across all M5 endpoints', async () => {
    const endpoints: Array<() => Promise<Response>> = [
      () =>
        getWallPosts(
          makeJsonReq(`http://localhost/api/t/${slugB}/wall/posts`, 'GET', undefined, aliceToken),
          ctx({ slug: slugB })
        ),
      () =>
        postWallPost(
          makeJsonReq(`http://localhost/api/t/${slugB}/wall/posts`, 'POST', { content: 'عابر' }, aliceToken),
          ctx({ slug: slugB })
        ),
      () =>
        getWallPodium(
          makeJsonReq(`http://localhost/api/t/${slugB}/wall/podium`, 'GET', undefined, aliceToken),
          ctx({ slug: slugB })
        ),
      () =>
        getRatings(
          makeJsonReq(
            `http://localhost/api/t/${slugB}/ratings?targetMemberId=${tenantBMemberId}`,
            'GET',
            undefined,
            aliceToken
          ),
          ctx({ slug: slugB })
        ),
      () =>
        postRating(
          makeJsonReq(
            `http://localhost/api/t/${slugB}/ratings`,
            'POST',
            { targetMemberId: tenantBMemberId, stars: 5 },
            aliceToken
          ),
          ctx({ slug: slugB })
        ),
      () =>
        getEvents(
          makeJsonReq(`http://localhost/api/t/${slugB}/events`, 'GET', undefined, aliceToken),
          ctx({ slug: slugB })
        ),
      () =>
        postWheel(
          makeJsonReq(`http://localhost/api/t/${slugB}/events/wheel`, 'POST', undefined, aliceToken),
          ctx({ slug: slugB })
        ),
      () =>
        postQuiz(
          makeJsonReq(
            `http://localhost/api/t/${slugB}/events/quiz`,
            'POST',
            { title: 'عابر', question: '؟', options: ['1', '2'], correctIndex: 0 },
            ownerToken
          ),
          ctx({ slug: slugB })
        ),
      () =>
        postPoll(
          makeJsonReq(
            `http://localhost/api/t/${slugB}/events/polls`,
            'POST',
            { title: 'عابر', options: ['1', '2'] },
            ownerToken
          ),
          ctx({ slug: slugB })
        ),
    ];

    for (const call of endpoints) {
      const res = await call();
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe('CROSS_TENANT_TOKEN');
    }
  }, 150_000);

  it('7. Ratings Concurrency (TiDB REPEATABLE READ): 3 parallel same-rater (0 500s) & 3 parallel multi-rater (exact sum/count)', async () => {
    const regTarget1 = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `rate_t1_${runTag}`.slice(0, 40),
        nickname: 'هدف_تقييم_1',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(regTarget1.status).toBe(201);
    const target1Id = (await regTarget1.json()).memberId as number;

    const regTarget2 = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `rate_t2_${runTag}`.slice(0, 40),
        nickname: 'هدف_تقييم_2',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(regTarget2.status).toBe(201);
    const target2Id = (await regTarget2.json()).memberId as number;

    // 3 parallel same-rater requests on previously unrated target -> zero 500s
    const sameRaterResponses = await Promise.all([
      postRating(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/ratings`,
          'POST',
          { targetMemberId: target1Id, stars: 4, review: 'تقييم متزامن 1' },
          aliceToken
        ),
        ctx({ slug: slugA })
      ),
      postRating(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/ratings`,
          'POST',
          { targetMemberId: target1Id, stars: 4, review: 'تقييم متزامن 2' },
          aliceToken
        ),
        ctx({ slug: slugA })
      ),
      postRating(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/ratings`,
          'POST',
          { targetMemberId: target1Id, stars: 4, review: 'تقييم متزامن 3' },
          aliceToken
        ),
        ctx({ slug: slugA })
      ),
    ]);

    const sameStatuses = sameRaterResponses.map((r) => r.status).sort();
    expect(sameStatuses).toEqual([200, 200, 201]);
    const target1Rec = await scopeA.getMemberById(target1Id);
    expect(target1Rec?.ratingSum).toBe(4);
    expect(target1Rec?.ratingCount).toBe(1);

    // 3 parallel distinct-rater requests (5, 4, 3) -> ratingSum === 12, ratingCount === 3
    const multiRaterResponses = await Promise.all([
      postRating(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/ratings`,
          'POST',
          { targetMemberId: target2Id, stars: 5, review: 'ممتاز' },
          aliceToken
        ),
        ctx({ slug: slugA })
      ),
      postRating(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/ratings`,
          'POST',
          { targetMemberId: target2Id, stars: 4, review: 'جيد جداً' },
          bobToken
        ),
        ctx({ slug: slugA })
      ),
      postRating(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/ratings`,
          'POST',
          { targetMemberId: target2Id, stars: 3, review: 'جيد' },
          carolToken
        ),
        ctx({ slug: slugA })
      ),
    ]);

    expect(multiRaterResponses.map((r) => r.status)).toEqual([201, 201, 201]);
    const target2Rec = await scopeA.getMemberById(target2Id);
    expect(target2Rec?.ratingSum).toBe(12);
    expect(target2Rec?.ratingCount).toBe(3);

    const getTarget2 = await getRatings(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/ratings?targetMemberId=${target2Id}`,
        'GET',
        undefined,
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(getTarget2.status).toBe(200);
    const t2Json = await getTarget2.json();
    expect(t2Json.sum).toBe(12);
    expect(t2Json.count).toBe(3);
    expect(t2Json.average).toBe(4);
  }, 150_000);

  it('8. Wall Pinned-Post Cursor Pagination: retrieves all posts without duplicates or omissions', async () => {
    const regPoster = await postRegister(
      makeJsonReq(`http://localhost/api/t/${slugA}/auth/register`, 'POST', {
        username: `poster_${runTag}`.slice(0, 40),
        nickname: 'ناشر_الحائط',
        password: memberPass,
      }),
      ctx({ slug: slugA })
    );
    expect(regPoster.status).toBe(201);
    const posterJson = await regPoster.json();
    const posterToken = posterJson.token as string;
    const posterId = posterJson.memberId as number;

    const createdIds: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const res = await postWallPost(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/wall/posts`,
          'POST',
          { content: `منشور ترقيم ${i}` },
          posterToken
        ),
        ctx({ slug: slugA })
      );
      expect(res.status).toBe(201);
      createdIds.push((await res.json()).post.id as number);
    }

    // Pin the 2 oldest posts (createdIds[0] and createdIds[1])
    for (const pid of [createdIds[0], createdIds[1]]) {
      const pinRes = await patchWallPost(
        makeJsonReq(
          `http://localhost/api/t/${slugA}/wall/posts/${pid}`,
          'PATCH',
          { isPinned: true },
          modToken
        ),
        ctx({ slug: slugA, postId: String(pid) })
      );
      expect(pinRes.status).toBe(200);
    }

    // Paginate with limit=2 across pages via nextCursor
    const collectedIds: number[] = [];
    let cursor: number | null = null;
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({
        limit: '2',
        authorMemberId: String(posterId),
      });
      if (cursor) qs.set('beforeId', String(cursor));
      const res = await getWallPosts(
        makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts?${qs.toString()}`, 'GET', undefined, aliceToken),
        ctx({ slug: slugA })
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        posts: Array<{ id: number; isPinned: boolean }>;
        nextCursor: number | null;
      };
      collectedIds.push(...data.posts.map((p) => p.id));
      cursor = data.nextCursor;
      if (!cursor) break;
    }

    expect(cursor).toBeNull();
    expect(collectedIds).toHaveLength(4);
    expect(new Set(collectedIds).size).toBe(4);
    for (const id of createdIds) {
      expect(collectedIds).toContain(id);
    }
    // Pinned posts appear first in desc order, followed by unpinned in desc order
    expect(collectedIds).toEqual([
      createdIds[1],
      createdIds[0],
      createdIds[3],
      createdIds[2],
    ]);

    // Also test limit=3 with 1 pinned oldest post
    const unpinRes = await patchWallPost(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/wall/posts/${createdIds[1]}`,
        'PATCH',
        { isPinned: false },
        modToken
      ),
      ctx({ slug: slugA, postId: String(createdIds[1]) })
    );
    expect(unpinRes.status).toBe(200);

    const collectedSinglePin: number[] = [];
    let cursor2: number | null = null;
    for (let page = 0; page < 5; page++) {
      const qs = new URLSearchParams({
        limit: '3',
        authorMemberId: String(posterId),
      });
      if (cursor2) qs.set('beforeId', String(cursor2));
      const res = await getWallPosts(
        makeJsonReq(`http://localhost/api/t/${slugA}/wall/posts?${qs.toString()}`, 'GET', undefined, aliceToken),
        ctx({ slug: slugA })
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        posts: Array<{ id: number }>;
        nextCursor: number | null;
      };
      collectedSinglePin.push(...data.posts.map((p) => p.id));
      cursor2 = data.nextCursor;
      if (!cursor2) break;
    }
    expect(collectedSinglePin).toEqual([
      createdIds[0],
      createdIds[3],
      createdIds[2],
      createdIds[1],
    ]);
  }, 150_000);

  it('9. /sync & getLatestActiveEvent Quiz Answer Secrecy + canKickRival mode alignment', async () => {
    // 1) Active MCQ quiz: /sync & getLatestActiveEvent must redact correctIndex for members & guests
    const mcqLaunch = await postQuiz(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz`,
        'POST',
        {
          title: 'اختبار سرية الاختيارات',
          question: 'ما هو أكبر محيط؟',
          options: ['الأطلسي', 'الهادئ', 'الهندي'],
          correctIndex: 1,
          pointsReward: 60,
          roomId: defaultRoomAId,
        },
        ownerToken
      ),
      ctx({ slug: slugA })
    );
    expect(mcqLaunch.status).toBe(201);
    const mcqId = (await mcqLaunch.json()).event.id as number;

    const memberSyncMcq = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}`, 'GET', undefined, aliceToken),
      ctx({ slug: slugA })
    );
    expect(memberSyncMcq.status).toBe(200);
    const memberMcqEvent = (await memberSyncMcq.json()).activeEvent;
    expect(memberMcqEvent?.id).toBe(mcqId);
    expect(memberMcqEvent?.payloadJson?.correctIndex).toBeUndefined();
    expect(memberMcqEvent?.payloadJson?.options).toEqual(['الأطلسي', 'الهادئ', 'الهندي']);

    const guestSyncMcq = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}`, 'GET', undefined, guestToken),
      ctx({ slug: slugA })
    );
    expect(guestSyncMcq.status).toBe(200);
    expect((await guestSyncMcq.json()).activeEvent?.payloadJson?.correctIndex).toBeUndefined();

    // Direct helper check (used by SSR loadChatBootstrap)
    const ssrDefaultRedacted = await getLatestActiveEvent(tenantA.id, defaultRoomAId);
    expect(ssrDefaultRedacted?.payloadJson?.correctIndex).toBeUndefined();

    const ownerSyncMcq = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}`, 'GET', undefined, ownerToken),
      ctx({ slug: slugA })
    );
    expect(ownerSyncMcq.status).toBe(200);
    expect((await ownerSyncMcq.json()).activeEvent?.payloadJson?.correctIndex).toBe(1);

    // End MCQ quiz before testing text quiz
    await db
      .update(events)
      .set({ status: 'ended' })
      .where(and(eq(events.tenantId, tenantA.id), eq(events.id, mcqId)));

    // 2) Active text-answer quiz: /sync must redact answer for members & guests
    const [textQuizRes] = await db.insert(events).values({
      tenantId: tenantA.id,
      roomId: defaultRoomAId,
      kind: 'quiz',
      title: 'اختبار سرية النص',
      payloadJson: {
        question: 'عاصمة مصر؟',
        answer: 'القاهرة',
        mode: 'kick_opponent',
        rewardPoints: 50,
      },
      status: 'active',
      createdAt: new Date(),
    });
    const textQuizId = Number(textQuizRes.insertId);

    const memberSyncText = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}`, 'GET', undefined, aliceToken),
      ctx({ slug: slugA })
    );
    expect(memberSyncText.status).toBe(200);
    const memberTextEv = (await memberSyncText.json()).activeEvent;
    expect(memberTextEv?.id).toBe(textQuizId);
    expect(memberTextEv?.payloadJson?.answer).toBeUndefined();

    const guestSyncText = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}`, 'GET', undefined, guestToken),
      ctx({ slug: slugA })
    );
    expect(guestSyncText.status).toBe(200);
    expect((await guestSyncText.json()).activeEvent?.payloadJson?.answer).toBeUndefined();

    const ownerSyncText = await getSync(
      makeJsonReq(`http://localhost/api/t/${slugA}/sync?roomId=${defaultRoomAId}`, 'GET', undefined, ownerToken),
      ctx({ slug: slugA })
    );
    expect(ownerSyncText.status).toBe(200);
    expect((await ownerSyncText.json()).activeEvent?.payloadJson?.answer).toBe('القاهرة');

    // 3) Alignment of canKickRival when kind='quiz' with payloadJson.mode='kick_opponent'
    const ansRes = await postQuizAnswer(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/answer`,
        'POST',
        { eventId: textQuizId, answer: 'القاهرة' },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(ansRes.status).toBe(200);
    const ansJson = await ansRes.json();
    expect(ansJson.won).toBe(true);
    expect(ansJson.canKickRival).toBe(true);

    const eventsCheck = await getEvents(
      makeJsonReq(`http://localhost/api/t/${slugA}/events?roomId=${defaultRoomAId}`, 'GET', undefined, aliceToken),
      ctx({ slug: slugA })
    );
    expect(eventsCheck.status).toBe(200);
    const evRow = (await eventsCheck.json()).events.find(
      (e: { id: number }) => e.id === textQuizId
    );
    expect(evRow?.canKickRival).toBe(true);

    const kickRes = await postQuizKickRival(
      makeJsonReq(
        `http://localhost/api/t/${slugA}/events/quiz/kick-rival`,
        'POST',
        { eventId: textQuizId, targetMemberId: bobMemberId },
        aliceToken
      ),
      ctx({ slug: slugA })
    );
    expect(kickRes.status).toBe(200);
  }, 150_000);
});
