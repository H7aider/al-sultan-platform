import { and, desc, eq, gt, isNull, or, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { bans } from '@/db/schema';
import { buildFutureDateFromDuration, parseBoundedDuration } from '@/lib/duration';
import { canActOnTarget, parsePermissionsMask } from '@/lib/permissions';
import {
  requireTenantAdminAuth,
  resolveTargetPlatformRole,
} from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  maskIpHash,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';

const ALLOWED_BAN_TYPES = new Set(['account', 'ip', 'device', 'combined']);

function serializeBan(b: typeof bans.$inferSelect) {
  return {
    id: b.id,
    targetMemberId: b.targetMemberId ?? null,
    targetUsernameNormalized: b.targetUsernameNormalized ?? null,
    targetNicknameNormalized: b.targetNicknameNormalized ?? null,
    ipPrefix: maskIpHash(b.banIpHash),
    banFingerprint: b.banFingerprint ?? null,
    banType: b.banType,
    roomId: b.roomId ?? null,
    reason: b.reason ?? null,
    issuedByMemberId: b.issuedByMemberId ?? null,
    issuedByPlatformUserId: b.issuedByPlatformUserId ?? null,
    expiresAt: b.expiresAt ? b.expiresAt.toISOString() : null,
    isActive: b.isActive,
    liftedAt: b.liftedAt ? b.liftedAt.toISOString() : null,
    liftedByMemberId: b.liftedByMemberId ?? null,
    createdAt: b.createdAt.toISOString(),
  };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const url = new URL(req.url);
    const status = url.searchParams.get('status')?.trim().toLowerCase() || 'all';
    const now = new Date();

    const conditions: SQL[] = [eq(bans.tenantId, ctx.tenant.id)];
    if (status === 'active') {
      conditions.push(eq(bans.isActive, true));
      conditions.push(or(isNull(bans.expiresAt), gt(bans.expiresAt, now))!);
    } else if (status === 'history') {
      conditions.push(eq(bans.isActive, false));
    }

    const rows = await db
      .select()
      .from(bans)
      .where(and(...conditions))
      .orderBy(desc(bans.id))
      .limit(200);

    return Response.json({
      bans: rows.map(serializeBan),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'BAN_USER',
    });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const banType = typeof body.banType === 'string' ? body.banType.trim() : 'account';
    if (!ALLOWED_BAN_TYPES.has(banType)) {
      throw new AdminValidationError(
        400,
        'INVALID_BAN_TYPE',
        'نوع الحظر غير صالح (account, ip, device, combined)'
      );
    }

    let targetMemberId: number | null = null;
    let targetUsername: string | null =
      typeof body.targetUsername === 'string' && body.targetUsername.trim().length > 0
        ? body.targetUsername.trim()
        : null;
    let targetNickname: string | null =
      typeof body.targetNickname === 'string' && body.targetNickname.trim().length > 0
        ? stripHtmlTags(body.targetNickname)
        : null;
    let banIpHash: string | null =
      typeof body.banIpHash === 'string' && body.banIpHash.trim().length > 0
        ? body.banIpHash.trim()
        : null;
    let banFingerprint: string | null =
      typeof body.banFingerprint === 'string' && body.banFingerprint.trim().length > 0
        ? body.banFingerprint.trim()
        : null;

    if (body.targetMemberId !== undefined && body.targetMemberId !== null) {
      const mid = Number(body.targetMemberId);
      if (!Number.isSafeInteger(mid) || mid <= 0) {
        throw new AdminValidationError(400, 'INVALID_MEMBER_ID', 'معرف العضو غير صالح');
      }
      const target = await ctx.scope.getMemberById(mid);
      if (!target) {
        throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'العضو غير موجود');
      }
      if (ctx.actorMemberId !== null && ctx.actorMemberId === target.id) {
        throw new AdminValidationError(403, 'CANNOT_BAN_SELF', 'لا يمكنك حظر حسابك الشخصي');
      }
      const targetPlatformRole = await resolveTargetPlatformRole(target.platformUserId);
      if (targetPlatformRole === 'super_admin') {
        throw new AdminValidationError(403, 'PROTECTED_SUPER_ADMIN', 'لا يمكن حظر المدير الأعلى للمنصة');
      }
      if (targetPlatformRole === 'support' && ctx.platformRole !== 'super_admin') {
        throw new AdminValidationError(403, 'PROTECTED_SUPPORT', 'لا يمكن حظر حساب دعم فني المنصة');
      }
      if (target.platformUserId === ctx.tenant.ownerUserId && ctx.platformRole !== 'super_admin') {
        throw new AdminValidationError(403, 'PROTECTED_OWNER', 'لا يمكن حظر صاحب الشات');
      }

      const targetRank = target.rankId ? await ctx.scope.getRankById(target.rankId) : null;
      const rankExpired =
        target.rankExpiresAt !== null && target.rankExpiresAt <= new Date();
      const targetWeight =
        targetPlatformRole === 'support'
          ? 900
          : targetRank && !rankExpired
            ? targetRank.weight
            : target.isGuest
              ? 0
              : 10;
      const actorPerm = {
        memberId: ctx.actorMemberId ?? undefined,
        rankWeight: ctx.rankWeight,
        permissionsMask: ctx.permissionsMask,
        platformRole: ctx.platformRole,
      };
      const targetPerm = {
        memberId: target.id,
        rankWeight: targetWeight,
        permissionsMask:
          targetRank && !rankExpired ? parsePermissionsMask(targetRank.permissionsMask) : 0n,
        platformRole: targetPlatformRole,
      };
      if (!canActOnTarget(actorPerm, targetPerm)) {
        throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك حظر عضو برتبة تساوي أو تفوق رتبتك');
      }

      targetMemberId = target.id;
      targetUsername = targetUsername ?? target.username;
      targetNickname = targetNickname ?? target.nickname;
      if (banType === 'ip' || banType === 'combined') {
        banIpHash = banIpHash ?? target.lastIpHash;
      }
      if (banType === 'device' || banType === 'combined') {
        banFingerprint = banFingerprint ?? target.deviceFingerprint;
      }
    }

    if (!targetMemberId && !targetUsername && !targetNickname && !banIpHash && !banFingerprint) {
      throw new AdminValidationError(
        400,
        'MISSING_BAN_TARGET',
        'يرجى تحديد عضو أو اسم مستخدم أو بصمة جهاز لتنفيذ الحظر'
      );
    }

    let expiresAt: Date | null = null;
    if (body.durationMinutes !== undefined) {
      const parsedMins = parseBoundedDuration(body.durationMinutes, {
        min: 1,
        max: 525600,
        allowNull: true,
        defaultValue: null,
        labelAr: 'مدة الحظر بالدقائق',
      });
      if (!parsedMins.ok) {
        throw new AdminValidationError(400, parsedMins.code, parsedMins.error);
      }
      expiresAt = buildFutureDateFromDuration(parsedMins.value, 60_000);
    } else if (body.durationHours !== undefined) {
      const parsedHrs = parseBoundedDuration(body.durationHours, {
        min: 1,
        max: 87600,
        allowNull: true,
        defaultValue: null,
        labelAr: 'مدة الحظر بالساعات',
      });
      if (!parsedHrs.ok) {
        throw new AdminValidationError(400, parsedHrs.code, parsedHrs.error);
      }
      expiresAt = buildFutureDateFromDuration(parsedHrs.value, 3_600_000);
    }

    const reason =
      typeof body.reason === 'string' && body.reason.trim().length > 0
        ? stripHtmlTags(body.reason).slice(0, 255)
        : 'مخالفة قوانين الشات';

    const created = await ctx.scope.createBan({
      targetMemberId,
      targetUsername,
      targetNickname,
      banIpHash,
      banFingerprint,
      banType: banType as 'account' | 'ip' | 'device' | 'combined',
      reason,
      issuedByMemberId: ctx.actorMemberId,
      issuedByPlatformUserId: ctx.actorPlatformUserId,
      expiresAt,
    });

    if (targetMemberId) {
      await ctx.scope.revokeAllMemberSessions(targetMemberId);
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.ban.create',
      targetType: 'ban',
      targetId: String(created.id),
      targetLabel: targetNickname ?? targetUsername ?? banFingerprint ?? 'حظر',
      reason,
      metadataJson: {
        banType,
        targetMemberId,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
      },
    });

    return Response.json({ ban: serializeBan(created) }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
