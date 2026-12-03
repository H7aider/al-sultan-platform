import { asc, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { banners } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  mediaUrlsFor,
  parseJsonBody,
  sanitizeLinkUrl,
  stripHtmlTags,
} from '@/components/admin/admin-utils';

const ALLOWED_PLACEMENTS = new Set(['login_top', 'chat_top', 'sidebar']);

function parseOptionalDate(raw: unknown, label: string): Date | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) {
    throw new AdminValidationError(400, 'INVALID_DATE', `${label} غير صالح`);
  }
  return d;
}

function serializeBanner(b: typeof banners.$inferSelect, slug: string) {
  const urls = mediaUrlsFor(slug, b.mediaId);
  return {
    id: b.id,
    title: b.title,
    placement: b.placement,
    mediaId: b.mediaId ?? null,
    mediaUrl: urls.publicUrl,
    adminPreviewUrl: urls.adminPreviewUrl,
    linkUrl: b.linkUrl ?? null,
    sortOrder: b.sortOrder,
    isActive: b.isActive,
    startsAt: b.startsAt ? b.startsAt.toISOString() : null,
    endsAt: b.endsAt ? b.endsAt.toISOString() : null,
    createdAt: b.createdAt.toISOString(),
  };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);

    const rows = await db
      .select()
      .from(banners)
      .where(eq(banners.tenantId, ctx.tenant.id))
      .orderBy(asc(banners.sortOrder), desc(banners.id));

    return Response.json({
      banners: rows.map((b) => serializeBanner(b, ctx.tenant.slug)),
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
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const title = typeof body.title === 'string' ? stripHtmlTags(body.title) : '';
    if (title.length < 2 || title.length > 120) {
      throw new AdminValidationError(400, 'INVALID_TITLE', 'عنوان البنر يجب أن يكون بين 2 و 120 حرفاً');
    }

    const placement = typeof body.placement === 'string' ? body.placement.trim() : 'login_top';
    if (!ALLOWED_PLACEMENTS.has(placement)) {
      throw new AdminValidationError(
        400,
        'INVALID_PLACEMENT',
        'موقع البنر غير مدعوم (login_top, chat_top, sidebar)'
      );
    }

    const mediaId = await assertTenantMediaExists(
      ctx.scope,
      typeof body.mediaId === 'string' ? body.mediaId : null
    );
    const linkUrl = sanitizeLinkUrl(body.linkUrl);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.trunc(Number(body.sortOrder)) : 0;
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
    const startsAt = parseOptionalDate(body.startsAt, 'تاريخ بداية البنر');
    const endsAt = parseOptionalDate(body.endsAt, 'تاريخ نهاية البنر');

    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new AdminValidationError(400, 'INVALID_DATE_RANGE', 'تاريخ انتهاء البنر يجب أن يكون بعد تاريخ البداية');
    }

    const now = new Date();
    const [res] = await db.insert(banners).values({
      tenantId: ctx.tenant.id,
      title,
      placement: placement as 'login_top' | 'chat_top' | 'sidebar',
      mediaId,
      linkUrl,
      sortOrder,
      isActive,
      startsAt,
      endsAt,
      createdAt: now,
    });

    const [created] = await db
      .select()
      .from(banners)
      .where(eq(banners.id, Number(res.insertId)))
      .limit(1);

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.banner.create',
      targetType: 'banner',
      targetId: String(created.id),
      targetLabel: created.title,
      metadataJson: { placement, mediaId, isActive },
    });

    return Response.json(
      { banner: serializeBanner(created, ctx.tenant.slug) },
      { status: 201 }
    );
  } catch (err) {
    return adminErrorResponse(err);
  }
}
