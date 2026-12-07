import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { bans, tenantMembers, userRatings } from '@/db/schema';
import { hashPassword } from '@/lib/auth';
import { buildFutureDateFromDuration, parseBoundedDuration } from '@/lib/duration';
import { canActOnTarget, hasPermission, parsePermissionsMask } from '@/lib/permissions';
import {
  requireTenantAdminAuth,
  resolveTargetPlatformRole,
} from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  parsePositiveId,
  sanitizeMemberRow,
  serializeRankRow,
  stripHtmlTags,
  validateHexColor,
} from '@/components/admin/admin-utils';
import type { AdminRankItem } from '@/components/admin/types';

async function buildRankMap(scope: Awaited<ReturnType<typeof requireTenantAdminAuth>>['scope']) {
  const ranks = await scope.listRanks();
  const map = new Map<number, AdminRankItem>();
  for (const r of ranks) {
    map.set(r.id, serializeRankRow(r));
  }
  return map;
}

function getEffectiveTargetWeight(
  member: typeof tenantMembers.$inferSelect,
  rankMap: Map<number, AdminRankItem>,
  targetPlatformRole: 'super_admin' | 'support' | 'owner' | null
): number {
  if (targetPlatformRole === 'super_admin') return 999;
  if (targetPlatformRole === 'support') return 900;
  if (member.rankId) {
    const rankExpired =
      member.rankExpiresAt !== null && member.rankExpiresAt <= new Date();
    if (!rankExpired) {
      const rank = rankMap.get(member.rankId);
      if (rank) return rank.weight;
    }
  }
  return member.isGuest ? 0 : 10;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(memberId, 'معرف العضو');

    const member = await ctx.scope.getMemberById(id);
    if (!member) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'العضو غير موجود في هذا الشات');
    }

    const [rankMap, aliases, watchLogs, ratingRows, memberBans] = await Promise.all([
      buildRankMap(ctx.scope),
      ctx.scope.revealAliases({
        memberId: member.id,
        ipHash: member.lastIpHash,
        deviceFingerprint: member.deviceFingerprint,
      }),
      ctx.scope.listWatchLogs(member.id, 50),
      db
        .select()
        .from(userRatings)
        .where(
          and(
            eq(userRatings.tenantId, ctx.tenant.id),
            eq(userRatings.targetMemberId, member.id)
          )
        )
        .orderBy(desc(userRatings.id))
        .limit(25),
      db
        .select()
        .from(bans)
        .where(
          and(
            eq(bans.tenantId, ctx.tenant.id),
            eq(bans.targetMemberId, member.id)
          )
        )
        .orderBy(desc(bans.id))
        .limit(20),
    ]);

    return Response.json({
      member: sanitizeMemberRow(member, rankMap),
      aliases,
      watchLogs: watchLogs.map((w) => ({
        ...w,
        createdAt: w.createdAt.toISOString(),
      })),
      ratings: ratingRows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      bans: memberBans.map((b) => ({
        ...b,
        banIpHash: undefined,
        ipPrefix: b.banIpHash ? `${b.banIpHash.slice(0, 10)}…` : null,
        expiresAt: b.expiresAt ? b.expiresAt.toISOString() : null,
        liftedAt: b.liftedAt ? b.liftedAt.toISOString() : null,
        createdAt: b.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(memberId, 'معرف العضو');

    const target = await ctx.scope.getMemberById(id);
    if (!target) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'العضو غير موجود');
    }

    const rankMap = await buildRankMap(ctx.scope);
    const targetPlatformRole = await resolveTargetPlatformRole(target.platformUserId);
    const targetWeight = getEffectiveTargetWeight(target, rankMap, targetPlatformRole);
    const targetIsTenantOwner = target.platformUserId === ctx.tenant.ownerUserId;
    const isSelf = ctx.actorMemberId !== null && ctx.actorMemberId === target.id;
    const isFullOwnerOrSuper = ctx.platformRole === 'super_admin' || ctx.rankWeight >= 100;

    if (targetPlatformRole === 'super_admin' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(
        403,
        'PROTECTED_SUPER_ADMIN',
        'لا يمكن تعديل حساب المدير الأعلى للمنصة'
      );
    }
    if (targetPlatformRole === 'support' && ctx.platformRole !== 'super_admin' && !isSelf) {
      throw new AdminValidationError(
        403,
        'PROTECTED_SUPPORT',
        'لا يمكن تعديل حساب دعم فني المنصة'
      );
    }

    const actorPermObj = {
      memberId: ctx.actorMemberId ?? undefined,
      rankWeight: ctx.rankWeight,
      permissionsMask: ctx.permissionsMask,
      platformRole: ctx.platformRole,
    };
    const targetRankExpired =
      target.rankExpiresAt !== null && target.rankExpiresAt <= new Date();
    const targetPermObj = {
      memberId: target.id,
      rankWeight: targetWeight,
      permissionsMask:
        target.rankId && !targetRankExpired
          ? parsePermissionsMask(rankMap.get(target.rankId)?.permissionsMask ?? '0')
          : 0n,
      platformRole: targetPlatformRole,
    };

    if (!isFullOwnerOrSuper) {
      if (targetIsTenantOwner) {
        throw new AdminValidationError(
          403,
          'PROTECTED_OWNER',
          'لا يمكن تعديل حساب صاحب الشات'
        );
      }
      if (!isSelf && !canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(
          403,
          'RANK_HIERARCHY_DENIED',
          'لا يمكنك تعديل عضو يساويك أو يفوقك بالرتبة'
        );
      }
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};
    const changedFields: string[] = [];

    const hasAppearanceOrNickMutation =
      body.nickname !== undefined ||
      body.decoratedNick !== undefined ||
      body.nickColor !== undefined ||
      body.msgColor !== undefined ||
      body.msgBg !== undefined ||
      body.vipStyleJson !== undefined ||
      body.isFeaturedVip !== undefined;

    if (hasAppearanceOrNickMutation && !isFullOwnerOrSuper && !hasPermission(actorPermObj, 'CHANGE_NICK')) {
      throw new AdminValidationError(
        403,
        'FORBIDDEN_ROLE',
        'لا تملك صلاحية تعديل النكات والمظهر'
      );
    }

    if (typeof body.nickname === 'string') {
      const nextNick = stripHtmlTags(body.nickname);
      if (nextNick.length < 2 || nextNick.length > 60) {
        throw new AdminValidationError(400, 'INVALID_NICKNAME', 'الاسم المستعار يجب أن يكون بين 2 و 60 حرفاً');
      }
      if (nextNick !== target.nickname) {
        const prevList = Array.isArray(target.previousNicksJson) ? [...target.previousNicksJson] : [];
        if (!prevList.includes(target.nickname)) {
          prevList.unshift(target.nickname);
        }
        patch.nickname = nextNick;
        patch.previousNicksJson = prevList.slice(0, 20);
        if (body.decoratedNick === undefined) {
          patch.decoratedNick = nextNick;
        }
        changedFields.push('nickname');
      }
    }

    if (body.decoratedNick !== undefined) {
      const dec =
        body.decoratedNick === null
          ? null
          : stripHtmlTags(String(body.decoratedNick)).slice(0, 200);
      patch.decoratedNick = dec;
      changedFields.push('decoratedNick');
    }

    if (body.nickColor !== undefined) {
      patch.nickColor = validateHexColor(body.nickColor, 'لون الاسم') ?? target.nickColor;
      changedFields.push('nickColor');
    }
    if (body.msgColor !== undefined) {
      patch.msgColor = validateHexColor(body.msgColor, 'لون الرسالة') ?? target.msgColor;
      changedFields.push('msgColor');
    }
    if (body.msgBg !== undefined) {
      patch.msgBg =
        body.msgBg === null || body.msgBg === ''
          ? null
          : (validateHexColor(body.msgBg, 'خلفية الرسالة') ?? null);
      changedFields.push('msgBg');
    }
    if (typeof body.statusBio === 'string' || body.statusBio === null) {
      if (!isFullOwnerOrSuper && !isSelf && !hasPermission(actorPermObj, 'CHANGE_NICK')) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية تعديل السيرة الذاتية للأعضاء'
        );
      }
      patch.statusBio =
        body.statusBio === null ? null : stripHtmlTags(body.statusBio).slice(0, 255);
      changedFields.push('statusBio');
    }
    if (typeof body.country === 'string' && body.country.trim().length > 0) {
      if (!isFullOwnerOrSuper && !isSelf && !hasPermission(actorPermObj, 'CHANGE_NICK')) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية تعديل دولة العضو'
        );
      }
      patch.country = body.country.trim().toUpperCase().slice(0, 64);
      changedFields.push('country');
    }
    if (typeof body.isFeaturedVip === 'boolean') {
      patch.isFeaturedVip = body.isFeaturedVip;
      changedFields.push('isFeaturedVip');
    }
    if (body.memberNumber !== undefined) {
      if (!isFullOwnerOrSuper && !hasPermission(actorPermObj, 'CHANGE_NICK')) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية تعديل أرقام العضوية المميزة'
        );
      }
      if (body.memberNumber === null || body.memberNumber === '') {
        patch.memberNumber = await ctx.scope.allocateMemberNumber(target.isGuest);
        changedFields.push('memberNumber');
      } else {
        const num = Number(body.memberNumber);
        if (!Number.isSafeInteger(num) || num < 1 || num > 999_999) {
          throw new AdminValidationError(
            400,
            'INVALID_MEMBER_NUMBER',
            'رقم العضوية يجب أن يكون رقماً صحيحاً بين 1 و 999999'
          );
        }
        const taken = await ctx.scope.isMemberNumberTaken(num, target.id);
        if (taken) {
          throw new AdminValidationError(
            409,
            'MEMBER_NUMBER_TAKEN',
            `رقم العضوية #${num} محجوز مسبقاً لعضو مسجل آخر`
          );
        }
        patch.memberNumber = num;
        changedFields.push('memberNumber');
      }
    }
    if (body.vipStyleJson !== undefined) {
      patch.vipStyleJson =
        body.vipStyleJson && typeof body.vipStyleJson === 'object'
          ? (body.vipStyleJson as Record<string, unknown>)
          : null;
      changedFields.push('vipStyleJson');
    }
    if (Array.isArray(body.badgesJson)) {
      if (
        !isFullOwnerOrSuper &&
        !hasPermission(actorPermObj, 'CHANGE_NICK') &&
        !hasPermission(actorPermObj, 'ADJUST_POINTS')
      ) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية تعديل شارات الأعضاء'
        );
      }
      if (!isFullOwnerOrSuper && isSelf) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك تعديل شارات حسابك الشخصي');
      }
      patch.badgesJson = body.badgesJson
        .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
        .map((b) => stripHtmlTags(b).slice(0, 40))
        .slice(0, 12);
      changedFields.push('badgesJson');
    }
    if (typeof body.pmDisabled === 'boolean') {
      if (
        !isFullOwnerOrSuper &&
        !isSelf &&
        !hasPermission(actorPermObj, 'FORCE_PM') &&
        !hasPermission(actorPermObj, 'MUTE_USER')
      ) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية تعديل إعدادات الرسائل الخاصة للعضو'
        );
      }
      patch.pmDisabled = body.pmDisabled;
      changedFields.push('pmDisabled');
    }
    if (typeof body.alertsDisabled === 'boolean') {
      if (
        !isFullOwnerOrSuper &&
        !isSelf &&
        !hasPermission(actorPermObj, 'FORCE_PM') &&
        !hasPermission(actorPermObj, 'MUTE_USER')
      ) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية تعديل إعدادات التنبيهات للعضو'
        );
      }
      patch.alertsDisabled = body.alertsDisabled;
      changedFields.push('alertsDisabled');
    }
    if (typeof body.isWatched === 'boolean') {
      if (!isFullOwnerOrSuper) {
        if (!hasPermission(actorPermObj, 'WATCH_USER')) {
          throw new AdminValidationError(403, 'FORBIDDEN_ROLE', 'لا تملك صلاحية مراقبة الأعضاء');
        }
        if (isSelf) {
          throw new AdminValidationError(403, 'PROTECTED_TARGET', 'لا يمكنك تعديل حالة المراقبة لحسابك');
        }
      }
      patch.isWatched = body.isWatched;
      changedFields.push('isWatched');
    }

    // Points / likes adjustments
    if (body.likesCount !== undefined || body.points !== undefined) {
      if (!isFullOwnerOrSuper && !hasPermission(actorPermObj, 'ADJUST_POINTS')) {
        throw new AdminValidationError(403, 'FORBIDDEN_ROLE', 'لا تملك صلاحية تعديل النقاط واللايكات');
      }
      if (!isFullOwnerOrSuper && isSelf) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك تعديل نقاطك أو لايكاتك بنفسك');
      }
      if (body.likesCount !== undefined) {
        const likes = Number(body.likesCount);
        if (!Number.isSafeInteger(likes) || likes < 0 || likes > 10_000_000) {
          throw new AdminValidationError(400, 'INVALID_LIKES', 'عدد اللايكات غير صالح');
        }
        patch.likesCount = likes;
        changedFields.push('likesCount');
      }
      if (body.points !== undefined) {
        const pts = Number(body.points);
        if (!Number.isSafeInteger(pts) || pts < 0 || pts > 10_000_000) {
          throw new AdminValidationError(400, 'INVALID_POINTS', 'عدد النقاط غير صالح');
        }
        patch.points = pts;
        changedFields.push('points');
      }
    }

    // Password reset
    let sessionsRevoked = false;
    const rawNewPassword =
      typeof body.newPassword === 'string'
        ? body.newPassword
        : typeof body.password === 'string'
          ? body.password
          : null;
    if (rawNewPassword !== null && rawNewPassword.length > 0) {
      if (
        !isSelf &&
        !isFullOwnerOrSuper &&
        !hasPermission(actorPermObj, 'BAN_USER') &&
        !hasPermission(actorPermObj, 'KICK_GLOBAL')
      ) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية إعادة تعيين كلمات مرور الأعضاء'
        );
      }
      if (target.isGuest) {
        throw new AdminValidationError(400, 'GUEST_NO_PASSWORD', 'لا يمكن تعيين كلمة مرور لحساب زائر');
      }
      if (rawNewPassword.length < 6 || rawNewPassword.length > 128) {
        throw new AdminValidationError(400, 'WEAK_PASSWORD', 'كلمة المرور يجب أن تكون 6 أحرف على الأقل');
      }
      if (!isSelf && !isFullOwnerOrSuper && !canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك تغيير كلمة مرور عضو برتبة أعلى أو مساوية');
      }
      patch.passwordHash = await hashPassword(rawNewPassword);
      await ctx.scope.revokeAllMemberSessions(target.id);
      sessionsRevoked = true;
      changedFields.push('passwordReset');
    }

    // Rank change
    if (body.rankId !== undefined) {
      if (!isFullOwnerOrSuper && !hasPermission(actorPermObj, 'CHANGE_RANK')) {
        throw new AdminValidationError(403, 'FORBIDDEN_ROLE', 'لا تملك صلاحية تغيير الرتب');
      }
      if (targetIsTenantOwner && ctx.platformRole !== 'super_admin') {
        throw new AdminValidationError(403, 'PROTECTED_OWNER', 'لا يمكن تغيير رتبة صاحب الشات');
      }
      if (!isFullOwnerOrSuper && !canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك تغيير رتبة عضو يساويك أو يفوقك بالرتبة');
      }

      const nextRankId = body.rankId === null ? null : Number(body.rankId);
      if (nextRankId !== null) {
        if (!Number.isSafeInteger(nextRankId) || nextRankId <= 0) {
          throw new AdminValidationError(400, 'INVALID_RANK_ID', 'معرف الرتبة غير صالح');
        }
        const nextRank = await ctx.scope.getRankById(nextRankId);
        if (!nextRank) {
          throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'الرتبة المطلوبة غير موجودة');
        }
        if (!isFullOwnerOrSuper && nextRank.weight >= ctx.rankWeight) {
          throw new AdminValidationError(403, 'RANK_ESCALATION_DENIED', 'لا يمكنك منح رتبة تساوي أو تفوق رتبتك');
        }
        if (nextRank.keyName === 'owner' && ctx.platformRole !== 'super_admin' && ctx.platformRole !== 'owner') {
          throw new AdminValidationError(403, 'RANK_ESCALATION_DENIED', 'رتبة صاحب الشات محصورة بالمالك أو المدير الأعلى');
        }
      }

      patch.rankId = nextRankId;
      if (body.durationDays !== undefined) {
        if (body.durationDays === null || body.durationDays === 0 || body.durationDays === '') {
          patch.rankExpiresAt = null;
        } else {
          const days = Number(body.durationDays);
          if (!Number.isSafeInteger(days) || days < 1 || days > 3650) {
            throw new AdminValidationError(400, 'INVALID_DURATION', 'مدة الرتبة بالأيام يجب أن تكون بين 1 و 3650');
          }
          patch.rankExpiresAt = new Date(Date.now() + days * 86_400_000);
        }
      }
      changedFields.push('rankId');
    }

    // Mute / unmute
    if (body.muteMinutes !== undefined) {
      if (!isFullOwnerOrSuper && !hasPermission(actorPermObj, 'MUTE_USER')) {
        throw new AdminValidationError(403, 'FORBIDDEN_ROLE', 'لا تملك صلاحية كتم الأعضاء');
      }
      if (isSelf || targetIsTenantOwner) {
        if (ctx.platformRole !== 'super_admin' || isSelf) {
          throw new AdminValidationError(403, 'PROTECTED_TARGET', 'لا يمكن تنفيذ الكتم على هذا الحساب');
        }
      }
      if (!canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك كتم عضو برتبة أعلى أو مساوية');
      }
      const parsedMute = parseBoundedDuration(body.muteMinutes, {
        min: 1,
        max: 43200,
        allowNull: true,
        allowZero: true,
        labelAr: 'مدة الكتم بالدقائق',
      });
      if (!parsedMute.ok) {
        throw new AdminValidationError(400, parsedMute.code, parsedMute.error);
      }
      patch.isMutedUntil =
        parsedMute.value && parsedMute.value > 0
          ? buildFutureDateFromDuration(parsedMute.value, 60_000)
          : null;
      changedFields.push('mute');
    }

    // Active status toggle
    if (typeof body.isActive === 'boolean' && body.isActive !== target.isActive) {
      if (
        !isFullOwnerOrSuper &&
        !hasPermission(actorPermObj, 'BAN_USER') &&
        !hasPermission(actorPermObj, 'KICK_GLOBAL')
      ) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية تعطيل أو تفعيل حسابات الأعضاء'
        );
      }
      if (isSelf || (targetIsTenantOwner && ctx.platformRole !== 'super_admin')) {
        throw new AdminValidationError(403, 'PROTECTED_TARGET', 'لا يمكن تعطيل هذا الحساب');
      }
      if (!isFullOwnerOrSuper && !canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك تغيير حالة عضو برتبة أعلى أو مساوية');
      }
      patch.isActive = body.isActive;
      if (!body.isActive) {
        await ctx.scope.revokeAllMemberSessions(target.id);
        sessionsRevoked = true;
      }
      changedFields.push('isActive');
    }

    if (body.revokeSessions === true && !sessionsRevoked) {
      if (
        !isFullOwnerOrSuper &&
        !hasPermission(actorPermObj, 'KICK_GLOBAL') &&
        !hasPermission(actorPermObj, 'BAN_USER')
      ) {
        throw new AdminValidationError(
          403,
          'FORBIDDEN_ROLE',
          'لا تملك صلاحية إنهاء جلسات الأعضاء'
        );
      }
      await ctx.scope.revokeAllMemberSessions(target.id);
      sessionsRevoked = true;
      changedFields.push('revokeSessions');
    }

    // Optional ban / unban shortcut from member modal
    if (body.ban && typeof body.ban === 'object') {
      const banReq = body.ban as Record<string, unknown>;
      if (!isFullOwnerOrSuper && !hasPermission(actorPermObj, 'BAN_USER')) {
        throw new AdminValidationError(403, 'FORBIDDEN_ROLE', 'لا تملك صلاحية حظر الأعضاء');
      }
      if (isSelf || (targetIsTenantOwner && ctx.platformRole !== 'super_admin')) {
        throw new AdminValidationError(403, 'PROTECTED_TARGET', 'لا يمكن حظر هذا الحساب');
      }
      if (!canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك حظر عضو برتبة أعلى أو مساوية');
      }
      const banTypeRaw = String(banReq.banType ?? 'account');
      const banType =
        banTypeRaw === 'ip' || banTypeRaw === 'device' || banTypeRaw === 'combined'
          ? banTypeRaw
          : 'account';
      const parsedHours = parseBoundedDuration(banReq.durationHours, {
        min: 1,
        max: 87600,
        allowNull: true,
        defaultValue: null,
        labelAr: 'مدة الحظر بالساعات',
      });
      if (!parsedHours.ok) {
        throw new AdminValidationError(400, parsedHours.code, parsedHours.error);
      }
      const expiresAt = buildFutureDateFromDuration(parsedHours.value, 3_600_000);
      const reason =
        typeof banReq.reason === 'string' && banReq.reason.trim().length > 0
          ? stripHtmlTags(banReq.reason).slice(0, 255)
          : 'حظر إداري من لوحة التحكم';

      await ctx.scope.createBan({
        targetMemberId: target.id,
        targetUsername: target.username,
        targetNickname: target.nickname,
        banIpHash: banType === 'ip' || banType === 'combined' ? target.lastIpHash : null,
        banFingerprint:
          banType === 'device' || banType === 'combined' ? target.deviceFingerprint : null,
        banType,
        reason,
        issuedByMemberId: ctx.actorMemberId,
        issuedByPlatformUserId: ctx.actorPlatformUserId,
        expiresAt,
      });
      await ctx.scope.revokeAllMemberSessions(target.id);
      changedFields.push('ban');
    }

    if (changedFields.length === 0) {
      throw new AdminValidationError(400, 'NO_CHANGES', 'لم يتم إرسال أي حقول صالحة للتعديل');
    }

    const updated =
      Object.keys(patch).length > 0
        ? await ctx.scope.updateMember(target.id, patch)
        : await ctx.scope.getMemberById(target.id);

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: changedFields.includes('rankId')
        ? 'admin.member.rank'
        : changedFields.includes('ban')
          ? 'admin.member.ban'
          : 'admin.member.update',
      targetType: 'member',
      targetId: String(target.id),
      targetLabel: updated?.nickname ?? target.nickname,
      metadataJson: { changedFields },
    });

    const refreshedRankMap = await buildRankMap(ctx.scope);
    return Response.json({
      member: updated ? sanitizeMemberRow(updated, refreshedRankMap) : null,
      changedFields,
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(memberId, 'معرف العضو');

    const target = await ctx.scope.getMemberById(id);
    if (!target) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'العضو غير موجود');
    }

    const isSelf = ctx.actorMemberId !== null && ctx.actorMemberId === target.id;
    if (isSelf) {
      throw new AdminValidationError(403, 'CANNOT_DELETE_SELF', 'لا يمكنك حذف حسابك الشخصي');
    }

    const targetPlatformRole = await resolveTargetPlatformRole(target.platformUserId);
    if (targetPlatformRole === 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPER_ADMIN', 'لا يمكن حذف حساب المدير الأعلى للمنصة');
    }
    if (targetPlatformRole === 'support' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPPORT', 'لا يمكن حذف حساب دعم فني المنصة');
    }

    if (target.platformUserId === ctx.tenant.ownerUserId) {
      throw new AdminValidationError(403, 'PROTECTED_OWNER', 'لا يمكن حذف حساب صاحب الشات');
    }

    const rankMap = await buildRankMap(ctx.scope);
    const targetWeight = getEffectiveTargetWeight(target, rankMap, targetPlatformRole);
    const isFullOwnerOrSuper = ctx.platformRole === 'super_admin' || ctx.rankWeight >= 100;
    const actorPermObj = {
      memberId: ctx.actorMemberId ?? undefined,
      rankWeight: ctx.rankWeight,
      permissionsMask: ctx.permissionsMask,
      platformRole: ctx.platformRole,
    };
    if (!isFullOwnerOrSuper && !hasPermission(actorPermObj, 'BAN_USER')) {
      throw new AdminValidationError(403, 'FORBIDDEN_ROLE', 'لا تملك صلاحية حذف الأعضاء');
    }
    if (!isFullOwnerOrSuper && targetWeight >= ctx.rankWeight) {
      throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك حذف عضو برتبة تساوي أو تفوق رتبتك');
    }

    await ctx.scope.revokeAllMemberSessions(target.id);
    await db
      .delete(tenantMembers)
      .where(
        and(eq(tenantMembers.tenantId, ctx.tenant.id), eq(tenantMembers.id, target.id))
      );

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.member.delete',
      targetType: 'member',
      targetId: String(target.id),
      targetLabel: target.nickname,
      metadataJson: { username: target.username },
    });

    return Response.json({ deleted: true, id: target.id });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
