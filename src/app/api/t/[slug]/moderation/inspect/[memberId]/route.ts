import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { auditLogs, bans } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import {
  getPlatformRolesMap,
  getRouteParams,
  mapMemberToDTO,
} from '@/components/chat/server/chat-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    if (!hasPermission(authCtx, 'INSPECT_HISTORY')) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية فحص سجل العضو', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const targetId = Number(memberId);
    if (!Number.isSafeInteger(targetId) || targetId <= 0) {
      return NextResponse.json(
        { error: 'معرف العضو غير صالح', code: 'INVALID_TARGET' },
        { status: 400 }
      );
    }

    const target = await scope.getMemberById(targetId);
    if (!target) {
      return NextResponse.json(
        { error: 'العضو غير موجود في هذا الشات', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    const [ranksList, pMap, targetBans, targetWatchLogs, targetAuditLogs] =
      await Promise.all([
        scope.listRanks(),
        target.platformUserId
          ? getPlatformRolesMap([target.platformUserId])
          : Promise.resolve(new Map()),
        db
          .select()
          .from(bans)
          .where(and(eq(bans.tenantId, tenant.id), eq(bans.targetMemberId, target.id)))
          .orderBy(desc(bans.id))
          .limit(30),
        scope.listWatchLogs(target.id, 30),
        db
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.tenantId, tenant.id),
              eq(auditLogs.targetType, 'member'),
              eq(auditLogs.targetId, String(target.id))
            )
          )
          .orderBy(desc(auditLogs.id))
          .limit(30),
      ]);

    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
    const pRole = target.platformUserId ? pMap.get(target.platformUserId) ?? null : null;
    const memberDto = mapMemberToDTO(
      target,
      ranksMap,
      pRole === 'super_admin' || pRole === 'support' ? pRole : null
    );

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'inspect_history',
      targetType: 'member',
      targetId: String(target.id),
      targetLabel: target.nickname,
    });

    return NextResponse.json({
      member: memberDto,
      previousNicks: target.previousNicksJson ?? [],
      hasFingerprint: Boolean(target.deviceFingerprint),
      hasIpHash: Boolean(target.lastIpHash),
      createdAt: target.createdAt.toISOString(),
      bans: targetBans.map((b) => ({
        id: b.id,
        banType: b.banType,
        roomId: b.roomId,
        reason: b.reason,
        isActive: b.isActive,
        expiresAt: b.expiresAt ? b.expiresAt.toISOString() : null,
        createdAt: b.createdAt.toISOString(),
      })),
      watchLogs: targetWatchLogs.map((w) => ({
        id: w.id,
        eventType: w.eventType,
        summary: w.summary,
        roomId: w.roomId,
        createdAt: w.createdAt.toISOString(),
      })),
      auditLogs: targetAuditLogs.map((a) => ({
        id: a.id,
        actorLabel: a.actorLabel,
        action: a.action,
        reason: a.reason,
        createdAt: a.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
