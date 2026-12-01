import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { bans } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  maskIpHash,
  parsePositiveId,
} from '@/components/admin/admin-utils';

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
  context: { params: Promise<{ slug: string; banId: string }> }
) {
  try {
    const { slug, banId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(banId, 'معرف الحظر');

    const [row] = await db
      .select()
      .from(bans)
      .where(and(eq(bans.tenantId, ctx.tenant.id), eq(bans.id, id)))
      .limit(1);

    if (!row) {
      throw new AdminValidationError(404, 'BAN_NOT_FOUND', 'سجل الحظر غير موجود');
    }

    return Response.json({ ban: serializeBan(row) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

async function handleRevokeBan(
  req: Request,
  context: { params: Promise<{ slug: string; banId: string }> }
) {
  try {
    const { slug, banId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'BAN_USER',
    });
    const id = parsePositiveId(banId, 'معرف الحظر');

    const [existing] = await db
      .select()
      .from(bans)
      .where(and(eq(bans.tenantId, ctx.tenant.id), eq(bans.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'BAN_NOT_FOUND', 'سجل الحظر غير موجود');
    }

    await ctx.scope.revokeBan(id, ctx.actorMemberId);

    const [updated] = await db
      .select()
      .from(bans)
      .where(and(eq(bans.tenantId, ctx.tenant.id), eq(bans.id, id)))
      .limit(1);

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.ban.revoke',
      targetType: 'ban',
      targetId: String(id),
      targetLabel:
        existing.targetNicknameNormalized ??
        existing.targetUsernameNormalized ??
        `#${id}`,
    });

    return Response.json({ unbanned: true, ban: updated ? serializeBan(updated) : null });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; banId: string }> }
) {
  return handleRevokeBan(req, context);
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; banId: string }> }
) {
  return handleRevokeBan(req, context);
}
