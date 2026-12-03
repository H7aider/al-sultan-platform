import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { auditLogs, tenantMembers } from '@/db/schema';
import { canActOnTarget, parsePermissionsMask } from '@/lib/permissions';
import {
  requireTenantAdminAuth,
  resolveTargetPlatformRole,
} from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  serializeRankRow,
} from '@/components/admin/admin-utils';
import type { AdminModeratorItem, AdminRankItem } from '@/components/admin/types';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const tid = ctx.tenant.id;

    const ranks = await ctx.scope.listRanks();
    const rankMap = new Map<number, AdminRankItem>();
    const staffRankIds: number[] = [];

    for (const r of ranks) {
      const serialized = serializeRankRow(r);
      rankMap.set(r.id, serialized);
      if (r.weight >= 50 || parsePermissionsMask(r.permissionsMask) !== 0n) {
        staffRankIds.push(r.id);
      }
    }

    if (staffRankIds.length === 0) {
      return Response.json({
        moderators: [],
        staffRanks: [],
      });
    }

    const modMembers = await db
      .select()
      .from(tenantMembers)
      .where(
        and(
          eq(tenantMembers.tenantId, tid),
          inArray(tenantMembers.rankId, staffRankIds)
        )
      )
      .orderBy(desc(tenantMembers.likesCount));

    const modMemberIds = modMembers.map((m) => m.id);
    const auditRows =
      modMemberIds.length > 0
        ? await db
            .select({
              actorMemberId: auditLogs.actorMemberId,
              action: auditLogs.action,
              targetType: auditLogs.targetType,
              targetId: auditLogs.targetId,
              createdAt: auditLogs.createdAt,
            })
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.tenantId, tid),
                isNotNull(auditLogs.actorMemberId)
              )
            )
            .orderBy(desc(auditLogs.id))
            .limit(2000)
        : [];

    const statsMap = new Map<
      number,
      {
        totalActions: number;
        kicksCount: number;
        bansCount: number;
        deletesCount: number;
        mutesCount: number;
        lastActionAt: string | null;
      }
    >();

    const promotionMap = new Map<number, string>();

    for (const row of auditRows) {
      const actionLower = row.action.toLowerCase();
      if (row.actorMemberId && modMemberIds.includes(row.actorMemberId)) {
        let entry = statsMap.get(row.actorMemberId);
        if (!entry) {
          entry = {
            totalActions: 0,
            kicksCount: 0,
            bansCount: 0,
            deletesCount: 0,
            mutesCount: 0,
            lastActionAt: row.createdAt.toISOString(),
          };
          statsMap.set(row.actorMemberId, entry);
        }
        entry.totalActions += 1;
        if (actionLower.includes('kick')) entry.kicksCount += 1;
        if (actionLower.includes('ban')) entry.bansCount += 1;
        if (actionLower.includes('delete')) entry.deletesCount += 1;
        if (actionLower.includes('mute')) entry.mutesCount += 1;
      }

      if (
        row.targetType === 'member' &&
        row.targetId &&
        (actionLower.includes('rank') || actionLower.includes('moderator.promote'))
      ) {
        const targetIdNum = Number(row.targetId);
        if (Number.isSafeInteger(targetIdNum) && !promotionMap.has(targetIdNum)) {
          promotionMap.set(targetIdNum, row.createdAt.toISOString());
        }
      }
    }

    const nowMs = Date.now();
    const moderators: AdminModeratorItem[] = modMembers
      .map((m) => {
        const rank = m.rankId ? rankMap.get(m.rankId) ?? null : null;
        const remainingDays = m.rankExpiresAt
          ? Math.ceil((m.rankExpiresAt.getTime() - nowMs) / 86_400_000)
          : null;
        const counts = statsMap.get(m.id) ?? {
          totalActions: 0,
          kicksCount: 0,
          bansCount: 0,
          deletesCount: 0,
          mutesCount: 0,
          lastActionAt: null,
        };
        return {
          memberId: m.id,
          username: m.username,
          nickname: m.nickname,
          decoratedNick: m.decoratedNick ?? null,
          isActive: m.isActive,
          rankId: m.rankId ?? null,
          rank,
          rankExpiresAt: m.rankExpiresAt ? m.rankExpiresAt.toISOString() : null,
          remainingDays,
          promotedAt: promotionMap.get(m.id) ?? m.createdAt.toISOString(),
          lastSeenAt: m.lastSeenAt ? m.lastSeenAt.toISOString() : null,
          actionCounts: counts,
        };
      })
      .sort((a, b) => (b.rank?.weight ?? 0) - (a.rank?.weight ?? 0));

    const staffRanks = staffRankIds
      .map((id) => rankMap.get(id))
      .filter((r): r is AdminRankItem => Boolean(r))
      .sort((a, b) => b.weight - a.weight);

    return Response.json({
      moderators,
      staffRanks,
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
      requiredPermission: 'CHANGE_RANK',
    });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const memberId = Number(body.memberId);
    const rankId = Number(body.rankId);
    if (!Number.isSafeInteger(memberId) || memberId <= 0) {
      throw new AdminValidationError(400, 'INVALID_MEMBER_ID', 'يرجى تحديد عضو صالح للترقية');
    }
    if (!Number.isSafeInteger(rankId) || rankId <= 0) {
      throw new AdminValidationError(400, 'INVALID_RANK_ID', 'يرجى تحديد رتبة إشراف صالحة');
    }

    const [target, targetRank] = await Promise.all([
      ctx.scope.getMemberById(memberId),
      ctx.scope.getRankById(rankId),
    ]);

    if (!target) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'العضو غير موجود');
    }
    if (!targetRank) {
      throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'الرتبة غير موجودة');
    }
    if (target.isGuest) {
      throw new AdminValidationError(400, 'GUEST_CANNOT_MODERATE', 'لا يمكن ترقية الزوار لرتب إشرافية');
    }

    const targetPlatformRole = await resolveTargetPlatformRole(target.platformUserId);
    if (targetPlatformRole === 'super_admin' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPER_ADMIN', 'لا يمكن تعديل حساب المدير الأعلى');
    }
    if (targetPlatformRole === 'support' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPPORT', 'لا يمكن تعديل رتبة دعم فني المنصة');
    }
    const targetIsTenantOwner = target.platformUserId === ctx.tenant.ownerUserId;
    if (targetIsTenantOwner && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_OWNER', 'لا يمكن تغيير رتبة صاحب الشات');
    }
    if (ctx.actorMemberId !== null && ctx.actorMemberId === target.id && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'CANNOT_DEMOTE_SELF', 'لا يمكنك تعديل رتبة حسابك الشخصي من هنا');
    }

    const isFullOwnerOrSuper = ctx.platformRole === 'super_admin' || ctx.rankWeight >= 100;
    if (!isFullOwnerOrSuper) {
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

      const actorPermObj = {
        memberId: ctx.actorMemberId ?? undefined,
        rankWeight: ctx.rankWeight,
        permissionsMask: ctx.permissionsMask,
        platformRole: ctx.platformRole,
      };
      const targetPermObj = {
        memberId: target.id,
        rankWeight: targetCurrentWeight,
        permissionsMask:
          currentRank && !rankExpired ? parsePermissionsMask(currentRank.permissionsMask) : 0n,
        platformRole: targetPlatformRole,
      };

      if (!canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(
          403,
          'RANK_HIERARCHY_DENIED',
          'لا يمكنك تعديل رتبة عضو يساويك أو يفوقك بالدرجة الحالية'
        );
      }
      if (targetRank.weight >= ctx.rankWeight) {
        throw new AdminValidationError(403, 'RANK_ESCALATION_DENIED', 'لا يمكنك منح رتبة تساوي أو تفوق رتبتك');
      }
    }

    const rawDays = body.durationDays ?? body.expiresInDays;
    let rankExpiresAt: Date | null = null;
    if (rawDays !== undefined && rawDays !== null && rawDays !== '') {
      const days = Number(rawDays);
      if (!Number.isSafeInteger(days) || days < 1 || days > 3650) {
        throw new AdminValidationError(400, 'INVALID_DURATION', 'مدة الترقية بالأيام يجب أن تكون بين 1 و 3650');
      }
      rankExpiresAt = new Date(Date.now() + days * 86_400_000);
    }

    const updated = await ctx.scope.updateMember(target.id, {
      rankId: targetRank.id,
      rankExpiresAt,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.moderator.promote',
      targetType: 'member',
      targetId: String(target.id),
      targetLabel: target.nickname,
      metadataJson: {
        rankId: targetRank.id,
        rankKey: targetRank.keyName,
        rankExpiresAt: rankExpiresAt ? rankExpiresAt.toISOString() : null,
      },
    });

    return Response.json({
      moderator: {
        memberId: updated?.id ?? target.id,
        rankId: updated?.rankId ?? targetRank.id,
        rankExpiresAt: updated?.rankExpiresAt ? updated.rankExpiresAt.toISOString() : null,
      },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
