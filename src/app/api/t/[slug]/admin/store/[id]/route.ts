import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const itemId = Number(id);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      throw new AdminValidationError(400, 'INVALID_ID', 'معرف المنتج غير صالح');
    }

    const existing = await ctx.scope.getStoreItemById(itemId);
    if (!existing) {
      throw new AdminValidationError(404, 'NOT_FOUND', 'المنتج غير موجود');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};

    if (typeof body.nameAr === 'string' && body.nameAr.trim()) {
      patch.nameAr = stripHtmlTags(body.nameAr).trim().slice(0, 100);
    }
    if (typeof body.descriptionAr === 'string') {
      patch.descriptionAr = stripHtmlTags(body.descriptionAr).trim().slice(0, 255);
    }
    if (typeof body.iconEmoji === 'string' && body.iconEmoji.trim()) {
      patch.iconEmoji = stripHtmlTags(body.iconEmoji).trim().slice(0, 16);
    }
    if (typeof body.effectValue === 'string' && body.effectValue.trim()) {
      patch.effectValue = stripHtmlTags(body.effectValue).trim().slice(0, 64);
    }
    if (body.pricePoints !== undefined && Number.isFinite(Number(body.pricePoints))) {
      patch.pricePoints = Math.max(
        0,
        Math.min(1_000_000, Math.trunc(Number(body.pricePoints)))
      );
    }
    if (body.durationHours !== undefined && Number.isFinite(Number(body.durationHours))) {
      patch.durationHours = Math.max(
        0,
        Math.min(8760, Math.trunc(Number(body.durationHours)))
      );
    }
    if (body.isActive !== undefined) {
      patch.isActive = Boolean(body.isActive);
    }
    if (body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))) {
      patch.sortOrder = Math.trunc(Number(body.sortOrder));
    }

    const updated = await ctx.scope.updateStoreItem(itemId, patch);
    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'update_store_item',
      targetType: 'store_item',
      targetId: String(itemId),
      targetLabel: updated?.nameAr ?? existing.nameAr,
    });

    return Response.json({ ok: true, item: updated });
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
    const ctx = await requireTenantAdminAuth(req, slug);
    const itemId = Number(id);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      throw new AdminValidationError(400, 'INVALID_ID', 'معرف المنتج غير صالح');
    }

    const ok = await ctx.scope.deleteStoreItem(itemId);
    if (!ok) {
      throw new AdminValidationError(404, 'NOT_FOUND', 'المنتج غير موجود');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'delete_store_item',
      targetType: 'store_item',
      targetId: String(itemId),
    });

    return Response.json({ ok: true });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
