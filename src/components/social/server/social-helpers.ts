import { NextResponse } from 'next/server';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import {
  bans,
  events,
  platformUsers,
  roomMics,
  tenantMembers,
  tenantNameGifts,
  tenantRanks,
} from '@/db/schema';
import { matchWordFilters } from '@/lib/arabic';
import type { TenantAuthContext } from '@/lib/auth';
import type { TenantScope } from '@/lib/tenant-dal';
import {
  ALL_PERMISSIONS_MASK,
  hasPermission,
  parsePermissionsMask,
  SUPPORT_DEFAULT_MASK,
} from '@/lib/permissions';
import type { PlatformBadgeType, PlatformRoleType } from '@/components/chat/types';
import type { SocialAuthorDTO, WheelSegmentDTO } from '../types';

export const WHEEL_COOLDOWN_HOURS = 24;

export const WHEEL_SEGMENTS: WheelSegmentDTO[] = [
  { index: 0, label: '15 نقطة', points: 15, color: '#6366f1' },
  { index: 1, label: '25 نقطة', points: 25, color: '#0ea5e9' },
  { index: 2, label: '40 نقطة', points: 40, color: '#10b981' },
  { index: 3, label: '50 نقطة', points: 50, color: '#f59e0b' },
  { index: 4, label: '75 نقطة', points: 75, color: '#ec4899' },
  { index: 5, label: '100 نقطة', points: 100, color: '#8b5cf6' },
  { index: 6, label: '150 نقطة', points: 150, color: '#f97316' },
  { index: 7, label: '250 نقطة', points: 250, color: '#eab308' },
];

export const SOCIAL_BADGE_KEYS = {
  WALL_STAR: 'نجم الحائط',
  WALL_CREATOR: 'مبدع الحائط',
  QUIZ_CHAMPION: 'بطل المسابقات',
  TRUSTED_MEMBER: 'عضو موثوق',
  LUCKY_TODAY: 'محظوظ اليوم',
  LOVED_BY_ALL: 'محبوب الجميع',
} as const;

export async function getSocialRouteParams<T>(context: {
  params: Promise<T>;
}): Promise<T> {
  return context.params;
}

export function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const n = Number(raw.trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

export async function parseJsonBodySafe<T = Record<string, unknown>>(
  req: Request
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  try {
    const data = (await req.json()) as T;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: 'صيغة البيانات المرسلة غير صالحة', code: 'INVALID_JSON' },
          { status: 400 }
        ),
      };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'تعذر قراءة صيغة JSON المرسلة', code: 'MALFORMED_JSON' },
        { status: 400 }
      ),
    };
  }
}

export function canManageWall(authCtx: TenantAuthContext): boolean {
  return (
    authCtx.platformRole === 'super_admin' ||
    authCtx.rankWeight >= 50 ||
    hasPermission(authCtx, 'MANAGE_WALL')
  );
}

export function canManageEvents(authCtx: TenantAuthContext): boolean {
  return (
    authCtx.platformRole === 'super_admin' ||
    authCtx.rankWeight >= 50 ||
    hasPermission(authCtx, 'MANAGE_EVENTS')
  );
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

export function sanitizeYoutubeUrl(
  raw: unknown
): { ok: true; url: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, url: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'رابط يوتيوب غير صالح' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, url: null };
  }
  if (trimmed.length > 255) {
    return { ok: false, error: 'رابط يوتيوب طويل جداً' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'رابط يوتيوب غير صالح' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'يجب أن يبدأ رابط يوتيوب بـ https://' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    if (!YOUTUBE_ID_RE.test(id)) {
      return { ok: false, error: 'معرف فيديو يوتيوب غير صالح' };
    }
    return { ok: true, url: `https://youtu.be/${id}` };
  }

  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
    if (parsed.pathname === '/watch') {
      const videoId = parsed.searchParams.get('v') ?? '';
      if (!YOUTUBE_ID_RE.test(videoId)) {
        return { ok: false, error: 'معرف فيديو يوتيوب غير صالح' };
      }
      return { ok: true, url: `https://www.youtube.com/watch?v=${videoId}` };
    }
    if (parsed.pathname.startsWith('/shorts/')) {
      const id = parsed.pathname.slice('/shorts/'.length).split('/')[0] ?? '';
      if (!YOUTUBE_ID_RE.test(id)) {
        return { ok: false, error: 'معرف فيديو يوتيوب غير صالح' };
      }
      return { ok: true, url: `https://www.youtube.com/watch?v=${id}` };
    }
  }

  return {
    ok: false,
    error: 'يُسمح فقط بروابط YouTube الصالحة (youtube.com/watch?v=... أو youtu.be/...)',
  };
}

