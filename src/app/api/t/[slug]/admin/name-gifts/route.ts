import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';
import { serializeNameGiftRow } from '@/components/chat/server/chat-helpers';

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
        'رابط الصورة غير صالح (يجب أن يبدأ بـ https://)'
      );
    }

    const sortOrder =
      body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
        ? Math.trunc(Number(body.sortOrder))
        : 100;

    const created = await ctx.scope.createNameGift({
      name,
      mediaId,
      imageUrl: mediaId ? null : rawImageUrl,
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
