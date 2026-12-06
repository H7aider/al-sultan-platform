import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { rooms } from '@/db/schema';
import { hashPassword } from '@/lib/auth';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  parsePositiveId,
  sanitizeRoomRow,
  stripHtmlTags,
  validateHexColor,
} from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; roomId: string }> }
) {
  try {
    const { slug, roomId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(roomId, 'معرف الغرفة');
    const room = await ctx.scope.getRoomById(id);
    if (!room) {
      throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'الغرفة غير موجودة');
    }
    return Response.json({ room: sanitizeRoomRow(room, ctx.tenant.slug, 0) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; roomId: string }> }
) {
  try {
    const { slug, roomId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'MANAGE_ROOMS',
    });
    const id = parsePositiveId(roomId, 'معرف الغرفة');
    const existing = await ctx.scope.getRoomById(id);
    if (!existing) {
      throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'الغرفة غير موجودة');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = stripHtmlTags(String(body.name));
      if (name.length < 2 || name.length > 100) {
        throw new AdminValidationError(400, 'INVALID_ROOM_NAME', 'اسم الغرفة يجب أن يكون بين 2 و 100 حرف');
      }
      patch.name = name;
    }

    if (body.description !== undefined) {
      patch.description =
        body.description === null ? null : stripHtmlTags(String(body.description)).slice(0, 255) || null;
    }
    if (body.welcomeMessage !== undefined) {
      patch.welcomeMessage =
        body.welcomeMessage === null
          ? null
          : stripHtmlTags(String(body.welcomeMessage)).slice(0, 1000) || null;
    }

    if (typeof body.password === 'string') {
      const trimmed = body.password.trim();
      if (trimmed.length > 0) {
        patch.passwordHash = await hashPassword(trimmed);
        patch.isPasswordProtected = true;
      } else {
        patch.passwordHash = null;
        patch.isPasswordProtected = false;
      }
    } else if (body.isPasswordProtected === false) {
      patch.passwordHash = null;
      patch.isPasswordProtected = false;
    }

    if (body.minLikes !== undefined) {
      const ml = Number(body.minLikes);
      if (!Number.isSafeInteger(ml) || ml < 0 || ml > 100000) {
        throw new AdminValidationError(400, 'INVALID_MIN_LIKES', 'حد اللايكات غير صالح');
      }
      patch.minLikes = ml;
    }

    if (body.maxUsers !== undefined) {
      const mu = Number(body.maxUsers);
      if (!Number.isSafeInteger(mu) || mu < 2 || mu > 500) {
        throw new AdminValidationError(400, 'INVALID_MAX_USERS', 'سعة الغرفة يجب أن تكون بين 2 و 500 عضو');
      }
      patch.maxUsers = mu;
    }

    if (body.micMinLikes !== undefined) {
      const mml = Number(body.micMinLikes);
      if (!Number.isSafeInteger(mml) || mml < 0 || mml > 100000) {
        throw new AdminValidationError(400, 'INVALID_MIC_MIN_LIKES', 'حد لايكات المايك غير صالح');
      }
      patch.micMinLikes = mml;
    }

    if (typeof body.voiceEnabled === 'boolean') patch.voiceEnabled = body.voiceEnabled;
    if (body.maxMics !== undefined) {
      const mm = Number(body.maxMics);
      if (!Number.isSafeInteger(mm) || mm < 0 || mm > 10) {
        throw new AdminValidationError(400, 'INVALID_MAX_MICS', 'عدد المايكات يجب أن يكون بين 0 و 10');
      }
      patch.maxMics = mm;
    }
    if (typeof body.isFrozen === 'boolean') patch.isFrozen = body.isFrozen;
    if (typeof body.isTemporary === 'boolean') patch.isTemporary = body.isTemporary;
    if (body.color !== undefined) {
      patch.color = validateHexColor(body.color, 'لون الغرفة') ?? existing.color;
    }
    if (body.iconMediaId !== undefined) {
      patch.iconMediaId = await assertTenantMediaExists(
        ctx.scope,
        typeof body.iconMediaId === 'string' ? body.iconMediaId : null
      );
    }

    if (body.isDefault === true) {
      await db
        .update(rooms)
        .set({ isDefault: false })
        .where(eq(rooms.tenantId, ctx.tenant.id));
      patch.isDefault = true;
      await ctx.scope.updateSettings({ defaultRoomId: id });
    } else if (body.isDefault === false && existing.isDefault) {
      throw new AdminValidationError(
        400,
        'DEFAULT_ROOM_REQUIRED',
        'يجب تعيين غرفة افتراضية أخرى قبل إلغاء الافتراضية عن هذه الغرفة'
      );
    }

    const updated = await ctx.scope.updateRoom(id, patch);
    if (!updated) {
      throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'تعذر تحديث الغرفة');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.room.update',
      targetType: 'room',
      targetId: String(id),
      targetLabel: updated.name,
      metadataJson: { updatedKeys: Object.keys(patch) },
    });

    return Response.json({ room: sanitizeRoomRow(updated, ctx.tenant.slug, 0) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; roomId: string }> }
) {
  try {
    const { slug, roomId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'MANAGE_ROOMS',
    });
    const id = parsePositiveId(roomId, 'معرف الغرفة');

    const existing = await ctx.scope.getRoomById(id);
    if (!existing) {
      throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'الغرفة غير موجودة');
    }
    if (existing.isDefault) {
      throw new AdminValidationError(
        400,
        'CANNOT_DELETE_DEFAULT_ROOM',
        'لا يمكن حذف الغرفة الافتراضية للشات'
      );
    }

    const deleted = await ctx.scope.deleteRoom(id);
    if (!deleted) {
      throw new AdminValidationError(400, 'ROOM_DELETE_FAILED', 'تعذر حذف الغرفة');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.room.delete',
      targetType: 'room',
      targetId: String(id),
      targetLabel: existing.name,
    });

    return Response.json({ deleted: true, id });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