export async function applySocialWordFilter(
  authCtx: TenantAuthContext,
  text: string,
  member: typeof tenantMembers.$inferSelect
): Promise<
  | { ok: true; sanitizedText: string; warning: string | null }
  | { ok: false; response: NextResponse }
> {
  const { scope, tenant } = authCtx;

  if (
    authCtx.platformRole !== 'super_admin' &&
    member.isMutedUntil &&
    member.isMutedUntil > new Date()
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'أنت مكتوم كتابياً مؤقتاً ولا يمكنك النشر حالياً',
          code: 'MEMBER_MUTED',
          details: { isMutedUntil: member.isMutedUntil.toISOString() },
        },
        { status: 403 }
      ),
    };
  }

  if (!text) {
    return { ok: true, sanitizedText: text, warning: null };
  }

  const filters = await scope.listWordFilters(true);
  const wf = matchWordFilters(text, filters);

  if (!wf.matched) {
    return { ok: true, sanitizedText: text, warning: null };
  }

  if (wf.highestAction === 'ban' && authCtx.platformRole !== 'super_admin') {
    await scope.createBan({
      targetMemberId: member.id,
      targetUsername: member.username,
      targetNickname: member.nickname,
      banIpHash: member.lastIpHash,
      banFingerprint: member.deviceFingerprint,
      banType: 'combined',
      reason: 'حظر تلقائي: مخالفة فلتر الكلمات المحظورة',
    });
    await scope.revokeAllMemberSessions(member.id);
    await db
      .update(roomMics)
      .set({
        holderMemberId: null,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: new Date(),
      })
      .where(and(eq(roomMics.tenantId, tenant.id), eq(roomMics.holderMemberId, member.id)));
    await scope.updateMember(member.id, { currentRoomId: null });
    await scope.writeAuditLog({
      actorMemberId: member.id,
      actorLabel: 'نظام الفلترة التلقائي',
      action: 'word_filter_ban',
      targetType: 'member',
      targetId: String(member.id),
      targetLabel: member.nickname,
      reason: 'مخالفة فلتر الكلمات في المحتوى الاجتماعي',
      metadataJson: { matches: wf.matches },
    });
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'تم حظرك تلقائياً بسبب إرسال كلمات محظورة',
          code: 'WORD_FILTER_BAN',
        },
        { status: 403 }
      ),
    };
  }

  if (wf.highestAction === 'mute' && authCtx.platformRole !== 'super_admin') {
    const mins = wf.muteDurationMinutes ?? 15;
    const mutedUntil = new Date(Date.now() + mins * 60_000);
    await scope.updateMember(member.id, { isMutedUntil: mutedUntil });
    await scope.createAlert({
      toMemberId: member.id,
      isOfficialWarning: true,
      message: `تم كتمك تلقائياً لمدة ${mins} دقيقة بسبب مخالفة فلتر الكلمات`,
    });
    await scope.writeAuditLog({
      actorMemberId: member.id,
      actorLabel: 'نظام الفلترة التلقائي',
      action: 'word_filter_mute',
      targetType: 'member',
      targetId: String(member.id),
      targetLabel: member.nickname,
      reason: `كتم تلقائي ${mins} دقيقة`,
      metadataJson: { matches: wf.matches },
    });
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `تم كتمك تلقائياً لمدة ${mins} دقيقة لمخالفة فلتر الكلمات`,
          code: 'WORD_FILTER_MUTED',
        },
        { status: 403 }
      ),
    };
  }

  if (wf.highestAction === 'block' && authCtx.platformRole !== 'super_admin') {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'المحتوى يحتوي على كلمات محظورة ولا يمكن نشره',
          code: 'WORD_FILTER_BLOCKED',
        },
        { status: 400 }
      ),
    };
  }

  let warning: string | null = null;
  if (wf.highestAction === 'warn') {
    warning = 'تنبيه: يحتوي النص على ألفاظ خاضعة للمراقبة';
    await scope.createAlert({
      toMemberId: member.id,
      isOfficialWarning: true,
      message: warning,
    });
  }

  return { ok: true, sanitizedText: wf.sanitizedText, warning };
}

export async function awardMemberBadge(
  tenantId: number,
  memberId: number,
  badgeKey: string
): Promise<string[]> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ badgesJson: tenantMembers.badgesJson })
      .from(tenantMembers)
      .where(
        and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.id, memberId))
      )
      .limit(1);

    if (!row) return [];
    const existing = Array.isArray(row.badgesJson)
      ? row.badgesJson.filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
      : [];

    if (existing.includes(badgeKey)) {
      return existing;
    }
    if (existing.length >= 12) {
      return existing;
    }

    const next = [...existing, badgeKey];
    await tx
      .update(tenantMembers)
      .set({ badgesJson: next })
      .where(
        and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.id, memberId))
      );
    return next;
  });
}

