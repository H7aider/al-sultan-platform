import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { gifts } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  mediaUrlsFor,
  parseJsonBody,
  parsePositiveId,
  stripHtmlTags,
} from '@/components/admin/admin-utils';

function serializeGift(g: typeof gifts.$inferSelect, slug: string) {
  const urls = mediaUrlsFor(slug, g.mediaId);
  return {
    id: g.id,
    name: g.name,
    iconEmoji: g.iconEmoji,
    mediaId: g.mediaId ?? null,
    mediaUrl: urls.publicUrl,
    adminPreviewUrl: urls.adminPreviewUrl,
    pointsValue: g.pointsValue,
    animationStyle: g.animationStyle,
    isActive: g.isActive,
    createdAt: g.createdAt.toISOString(),
  };
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; giftId: string }> }
) {
  try {
    const { slug, giftId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'MANAGE_EVENTS',
    });
    const id = parsePositiveId(giftId, 'معرف الهدية');

    const [existing] = await db
      .select()
      .from(gifts)
      .where(and(eq(gifts.tenantId, ctx.tenant.id), eq(gifts.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'GIFT_NOT_FOUND', 'الهدية غير موجودة');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const name =
      body.name !== undefined ? stripHtmlTags(String(body.name)) : existing.name;
    if (name.length < 2 || name.length > 80) {
      throw new AdminValidationError(400, 'INVALID_GIFT_NAME', 'اسم الهدية يجب أن يكون بين 2 و 80 حرفاً');
    }

    const rawIcon =
      body.iconEmoji !== undefined
        ? String(body.iconEmoji)
        : body.icon !== undefined
          ? String(body.icon)
          : existing.iconEmoji;
    const iconEmoji = stripHtmlTags(rawIcon).slice(0, 32) || existing.iconEmoji;

    const rawPoints =
      body.pointsValue !== undefined
        ? body.pointsValue
        : body.pointsCost !== undefined
          ? body.pointsCost
          : existing.pointsValue;
    const pointsValue = Number(rawPoints);
    if (!Number.isSafeInteger(pointsValue) || pointsValue < 0 || pointsValue > 1_000_000) {
      throw new AdminValidationError(400, 'INVALID_POINTS_VALUE', 'قيمة نقاط الهدية غير صالحة');
    }

    const mediaId =
      body.mediaId !== undefined
        ? await assertTenantMediaExists(
            ctx.scope,
            typeof body.mediaId === 'string' ? body.mediaId : null
          )
        : existing.mediaId;

    const animationStyle =
      typeof body.animationStyle === 'string' && body.animationStyle.trim().length > 0
        ? stripHtmlTags(body.animationStyle).slice(0, 32)
        : existing.animationStyle;
    const isActive =
      typeof body.isActive === 'boolean' ? body.isActive : existing.isActive;

    const updated = await ctx.scope.upsertGift({
      id: existing.id,
      name,
      iconEmoji,
      mediaId,
      pointsValue,
      animationStyle,
      isActive,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.gift.update',
      targetType: 'gift',
      targetId: String(id),
      targetLabel: updated.name,
      metadataJson: { pointsValue, isActive },
    });

    return Response.json({ gift: serializeGift(updated, ctx.tenant.slug) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; giftId: string }> }
) {
  try {
    const { slug, giftId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'MANAGE_EVENTS',
    });
    const id = parsePositiveId(giftId, 'معرف الهدية');

    const [existing] = await db
      .select()
      .from(gifts)
      .where(and(eq(gifts.tenantId, ctx.tenant.id), eq(gifts.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'GIFT_NOT_FOUND', 'الهدية غير موجودة');
    }

    await db
      .delete(gifts)
      .where(and(eq(gifts.tenantId, ctx.tenant.id), eq(gifts.id, id)));

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.gift.delete',
      targetType: 'gift',
      targetId: String(id),
      targetLabel: existing.name,
    });

    return Response.json({ deleted: true, id });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
