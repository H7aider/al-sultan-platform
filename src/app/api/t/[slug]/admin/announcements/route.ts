import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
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

    const [items, roomsList] = await Promise.all([
      ctx.scope.listScheduledAnnouncements(),
      ctx.scope.listRooms(),
    ]);

    return Response.json({
      announcements: items.map((a) => ({
        id: a.id,
        title: a.title,
        content: a.content,
        titleColor: a.titleColor,
        textColor: a.textColor,
        bgColor: a.bgColor,
        avatarMediaId: a.avatarMediaId ?? null,
        avatarPreviewUrl: a.avatarMediaId
          ? `/api/t/${ctx.tenant.slug}/media/${a.avatarMediaId}`
          : null,
        roomId: a.roomId ?? null,
        intervalMinutes: a.intervalMinutes,
        isActive: a.isActive,
        lastSentAt: a.lastSentAt ? a.lastSentAt.toISOString() : null,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
      rooms: roomsList.map((r) => ({ id: r.id, name: r.name })),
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
      requiredPermission: 'SEND_ANNOUNCEMENT',
    });

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const title = stripHtmlTags(String(body.title ?? '')).trim();
    const content = stripHtmlTags(String(body.content ?? '')).trim();

    if (title.length < 1 || title.length > 100) {
      throw new AdminValidationError(400, 'INVALID_TITLE', 'عنوان الإعلان يجب أن يكون بين 1 و 100 حرف');
    }
    if (content.length < 2 || content.length > 1200) {
      throw new AdminValidationError(400, 'INVALID_CONTENT', 'نص الإعلان يجب أن يكون بين حرفين و 1200 حرف');
    }

    const titleColor = validateHexColor(body.titleColor, 'لون العنوان') ?? '#dc2626';
    const textColor = validateHexColor(body.textColor, 'لون النص') ?? '#111827';
    const bgColor = validateHexColor(body.bgColor, 'لون الخلفية') ?? '#fffbeb';
    const avatarMediaId = await assertTenantMediaExists(
      ctx.scope,
      typeof body.avatarMediaId === 'string' && body.avatarMediaId.trim()
        ? body.avatarMediaId.trim()
        : null
    );

    const rawRoomId = body.roomId ? Number(body.roomId) : null;
    let roomId: number | null = null;
    if (rawRoomId && Number.isSafeInteger(rawRoomId) && rawRoomId > 0) {
      const r = await ctx.scope.getRoomById(rawRoomId);
      if (!r) {
        throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'الغرفة المحددة غير موجودة');
      }
      roomId = r.id;
    }

    // Immediate one-shot inline broadcast (no schedule row)
    if (body.mode === 'instant') {
      const allRooms = await ctx.scope.listRooms();
      const targetIds = roomId ? [roomId] : allRooms.map((r) => r.id);
      for (const rid of targetIds) {
        await ctx.scope.insertMessage({
          roomId: rid,
          senderMemberId: ctx.actorMemberId ?? 0,
          senderNickSnapshot: title,
          senderRankSnapshot: 'إعلان',
          senderColorSnapshot: titleColor,
          kind: 'announcement',
          content,
          metadataJson: {
            title,
            titleColor,
            textColor,
            bgColor,
            avatarMediaId: avatarMediaId ?? ctx.tenant.logoMediaId ?? null,
            isPeriodic: false,
          },
        });
      }
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: 'instant_announcement',
        targetType: 'announcement',
        targetLabel: title,
        metadataJson: { roomId, roomsCount: targetIds.length },
      });
      return Response.json({ ok: true, broadcastRooms: targetIds.length }, { status: 201 });
    }

    const intervalMinutes = Math.max(
      1,
      Math.min(1440, Math.trunc(Number(body.intervalMinutes ?? 10) || 10))
    );
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;

    const created = await ctx.scope.createScheduledAnnouncement({
      title,
      content,
      titleColor,
      textColor,
      bgColor,
      avatarMediaId,
      roomId,
      intervalMinutes,
      isActive,
      createdByMemberId: ctx.actorMemberId,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'create_scheduled_announcement',
      targetType: 'scheduled_announcement',
      targetId: String(created?.id ?? ''),
      targetLabel: title,
      metadataJson: { intervalMinutes, roomId, isActive },
    });

    return Response.json({ ok: true, announcement: created }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