export function redactEventPayloadForViewer(
  event: { kind: string; status: string; payloadJson: Record<string, unknown> },
  canManage: boolean
): Record<string, unknown> {
  if (
    (event.kind === 'quiz' || event.kind === 'kick_rival') &&
    event.status === 'active' &&
    !canManage
  ) {
    const copy: Record<string, unknown> = { ...(event.payloadJson ?? {}) };
    delete copy.correctIndex;
    delete copy.answer;
    return copy;
  }
  return event.payloadJson ?? {};
}

export async function resolveSocialAuthorsMap(
  tenantId: number,
  memberIds: number[]
): Promise<Map<number, SocialAuthorDTO>> {
  const uniqueIds = Array.from(
    new Set(memberIds.filter((id) => Number.isSafeInteger(id) && id > 0))
  );
  const result = new Map<number, SocialAuthorDTO>();
  if (uniqueIds.length === 0) return result;

  const [membersRows, ranksRows, nameGiftRows] = await Promise.all([
    db
      .select()
      .from(tenantMembers)
      .where(
        and(
          eq(tenantMembers.tenantId, tenantId),
          inArray(tenantMembers.id, uniqueIds)
        )
      ),
    db
      .select()
      .from(tenantRanks)
      .where(eq(tenantRanks.tenantId, tenantId)),
    db
      .select()
      .from(tenantNameGifts)
      .where(and(eq(tenantNameGifts.tenantId, tenantId), eq(tenantNameGifts.isActive, true))),
  ]);

  const ranksMap = new Map(ranksRows.map((r) => [r.id, r]));
  const nameGiftsMap = new Map(nameGiftRows.map((g) => [g.id, g]));
  const platformIds = Array.from(
    new Set(
      membersRows
        .map((m) => m.platformUserId)
        .filter((id): id is number => id !== null && id > 0)
    )
  );

  const platformRolesMap = new Map<number, PlatformRoleType>();
  if (platformIds.length > 0) {
    const pRows = await db
      .select({
        id: platformUsers.id,
        role: platformUsers.role,
        isActive: platformUsers.isActive,
      })
      .from(platformUsers)
      .where(inArray(platformUsers.id, platformIds));
    for (const pr of pRows) {
      if (pr.isActive) {
        platformRolesMap.set(pr.id, pr.role);
      }
    }
  }

  const now = new Date();
  for (const m of membersRows) {
    const rawPRole = m.platformUserId ? platformRolesMap.get(m.platformUserId) ?? null : null;
    const pRole =
      rawPRole === 'super_admin' || rawPRole === 'support' ? rawPRole : null;
    const platformBadge: PlatformBadgeType =
      pRole === 'super_admin' ? 'super_admin' : pRole === 'support' ? 'support' : null;

    let rankNameAr = m.isGuest ? 'زائر' : 'عضو مسجل';
    let rankColor = m.isGuest ? '#94a3b8' : '#38bdf8';

    if (pRole === 'super_admin') {
      rankNameAr = 'إدارة المنصة';
      rankColor = '#f59e0b';
    } else if (pRole === 'support') {
      rankNameAr = 'دعم فني المنصة';
      rankColor = '#06b6d4';
    } else if (m.rankId) {
      const r = ranksMap.get(m.rankId);
      const valid = m.rankExpiresAt === null || m.rankExpiresAt > now;
      if (r && valid) {
        rankNameAr = r.nameAr;
        rankColor = r.color;
      }
    }

    const activeNg = m.activeNameGiftId ? nameGiftsMap.get(m.activeNameGiftId) ?? null : null;
    result.set(m.id, {
      memberId: m.id,
      nickname: m.nickname,
      decoratedNick: m.decoratedNick ?? m.nickname,
      memberNumber: m.memberNumber ?? null,
      country: m.country,
      avatarMediaId: m.avatarMediaId,
      nickColor: m.nickColor,
      nickGradient: m.nickGradient ?? null,
      activeNameGiftMediaId: activeNg?.mediaId ?? null,
      activeNameGiftImageUrl: activeNg?.imageUrl ?? null,
      activeNameGiftName: activeNg?.name ?? null,
      rankNameAr,
      rankColor,
      platformBadge,
      isFeaturedVip: m.isFeaturedVip,
      badgesJson: m.badgesJson ?? null,
    });
  }

  return result;
}

