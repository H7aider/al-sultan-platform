import { desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { eventEntries, events } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';

const ALLOWED_EVENT_KINDS = new Set(['quiz', 'poll', 'wheel', 'kick_rival']);

function serializeEvent(e: typeof events.$inferSelect, entriesCount = 0) {
  return {
    id: e.id,
    roomId: e.roomId ?? null,
    kind: e.kind,
    title: e.title,
    payloadJson: e.payloadJson,
    status: e.status,
    winnerMemberId: e.winnerMemberId ?? null,
    createdByMemberId: e.createdByMemberId ?? null,
    entriesCount,
    endsAt: e.endsAt ? e.endsAt.toISOString() : null,
    createdAt: e.createdAt.toISOString(),
  };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);

    const [eventRows, entryCounts] = await Promise.all([
      db
        .select()
        .from(events)
        .where(eq(events.tenantId, ctx.tenant.id))
        .orderBy(desc(events.id))
        .limit(100),
      db
        .select({
          eventId: eventEntries.eventId,
          count: sql<number>`COUNT(*)`,
        })
        .from(eventEntries)
        .where(eq(eventEntries.tenantId, ctx.tenant.id))
        .groupBy(eventEntries.eventId),
    ]);

    const countMap = new Map<number, number>();
    for (const c of entryCounts) {
      countMap.set(c.eventId, Number(c.count || 0));
    }

    return Response.json({
      events: eventRows.map((e) => serializeEvent(e, countMap.get(e.id) ?? 0)),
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
      requiredPermission: 'MANAGE_EVENTS',
    });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const kind = typeof body.kind === 'string' ? body.kind.trim() : 'quiz';
    if (!ALLOWED_EVENT_KINDS.has(kind)) {
      throw new AdminValidationError(
        400,
        'INVALID_EVENT_KIND',
        'نوع الفعالية غير مدعوم (quiz, poll, wheel, kick_rival)'
      );
    }

    const title = typeof body.title === 'string' ? stripHtmlTags(body.title) : '';
    if (title.length < 2 || title.length > 160) {
      throw new AdminValidationError(400, 'INVALID_TITLE', 'عنوان الفعالية يجب أن يكون بين 2 و 160 حرفاً');
    }

    let roomId: number | null = null;
    if (body.roomId !== undefined && body.roomId !== null && body.roomId !== '') {
      const rid = Number(body.roomId);
      if (!Number.isSafeInteger(rid) || rid <= 0) {
        throw new AdminValidationError(400, 'INVALID_ROOM_ID', 'معرف الغرفة غير صالح');
      }
      const room = await ctx.scope.getRoomById(rid);
      if (!room) {
        throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'الغرفة المحددة غير موجودة');
      }
      roomId = room.id;
    }

    const payloadJson =
      body.payloadJson && typeof body.payloadJson === 'object' && !Array.isArray(body.payloadJson)
        ? (body.payloadJson as Record<string, unknown>)
        : {};

    let endsAt: Date | null = null;
    if (body.durationMinutes !== undefined && body.durationMinutes !== null) {
      const mins = Number(body.durationMinutes);
      if (!Number.isFinite(mins) || mins < 1 || mins > 43200) {
        throw new AdminValidationError(400, 'INVALID_DURATION', 'مدة الفعالية بالدقائق غير صالحة');
      }
      endsAt = new Date(Date.now() + mins * 60_000);
    } else if (body.endsAt) {
      const d = new Date(String(body.endsAt));
      if (Number.isNaN(d.getTime())) {
        throw new AdminValidationError(400, 'INVALID_DATE', 'تاريخ انتهاء الفعالية غير صالح');
      }
      endsAt = d;
    }

    const now = new Date();
    const [res] = await db.insert(events).values({
      tenantId: ctx.tenant.id,
      roomId,
      kind: kind as 'quiz' | 'poll' | 'wheel' | 'kick_rival',
      title,
      payloadJson,
      status: 'active',
      winnerMemberId: null,
      createdByMemberId: ctx.actorMemberId,
      endsAt,
      createdAt: now,
    });

    const [created] = await db
      .select()
      .from(events)
      .where(eq(events.id, Number(res.insertId)))
      .limit(1);

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.event.create',
      targetType: 'event',
      targetId: String(created.id),
      targetLabel: created.title,
      metadataJson: { kind, roomId },
    });

    return Response.json({ event: serializeEvent(created, 0) }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
