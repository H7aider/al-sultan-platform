import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';
import { serializeSmileyRow } from '@/components/chat/server/chat-helpers';

function isValidImageUrl(raw: string): boolean {
  const s = raw.trim();
  if (s.startsWith('/smileys/')) return true;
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
    const rows = await ctx.scope.listSmileys(false);
    return Response.json({
      smileys: rows.map((r) => serializeSmileyRow(r, ctx.tenant.slug)),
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

    if (body.action === 'restore_defaults') {
      const restored = await ctx.scope.restoreDefaultSmileys();
      const rows = await ctx.scope.listSmileys(false);
      return Response.json({
        ok: true,
        restored,
        smileys: rows.map((r) => serializeSmileyRow(r, ctx.tenant.slug)),
      });
    }

    const code = stripHtmlTags(String(body.code ?? '')).replace(/\s+/g, '').trim();
    const label = stripHtmlTags(String(body.label ?? '')).trim() || code;
    if (code.length < 1 || code.length > 32) {
      throw new AdminValidationError(400, 'INVALID_CODE', 'اختصار السمايل يجب أن يكون بين 1 و 32 حرفاً بدون مسافات (مثل: ف1)');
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
        'يرجى رفع صورة/GIF للسمايل أو إدخال رابط مباشر صالح'
      );
    }
    if (rawImageUrl && !isValidImageUrl(rawImageUrl)) {
      throw new AdminValidationError(400, 'INVALID_URL', 'رابط صورة السمايل غير صالح (يجب أن يبدأ بـ https://)');
    }

    const category =
      typeof body.category === 'string' && body.category.trim()
        ? body.category.trim().slice(0, 32)
        : 'custom';
    const sortOrder =
      body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
        ? Math.trunc(Number(body.sortOrder))
        : 100;

    try {
      const created = await ctx.scope.createSmiley({
        code,
        label,
        mediaId,
        imageUrl: mediaId ? null : rawImageUrl,
        category,
        sortOrder,
      });
      if (!created) {
        throw new AdminValidationError(400, 'CREATE_FAILED', 'تعذر إضافة السمايل');
      }
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: 'create_smiley',
        targetType: 'smiley',
        targetId: String(created.id),
        targetLabel: code,
      });
      return Response.json(
        { ok: true, smiley: serializeSmileyRow(created, ctx.tenant.slug) },
        { status: 201 }
      );
    } catch (err: unknown) {
      const mysqlCode = (err as { code?: string })?.code;
      if (mysqlCode === 'ER_DUP_ENTRY') {
        throw new AdminValidationError(409, 'DUPLICATE_CODE', `الاختصار "${code}" مستخدم مسبقاً لسمايل آخر`);
      }
      throw err;
    }
  } catch (err) {
    return adminErrorResponse(err);
  }
}