export async function resolveActorWeightAndRole(
  tenantId: number,
  member: typeof tenantMembers.$inferSelect
): Promise<{
  rankWeight: number;
  permissionsMask: bigint;
  platformRole: PlatformRoleType | null;
}> {
  let platformRole: PlatformRoleType | null = null;
  if (member.platformUserId) {
    const [pu] = await db
      .select({ role: platformUsers.role, isActive: platformUsers.isActive })
      .from(platformUsers)
      .where(eq(platformUsers.id, member.platformUserId))
      .limit(1);
    if (pu?.isActive) {
      platformRole = pu.role;
    }
  }

  if (platformRole === 'super_admin') {
    return { rankWeight: 999, permissionsMask: ALL_PERMISSIONS_MASK, platformRole };
  }
  if (platformRole === 'support') {
    return { rankWeight: 900, permissionsMask: SUPPORT_DEFAULT_MASK, platformRole };
  }

  if (member.rankId) {
    const [rank] = await db
      .select()
      .from(tenantRanks)
      .where(and(eq(tenantRanks.tenantId, tenantId), eq(tenantRanks.id, member.rankId)))
      .limit(1);
    const valid = member.rankExpiresAt === null || member.rankExpiresAt > new Date();
    if (rank && valid) {
      return {
        rankWeight: rank.weight,
        permissionsMask: parsePermissionsMask(rank.permissionsMask),
        platformRole,
      };
    }
  }

  return {
    rankWeight: member.isGuest ? 0 : 10,
    permissionsMask: 0n,
    platformRole,
  };
}

export function buildWheelState(lastDailyRewardAt: Date | null) {
  const now = new Date();
  const cooldownMs = WHEEL_COOLDOWN_HOURS * 60 * 60 * 1000;
  if (!lastDailyRewardAt) {
    return {
      cooldownHours: WHEEL_COOLDOWN_HOURS,
      canSpin: true,
      lastSpinAt: null,
      nextSpinAt: null,
      remainingSeconds: 0,
      segments: WHEEL_SEGMENTS,
    };
  }
  const nextSpinMs = lastDailyRewardAt.getTime() + cooldownMs;
  const remainingMs = Math.max(0, nextSpinMs - now.getTime());
  return {
    cooldownHours: WHEEL_COOLDOWN_HOURS,
    canSpin: remainingMs === 0,
    lastSpinAt: lastDailyRewardAt.toISOString(),
    nextSpinAt: remainingMs > 0 ? new Date(nextSpinMs).toISOString() : null,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    segments: WHEEL_SEGMENTS,
  };
}

export function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: string; errno?: number; cause?: unknown };
  if (rec.code === 'ER_DUP_ENTRY' || rec.errno === 1062) return true;
  if (rec.cause && typeof rec.cause === 'object') {
    const c = rec.cause as { code?: string; errno?: number };
    if (c.code === 'ER_DUP_ENTRY' || c.errno === 1062) return true;
  }
  return false;
}

export async function resolveSocialDefaultRoomId(
  scope: TenantScope
): Promise<number | null> {
  const settings = await scope.getSettings();
  if (settings?.defaultRoomId) {
    const existing = await scope.getRoomById(settings.defaultRoomId);
    if (existing) return existing.id;
  }
  const allRooms = await scope.listRooms();
  const def = allRooms.find((r) => r.isDefault) ?? allRooms[0];
  return def ? def.id : null;
}

export async function executeRivalKick(
  authCtx: TenantAuthContext,
  eventId: number,
  targetMemberId: number
): Promise<
  | { ok: true; kickedMemberId: number; kickedNickname: string }
  | { ok: false; response: NextResponse }
