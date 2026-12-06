import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '@/db';
import { rooms, tenantMembers } from '@/db/schema';
import { hashPassword } from '@/lib/auth';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  sanitizeRoomRow,
  stripHtmlTags,
  validateHexColor,
} from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);

    const onlineCutoff = new Date(Date.now() - 45_000);
    const [roomList, occupancyRows] = await Promise.all([
      ctx.scope.listRooms(),
      db
        .select({
          roomId: tenantMembers.currentRoomId,
          count: sql<number>`COUNT(*)`,
        })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, ctx.tenant.id),
            eq(tenantMembers.isActive, true),
            gte(tenantMembers.lastSeenAt, onlineCutoff)
          )
        )
        .groupBy(tenantMembers.currentRoomId),
    ]);

    const occMap = new Map<number, number>();
    for (const o of occupancyRows) {
      if (o.roomId !== null) occMap.set(o.roomId, Number(o.count || 0));
    }

    return Response.json({
      rooms: roomList.map((r) =>
        sanitizeRoomRow(r, ctx.tenant.slug, occMap.get(r.id) ?? 0)
      ),
      maxRooms: ctx.tenant.maxRooms,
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
      requiredPermission: 'MANAGE_ROOMS',
    });

    const existingRooms = await ctx.scope.listRooms();
    if (existingRooms.length >= ctx.tenant.maxRooms) {
      throw new AdminValidationError(
        403,
        'MAX_ROOMS_REACHED',
        `تم الوصول للحد الأقصى للغرف (${ctx.tenant.maxRooms} غرفة)`
      );
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const name = typeof body.name === 'string' ? stripHtmlTags(body.name) : '';
    if (name.length < 2 || name.length > 100) {
      throw new AdminValidationError(400, 'INVALID_ROOM_NAME', 'اسم الغرفة يجب أن يكون بين 2 و 100 حرف');
    }

    const description =
      typeof body.description === 'string'
        ? stripHtmlTags(body.description).slice(0, 255) || null
        : null;
    const welcomeMessage =
      typeof body.welcomeMessage === 'string'
        ? stripHtmlTags(body.welcomeMessage).slice(0, 1000) || null
        : null;

    const rawPassword = typeof body.password === 'string' ? body.password.trim() : '';
    const isPasswordProtected = rawPassword.length > 0;
    const passwordHash = isPasswordProtected ? await hashPassword(rawPassword) : null;

    const minLikes = body.minLikes !== undefined ? Number(body.minLikes) : 0;
    if (!Number.isSafeInteger(minLikes) || minLikes < 0 || minLikes > 100000) {
      throw new AdminValidationError(400, 'INVALID_MIN_LIKES', 'حد اللايكات غير صالح');
    }

    const maxUsers = body.maxUsers !== undefined ? Number(body.maxUsers) : 50;
    if (!Number.isSafeInteger(maxUsers) || maxUsers < 2 || maxUsers > 500) {
      throw new AdminValidationError(400, 'INVALID_MAX_USERS', 'سعة الغرفة يجب أن تكون بين 2 و 500 عضو');
    }

    const micMinLikes = body.micMinLikes !== undefined ? Number(body.micMinLikes) : 0;
    if (!Number.isSafeInteger(micMinLikes) || micMinLikes < 0 || micMinLikes > 100000) {
      throw new AdminValidationError(400, 'INVALID_MIC_MIN_LIKES', 'حد لايكات المايك غير صالح');
    }

    const voiceEnabled = body.voiceEnabled !== undefined ? Boolean(body.voiceEnabled) : true;
    const maxMics = body.maxMics !== undefined ? Number(body.maxMics) : 5;
    if (!Number.isSafeInteger(maxMics) || maxMics < 0 || maxMics > 10) {
      throw new AdminValidationError(400, 'INVALID_MAX_MICS', 'عدد المايكات يجب أن يكون بين 0 و 10');
    }
    const isTemporary = Boolean(body.isTemporary);
    const isDefault = Boolean(body.isDefault);
    const isFrozen = Boolean(body.isFrozen);
    const color = validateHexColor(body.color, 'لون الغرفة') ?? '#d97706';
    const iconMediaId = await assertTenantMediaExists(
      ctx.scope,
      typeof body.iconMediaId === 'string' ? body.iconMediaId : null
    );

    if (isDefault) {
      await db
        .update(rooms)
        .set({ isDefault: false })
        .where(eq(rooms.tenantId, ctx.tenant.id));
    }

    const created = await ctx.scope.createRoom({
      name,
      description,
      welcomeMessage,
      passwordHash,
      isPasswordProtected,
      minLikes,
      maxUsers,
      voiceEnabled,
      maxMics,
      micMinLikes,
      isTemporary,
      isDefault,
      color,
      createdByMemberId: ctx.actorMemberId,
    });

    if (!created) {
      throw new AdminValidationError(400, 'ROOM_CREATE_FAILED', 'تعذر إنشاء الغرفة');
    }

    let finalRoom = created;
    if (iconMediaId || isFrozen) {
      const updated = await ctx.scope.updateRoom(created.id, {
        iconMediaId,
        isFrozen,
      });
      if (updated) finalRoom = updated;
    }

    if (isDefault) {
      await ctx.scope.updateSettings({ defaultRoomId: finalRoom.id });
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.room.create',
      targetType: 'room',
      targetId: String(finalRoom.id),
      targetLabel: finalRoom.name,
      metadataJson: { maxUsers, isPasswordProtected, isDefault },
    });

    return Response.json(
      { room: sanitizeRoomRow(finalRoom, ctx.tenant.slug, 0) },
      { status: 201 }
    );
  } catch (err) {
    return adminErrorResponse(err);
  }
}
