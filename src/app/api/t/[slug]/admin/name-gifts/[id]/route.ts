import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  parsePositiveId,
  stripHtmlTags,
} from '@/components/admin/admin-utils';
import { serializeNameGiftRow } from '@/components/chat/server/chat-helpers';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const giftId = parsePositiveId(id, 'معرف هدية الاسم');
    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = stripHtmlTags(String(body.name)).trim().slice(0, 80);
      if (name.length < 1) {
        throw new AdminValidationError(400, 'INVALID_NAME', 'اسم هدية الاسم غير صالح');
      }
      patch.name = name;
    }
    if (typeof body.isActive === 'boolean') {
      patch.isActive = body.isActive;
    }
    if (body.mediaId !== undefined) {
      const mid = await assertTenantMediaExists(
        ctx.scope,
        typeof body.mediaId === 'string' && body.mediaId.trim() ? body.mediaId.trim() : null
      );
      patch.mediaId = mid;
      if (mid) patch.imageUrl = null;
    }
    if (body.imageUrl !== undefined && typeof body.imageUrl === 'string' && body.imageUrl.trim()) {
      patch.imageUrl = body.imageUrl.trim().slice(0, 500);
      patch.mediaId = null;
    }
    if (body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))) {
      patch.sortOrder = Math.trunc(Number(body.sortOrder));
    }
    if (body.category === 'royal' || body.category === 'vip' || body.category === 'classic') {
      patch.category = body.category;
    }
    if (body.pricePoints !== undefined && Number.isFinite(Number(body.pricePoints))) {
      patch.pricePoints = Math.max(0, Math.min(100_000, Math.trunc(Number(body.pricePoints))));
    }

    const updated = await ctx.scope.updateNameGift(giftId, patch);
    if (!updated) {
      throw new AdminValidationError(404, 'NAME_GIFT_NOT_FOUND', 'هدية الاسم غير موجودة');
    }

    return Response.json({
      ok: true,
      nameGift: serializeNameGiftRow(updated, ctx.tenant.slug),
    });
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
    const giftId = parsePositiveId(id, 'معرف هدية الاسم');
    const ok = await ctx.scope.deleteNameGift(giftId);
    if (!ok) {
      throw new AdminValidationError(404, 'NAME_GIFT_NOT_FOUND', 'هدية الاسم غير موجودة');
    }
    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'delete_name_gift',
      targetType: 'name_gift',
      targetId: String(giftId),
    });
    return Response.json({ ok: true });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
