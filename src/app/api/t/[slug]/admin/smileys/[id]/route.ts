import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  parsePositiveId,
  stripHtmlTags,
} from '@/components/admin/admin-utils';
import { serializeSmileyRow } from '@/components/chat/server/chat-helpers';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const smileyId = parsePositiveId(id, 'معرف السمايل');
    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};

    if (body.code !== undefined) {
      const code = stripHtmlTags(String(body.code)).replace(/\s+/g, '').trim();
      if (code.length < 1 || code.length > 32) {
        throw new AdminValidationError(400, 'INVALID_CODE', 'اختصار السمايل غير صالح');
      }
      patch.code = code;
    }
    if (body.label !== undefined) {
      patch.label = stripHtmlTags(String(body.label)).trim().slice(0, 80) || 'سمايل';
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
    if (body.category !== undefined && typeof body.category === 'string') {
      patch.category = body.category.trim().slice(0, 32) || 'custom';
    }

    try {
      const updated = await ctx.scope.updateSmiley(smileyId, patch);
      if (!updated) {
        throw new AdminValidationError(404, 'SMILEY_NOT_FOUND', 'السمايل غير موجود');
      }
      return Response.json({
        ok: true,
        smiley: serializeSmileyRow(updated, ctx.tenant.slug),
      });
    } catch (err: unknown) {
      const mysqlCode = (err as { code?: string })?.code;
      if (mysqlCode === 'ER_DUP_ENTRY') {
        throw new AdminValidationError(409, 'DUPLICATE_CODE', 'هذا الاختصار مستخدم بالفعل لسمايل آخر');
      }
      throw err;
    }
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
    const smileyId = parsePositiveId(id, 'معرف السمايل');
    const ok = await ctx.scope.deleteSmiley(smileyId);
    if (!ok) {
      throw new AdminValidationError(404, 'SMILEY_NOT_FOUND', 'السمايل غير موجود');
    }
    return Response.json({ ok: true });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
