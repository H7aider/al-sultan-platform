import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLogs } from '@/db/schema';
import {
  requireTenantAdminAuth,
  resolveTargetPlatformRole,
} from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  parsePositiveId,
  serializeRankRow,
} from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(memberId, 'معرف المراقب');

    const member = await ctx.scope.getMemberById(id);
    if (!member) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'المراقب غير موجود');
    }

    const [rank, actions] = await Promise.all([
      member.rankId ? ctx.scope.getRankById(member.rankId) : Promise.resolve(null),
      db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.tenantId, ctx.tenant.id),
            eq(auditLogs.actorMemberId, member.id)
          )
        )
        .orderBy(desc(auditLogs.id))
        .limit(50),
    ]);

    const remainingDays = member.rankExpiresAt
      ? Math.ceil((member.rankExpiresAt.getTime() - Date.now()) / 86_400_000)
      : null;

    return Response.json({
      moderator: {
        memberId: member.id,
        username: member.username,
        nickname: member.nickname,
        decoratedNick: member.decoratedNick ?? null,
        isActive: member.isActive,
        rankId: member.rankId ?? null,
        rank: rank ? serializeRankRow(rank) : null,
        rankExpiresAt: member.rankExpiresAt ? member.rankExpiresAt.toISOString() : null,
        remainingDays,
      },
      recentActions: actions.map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString(),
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
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'CHANGE_RANK',
    });
    const id = parsePositiveId(memberId, 'معرف المراقب');

    const target = await ctx.scope.getMemberById(id);
    if (!target) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'المراقب غير موجود');
    }

    const targetPlatformRole = await resolveTargetPlatformRole(target.platformUserId);
    if (targetPlatformRole === 'super_admin' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPER_ADMIN', 'لا يمكن تعديل حساب المدير الأعلى');
    }
    if (targetPlatformRole === 'support' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPPORT', 'لا يمكن تعديل رتبة دعم فني المنصة');
    }
    if (target.platformUserId === ctx.tenant.ownerUserId && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_OWNER', 'لا يمكن تخفيض أو تعديل رتبة صاحب الشات');
    }
    if (ctx.actorMemberId !== null && ctx.actorMemberId === target.id && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'CANNOT_DEMOTE_SELF', 'لا يمكنك تعديل رتبة حسابك الشخصي من هنا');
    }

    const currentRank = target.rankId ? await ctx.scope.getRankById(target.rankId) : null;
    const rankExpired =
      target.rankExpiresAt !== null && target.rankExpiresAt <= new Date();
    const targetCurrentWeight =
      targetPlatformRole === 'super_admin'
        ? 999
        : targetPlatformRole === 'support'
          ? 900
          : currentRank && !rankExpired
            ? currentRank.weight
            : (target.isGuest ? 0 : 10);
    const isFullOwnerOrSuper = ctx.platformRole === 'super_admin' || ctx.rankWeight >= 100;
    if (!isFullOwnerOrSuper && targetCurrentWeight >= ctx.rankWeight) {
      throw new AdminValidationError(403, 'RANK_HIERARCHY_DENIED', 'لا يمكنك تعديل رتبة مراقب يساويك أو يفوقك بالدرجة');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    let nextRankId = target.rankId;
    let nextExpiresAt = target.rankExpiresAt;

    if (body.demote === true) {
      const memberRank = await ctx.scope.getRankByKey('member');
      nextRankId = memberRank?.id ?? null;
      nextExpiresAt = null;
    } else {
      if (body.rankId !== undefined) {
        const parsedRankId = Number(body.rankId);
        if (!Number.isSafeInteger(parsedRankId) || parsedRankId <= 0) {
          throw new AdminValidationError(400, 'INVALID_RANK_ID', 'معرف الرتبة غير صالح');
        }
        const nextRank = await ctx.scope.getRankById(parsedRankId);
        if (!nextRank) {
          throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'الرتبة غير موجودة');
        }
        if (!isFullOwnerOrSuper && nextRank.weight >= ctx.rankWeight) {
          throw new AdminValidationError(403, 'RANK_ESCALATION_DENIED', 'لا يمكنك منح رتبة تساوي أو تفوق رتبتك');
        }
        nextRankId = nextRank.id;
      }

      const rawDays = body.durationDays !== undefined ? body.durationDays : body.expiresInDays;
      if (rawDays !== undefined) {
        if (rawDays === null || rawDays === '' || rawDays === 0) {
          nextExpiresAt = null;
        } else {
          const days = Number(rawDays);
          if (!Number.isSafeInteger(days) || days < 1 || days > 3650) {
            throw new AdminValidationError(400, 'INVALID_DURATION', 'مدة الرتبة بالأيام يجب أن تكون بين 1 و 3650');
          }
          nextExpiresAt = new Date(Date.now() + days * 86_400_000);
        }
      }
    }

    const updated = await ctx.scope.updateMember(target.id, {
      rankId: nextRankId,
      rankExpiresAt: nextExpiresAt,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: body.demote === true ? 'admin.moderator.demote' : 'admin.moderator.update',
      targetType: 'member',
      targetId: String(target.id),
      targetLabel: target.nickname,
      metadataJson: {
        rankId: nextRankId,
        rankExpiresAt: nextExpiresAt ? nextExpiresAt.toISOString() : null,
      },
    });

    const remainingDays = updated?.rankExpiresAt
      ? Math.ceil((updated.rankExpiresAt.getTime() - Date.now()) / 86_400_000)
      : null;

    return Response.json({
      moderator: {
        memberId: updated?.id ?? target.id,
        rankId: updated?.rankId ?? null,
        rankExpiresAt: updated?.rankExpiresAt ? updated.rankExpiresAt.toISOString() : null,
        remainingDays,
      },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