> {
  const { scope, tenant } = authCtx;

  if (targetMemberId === authCtx.memberId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'لا يمكنك طرد نفسك', code: 'SELF_KICK_NOT_ALLOWED' },
        { status: 400 }
      ),
    };
  }

  const target = await scope.getMemberById(targetMemberId);
  if (!target || !target.isActive) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'الخصم المستهدف غير موجود', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      ),
    };
  }

  const targetActor = await resolveActorWeightAndRole(tenant.id, target);
  if (targetActor.platformRole === 'super_admin') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'لا يمكن طرد المدير الأعلى للمنصة', code: 'CANNOT_KICK_SUPER_ADMIN' },
        { status: 403 }
      ),
    };
  }

  if (
    authCtx.platformRole !== 'super_admin' &&
    targetActor.rankWeight > authCtx.rankWeight
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'لا يمكنك طرد عضو أعلى منك رتبة', code: 'INSUFFICIENT_RANK' },
        { status: 403 }
      ),
    };
  }

  const txRes = await db.transaction(async (tx) => {
    const [ev] = await tx
      .select()
      .from(events)
      .where(and(eq(events.tenantId, tenant.id), eq(events.id, eventId)))
      .for('update')
      .limit(1);

    if (!ev) {
      return { status: 404 as const, code: 'EVENT_NOT_FOUND', error: 'المسابقة غير موجودة' };
    }
    if (ev.kind !== 'kick_rival' && ev.payloadJson?.mode !== 'kick_opponent') {
      return { status: 400 as const, code: 'NOT_KICK_RIVAL_EVENT', error: 'هذه المسابقة لا تدعم ميزة أطرد خصمك' };
    }
    if (ev.winnerMemberId !== authCtx.memberId) {
      return { status: 403 as const, code: 'NOT_EVENT_WINNER', error: 'ميزة أطرد خصمك متاحة للفائز بالمسابقة فقط' };
    }
    if (ev.payloadJson?.rivalKickUsed === true) {
      return { status: 409 as const, code: 'RIVAL_KICK_ALREADY_USED', error: 'تم استخدام جائزة أطرد خصمك بالفعل في هذه الجولة' };
    }

    const nextPayload = {
      ...(ev.payloadJson ?? {}),
      rivalKickUsed: true,
      kickedMemberId: target.id,
    };

    await tx
      .update(events)
      .set({ payloadJson: nextPayload })
      .where(and(eq(events.tenantId, tenant.id), eq(events.id, ev.id)));

    return { status: 200 as const, eventRoomId: ev.roomId };
  });

  if (txRes.status !== 200) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: txRes.error, code: txRes.code },
        { status: txRes.status }
      ),
    };
  }

  const defaultRoomId = await resolveSocialDefaultRoomId(scope);
  const kickRoomId = target.currentRoomId ?? txRes.eventRoomId ?? defaultRoomId;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 2 * 60_000);

  if (kickRoomId) {
    await db.insert(bans).values({
      tenantId: tenant.id,
      targetMemberId: target.id,
      targetUsernameNormalized: target.usernameNormalized,
      targetNicknameNormalized: target.nicknameNormalized,
      banType: 'room_kick',
      roomId: kickRoomId,
      reason: `طرد تفاعلي عبر مسابقة أطرد خصمك بواسطة ${authCtx.decoratedNick}`,
      issuedByMemberId: authCtx.memberId,
      issuedByPlatformUserId: authCtx.platformUserId,
      expiresAt,
      isActive: true,
      createdAt: now,
    });

    await db
      .update(roomMics)
      .set({
        holderMemberId: null,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: now,
      })
      .where(
        and(
          eq(roomMics.tenantId, tenant.id),
          eq(roomMics.roomId, kickRoomId),
          eq(roomMics.holderMemberId, target.id)
        )
      );

    const nextRoomId =
      defaultRoomId && defaultRoomId !== kickRoomId ? defaultRoomId : null;
    if (target.currentRoomId === kickRoomId) {
      await scope.updateMember(target.id, { currentRoomId: nextRoomId });
    }
  }

  await scope.createAlert({
    fromMemberId: authCtx.memberId,
    toMemberId: target.id,
    isOfficialWarning: false,
    message: `⚡ استخدم الفائز ${authCtx.decoratedNick} ميزة (أطرد خصمك) ضدك لمدة دقيقتين!`,
  });

  const announceRoomId = txRes.eventRoomId ?? kickRoomId ?? defaultRoomId;
  if (announceRoomId) {
    await scope.insertMessage({
      roomId: announceRoomId,
      senderMemberId: authCtx.memberId,
      senderNickSnapshot: 'بوت الفعاليات 🏆',
      kind: 'quiz',
      content: `⚡ استخدم الفائز ${authCtx.decoratedNick} جائزة (أطرد خصمك) وطرد ${target.decoratedNick ?? target.nickname} من الغرفة!`,
    });
  }

  await scope.writeAuditLog({
    actorPlatformUserId: authCtx.platformUserId,
    actorMemberId: authCtx.memberId,
    actorLabel: authCtx.decoratedNick,
    action: 'event.quiz.kick_rival',
    targetType: 'member',
    targetId: String(target.id),
    targetLabel: target.nickname,
    metadataJson: { eventId, kickRoomId },
  });

  return {
    ok: true,
    kickedMemberId: target.id,
    kickedNickname: target.decoratedNick ?? target.nickname,
  };
}
