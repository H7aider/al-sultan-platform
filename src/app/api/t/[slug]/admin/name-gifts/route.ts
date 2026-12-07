import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';
import { serializeNameGiftRow } from '@/components/chat/server/chat-helpers';
import { normalizeNameGiftCategory } from '@/lib/default-name-gifts';

function isValidImageUrl(raw: string): boolean {
  const s = raw.trim();
  if (s.startsWith('/')) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const rows = await ctx.scope.listNameGifts(false);
    return Response.json({
      nameGifts: rows.map((r) => serializeNameGiftRow(r, ctx.tenant.slug)),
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
    const ctx = await requireTenantAdminAuth(req, slug);
    const body = await parseJsonBody<Record<string, unknown>>(req);

    // 1. Restore default 20 luxury animated Name Gifts pack
    if (body.action === 'restore_defaults') {
      const restoredCount = await ctx.scope.restoreDefaultNameGifts();
      const rows = await ctx.scope.listNameGifts(false);
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: 'restore_default_name_gifts',
        targetType: 'name_gift',
        targetId: String(ctx.tenant.id),
        metadataJson: { restoredCount },
      });
      return Response.json({
        ok: true,
        restoredCount,
        nameGifts: rows.map((r) => serializeNameGiftRow(r, ctx.tenant.slug)),
      });
    }

    // 2. Bulk create multiple uploaded Name Gifts at once
    if (Array.isArray(body.bulkItems) && body.bulkItems.length > 0) {
      const createdList = [];
      for (const rawItem of body.bulkItems.slice(0, 25)) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const item = rawItem as Record<string, unknown>;
        const itemName = stripHtmlTags(String(item.name ?? '')).trim().slice(0, 80);
        const rawMid =
          typeof item.mediaId === 'string' && item.mediaId.trim() ? item.mediaId.trim() : null;
        if (!itemName || !rawMid) continue;
        const mid = await assertTenantMediaExists(ctx.scope, rawMid);
        if (!mid) continue;
        const created = await ctx.scope.createNameGift({
          name: itemName,
          mediaId: mid,
          imageUrl: null,
          category: normalizeNameGiftCategory(item.category),
          pricePoints: Math.max(0, Math.min(100_000, Math.trunc(Number(item.pricePoints ?? 0) || 0))),
          sortOrder: 100,
        });
        if (created) createdList.push(serializeNameGiftRow(created, ctx.tenant.slug));
      }
      return Response.json({ ok: true, createdCount: createdList.length, created: createdList }, { status: 201 });
    }

    // 3. Single Name Gift creation
    const name = stripHtmlTags(String(body.name ?? '')).trim();
    if (name.length < 1 || name.length > 80) {
      throw new AdminValidationError(
        400,
        'INVALID_NAME',
        'اسم هدية الاسم يجب أن يكون بين حرف و 80 حرفاً (مثل: تاج ملكي متحرك)'
      );
    }

    const rawMediaId =
      typeof body.mediaId === 'string' && body.mediaId.trim() ? body.mediaId.trim() : null;
    const mediaId = await assertTenantMediaExists(ctx.scope, rawMediaId);

    const rawImageUrl =
      typeof body.imageUrl === 'string' && body.imageUrl.trim() ? body.imageUrl.trim() : null;
    if (!mediaId && !rawImageUrl) {
      throw new AdminValidationError(
        400,
        'MISSING_IMAGE',
        'يرجى رفع صورة/GIF لهدية الاسم أو إدخال رابط مباشر صالح'
      );
    }
    if (rawImageUrl && !isValidImageUrl(rawImageUrl)) {
      throw new AdminValidationError(
        400,
        'INVALID_URL',
        'رابط الصورة غير صالح (يجب أن يبدأ بـ https:// أو /)'
      );
    }

    const sortOrder =
      body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
        ? Math.trunc(Number(body.sortOrder))
        : 100;
    const category = normalizeNameGiftCategory(body.category);
    const pricePoints = Math.max(
      0,
      Math.min(100_000, Math.trunc(Number(body.pricePoints ?? 0) || 0))
    );

    const created = await ctx.scope.createNameGift({
      name,
      mediaId,
      imageUrl: mediaId ? null : rawImageUrl,
      category,
      pricePoints,
      sortOrder,
    });
    if (!created) {
      throw new AdminValidationError(400, 'CREATE_FAILED', 'تعذر إضافة هدية الاسم');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'create_name_gift',
      targetType: 'name_gift',
      targetId: String(created.id),
      targetLabel: name,
    });

    return Response.json(
      { ok: true, nameGift: serializeNameGiftRow(created, ctx.tenant.slug) },
      { status: 201 }
    );
  } catch (err) {
    return adminErrorResponse(err);
  }
}
