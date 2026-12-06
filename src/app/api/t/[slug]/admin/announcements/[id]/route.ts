import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  parsePositiveId,
  stripHtmlTags,
  validateHexColor,
} from '@/components/admin/admin-utils';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'SEND_ANNOUNCEMENT',
    });
    const annId = parsePositiveId(id, 'معرف الإعلان');
    const existing = await ctx.scope.getScheduledAnnouncementById(annId);
    if (!existing) {
      throw new AdminValidationError(404, 'ANNOUNCEMENT_NOT_FOUND', 'الإعلان غير موجود');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};

    if (body.title !== undefined) {
      const title = stripHtmlTags(String(body.title)).trim();
      if (title.length < 1 || title.length > 100) {
        throw new AdminValidationError(400, 'INVALID_TITLE', 'عنوان الإعلان غير صالح');
      }
      patch.title = title;
    }
    if (body.content !== undefined) {
      const content = stripHtmlTags(String(body.content)).trim();
      if (content.length < 2 || content.length > 1200) {
        throw new AdminValidationError(400, 'INVALID_CONTENT', 'نص الإعلان غير صالح');
      }
      patch.content = content;
    }
    if (body.titleColor !== undefined) {
      patch.titleColor = validateHexColor(body.titleColor, 'لون العنوان') ?? existing.titleColor;
    }
    if (body.textColor !== undefined) {
      patch.textColor = validateHexColor(body.textColor, 'لون النص') ?? existing.textColor;
    }
    if (body.bgColor !== undefined) {
      patch.bgColor = validateHexColor(body.bgColor, 'لون الخلفية') ?? existing.bgColor;
    }
    if (body.avatarMediaId !== undefined) {
      patch.avatarMediaId = await assertTenantMediaExists(
        ctx.scope,
        typeof body.avatarMediaId === 'string' && body.avatarMediaId.trim()
          ? body.avatarMediaId.trim()
          : null
      );
    }
    if (body.roomId !== undefined) {
      if (body.roomId === null || body.roomId === '' || Number(body.roomId) === 0) {
        patch.roomId = null;
      } else {
        const rid = Number(body.roomId);
        const r = await ctx.scope.getRoomById(rid);
        if (!r) {
          throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'الغرفة غير موجودة');
        }
        patch.roomId = r.id;
      }
    }
    if (body.intervalMinutes !== undefined) {
      const iv = Number(body.intervalMinutes);
      if (!Number.isFinite(iv) || iv < 1 || iv > 1440) {
        throw new AdminValidationError(400, 'INVALID_INTERVAL', 'الفترة الزمنية يجب أن تكون بين 1 و 1440 دقيقة');
      }
      patch.intervalMinutes = Math.trunc(iv);
    }
    if (typeof body.isActive === 'boolean') {
      patch.isActive = body.isActive;
    }

    const updated = await ctx.scope.updateScheduledAnnouncement(annId, patch);
    return Response.json({ ok: true, announcement: updated });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'SEND_ANNOUNCEMENT',
    });
    const annId = parsePositiveId(id, 'معرف الإعلان');
    const ann = await ctx.scope.getScheduledAnnouncementById(annId);
    if (!ann) {
      throw new AdminValidationError(404, 'ANNOUNCEMENT_NOT_FOUND', 'الإعلان غير موجود');
    }

    const allRooms = await ctx.scope.listRooms();
    const targetRoomIds = ann.roomId ? [ann.roomId] : allRooms.map((r) => r.id);
    for (const rid of targetRoomIds) {
      await ctx.scope.insertMessage({
        roomId: rid,
        senderMemberId: ctx.actorMemberId ?? 0,
        senderNickSnapshot: ann.title,
        senderRankSnapshot: 'إعلان',
        senderColorSnapshot: ann.titleColor,
        kind: 'announcement',
        content: ann.content,
        metadataJson: {
          title: ann.title,
          titleColor: ann.titleColor,
          textColor: ann.textColor,
          bgColor: ann.bgColor,
          avatarMediaId: ann.avatarMediaId ?? ctx.tenant.logoMediaId ?? null,
          isPeriodic: true,
          announcementId: ann.id,
        },
      });
    }
    await ctx.scope.updateScheduledAnnouncement(ann.id, { lastSentAt: new Date() });
    return Response.json({ ok: true, broadcastRooms: targetRoomIds.length });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'SEND_ANNOUNCEMENT',
    });
    const annId = parsePositiveId(id, 'معرف الإعلان');
    const ok = await ctx.scope.deleteScheduledAnnouncement(annId);
    if (!ok) {
      throw new AdminValidationError(404, 'ANNOUNCEMENT_NOT_FOUND', 'الإعلان غير موجود');
    }
    return Response.json({ ok: true });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
