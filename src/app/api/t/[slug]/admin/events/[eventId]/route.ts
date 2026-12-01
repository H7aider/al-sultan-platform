import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { eventEntries, events } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  parsePositiveId,
  stripHtmlTags,
} from '@/components/admin/admin-utils';

function serializeEvent(e: typeof events.$inferSelect) {
  return {
    id: e.id,
    roomId: e.roomId ?? null,
    kind: e.kind,
    title: e.title,
    payloadJson: e.payloadJson,
    status: e.status,
    winnerMemberId: e.winnerMemberId ?? null,
    createdByMemberId: e.createdByMemberId ?? null,
    entriesCount: 0,
    endsAt: e.endsAt ? e.endsAt.toISOString() : null,
    createdAt: e.createdAt.toISOString(),
  };
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; eventId: string }> }
) {
  try {
    const { slug, eventId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'MANAGE_EVENTS',
    });
    const id = parsePositiveId(eventId, 'معرف الفعالية');

    const [existing] = await db
      .select()
      .from(events)
      .where(and(eq(events.tenantId, ctx.tenant.id), eq(events.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'EVENT_NOT_FOUND', 'الفعالية غير موجودة');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};

    if (body.title !== undefined) {
      const title = stripHtmlTags(String(body.title));
      if (title.length < 2 || title.length > 160) {
        throw new AdminValidationError(400, 'INVALID_TITLE', 'عنوان الفعالية غير صالح');
      }
      patch.title = title;
    }

    if (body.status === 'active' || body.status === 'ended') {
      patch.status = body.status;
      if (body.status === 'ended' && !existing.endsAt) {
        patch.endsAt = new Date();
      }
    }

    if (body.winnerMemberId !== undefined) {
      if (body.winnerMemberId === null) {
        patch.winnerMemberId = null;
      } else {
        if (typeof body.winnerMemberId !== 'number' && typeof body.winnerMemberId !== 'string') {
          throw new AdminValidationError(400, 'INVALID_ID', 'معرف الفائز غير صالح');
        }
        const winnerId = parsePositiveId(String(body.winnerMemberId), 'معرف الفائز');
        const winnerMember = await ctx.scope.getMemberById(winnerId);
        if (!winnerMember) {
          throw new AdminValidationError(
            404,
            'MEMBER_NOT_FOUND',
            'العضو الفائز غير موجود في هذا الشات'
          );
        }
        patch.winnerMemberId = winnerMember.id;
      }
    }

    if (body.payloadJson && typeof body.payloadJson === 'object' && !Array.isArray(body.payloadJson)) {
      patch.payloadJson = body.payloadJson as Record<string, unknown>;
    }

    if (Object.keys(patch).length > 0) {
      await db
        .update(events)
        .set(patch)
        .where(and(eq(events.tenantId, ctx.tenant.id), eq(events.id, id)));
    }

    const [updated] = await db
      .select()
      .from(events)
      .where(and(eq(events.tenantId, ctx.tenant.id), eq(events.id, id)))
      .limit(1);

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: patch.status === 'ended' ? 'admin.event.end' : 'admin.event.update',
      targetType: 'event',
      targetId: String(id),
      targetLabel: updated.title,
      metadataJson: patch,
    });

    return Response.json({ event: serializeEvent(updated) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; eventId: string }> }
) {
  try {
    const { slug, eventId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'MANAGE_EVENTS',
    });
    const id = parsePositiveId(eventId, 'معرف الفعالية');

    const [existing] = await db
      .select()
      .from(events)
      .where(and(eq(events.tenantId, ctx.tenant.id), eq(events.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'EVENT_NOT_FOUND', 'الفعالية غير موجودة');
    }

    await db
      .delete(eventEntries)
      .where(and(eq(eventEntries.tenantId, ctx.tenant.id), eq(eventEntries.eventId, id)));
    await db
      .delete(events)
      .where(and(eq(events.tenantId, ctx.tenant.id), eq(events.id, id)));

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.event.delete',
      targetType: 'event',
      targetId: String(id),
      targetLabel: existing.title,
    });

    return Response.json({ deleted: true, id });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
