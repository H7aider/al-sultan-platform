import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { banners } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  mediaUrlsFor,
  parseJsonBody,
  parsePositiveId,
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
  context: { params: Promise<{ slug: string; bannerId: string }> }
) {
  try {
    const { slug, bannerId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(bannerId, 'معرف البنر');

    const [banner] = await db
      .select()
      .from(banners)
      .where(and(eq(banners.tenantId, ctx.tenant.id), eq(banners.id, id)))
      .limit(1);

    if (!banner) {
      throw new AdminValidationError(404, 'BANNER_NOT_FOUND', 'البنر غير موجود');
    }

    return Response.json({ banner: serializeBanner(banner, ctx.tenant.slug) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; bannerId: string }> }
) {
  try {
    const { slug, bannerId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const id = parsePositiveId(bannerId, 'معرف البنر');

    const [existing] = await db
      .select()
      .from(banners)
      .where(and(eq(banners.tenantId, ctx.tenant.id), eq(banners.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'BANNER_NOT_FOUND', 'البنر غير موجود');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const title =
      body.title !== undefined
        ? stripHtmlTags(String(body.title))
        : existing.title;
    if (title.length < 2 || title.length > 120) {
      throw new AdminValidationError(400, 'INVALID_TITLE', 'عنوان البنر يجب أن يكون بين 2 و 120 حرفاً');
    }

    const placement =
      body.placement !== undefined
        ? String(body.placement).trim()
        : existing.placement;
    if (!ALLOWED_PLACEMENTS.has(placement)) {
      throw new AdminValidationError(400, 'INVALID_PLACEMENT', 'موقع البنر غير مدعوم');
    }

    const mediaId =
      body.mediaId !== undefined
        ? await assertTenantMediaExists(
            ctx.scope,
            typeof body.mediaId === 'string' ? body.mediaId : null
          )
        : existing.mediaId;

    const linkUrl =
      body.linkUrl !== undefined ? sanitizeLinkUrl(body.linkUrl) : existing.linkUrl;
    const sortOrder =
      body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
        ? Math.trunc(Number(body.sortOrder))
        : existing.sortOrder;
    const isActive =
      typeof body.isActive === 'boolean' ? body.isActive : existing.isActive;
    const startsAt =
      body.startsAt !== undefined
        ? parseOptionalDate(body.startsAt, 'تاريخ بداية البنر')
        : existing.startsAt;
    const endsAt =
      body.endsAt !== undefined
        ? parseOptionalDate(body.endsAt, 'تاريخ نهاية البنر')
        : existing.endsAt;

    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new AdminValidationError(400, 'INVALID_DATE_RANGE', 'تاريخ انتهاء البنر يجب أن يكون بعد تاريخ البداية');
    }

    await db
      .update(banners)
      .set({
        title,
        placement: placement as 'login_top' | 'chat_top' | 'sidebar',
        mediaId,
        linkUrl,
        sortOrder,
        isActive,
        startsAt,
        endsAt,
      })
      .where(and(eq(banners.tenantId, ctx.tenant.id), eq(banners.id, id)));

    const [updated] = await db
      .select()
      .from(banners)
      .where(and(eq(banners.tenantId, ctx.tenant.id), eq(banners.id, id)))
      .limit(1);

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.banner.update',
      targetType: 'banner',
      targetId: String(id),
      targetLabel: updated.title,
      metadataJson: { placement, isActive },
    });

    return Response.json({ banner: serializeBanner(updated, ctx.tenant.slug) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; bannerId: string }> }
) {
  try {
    const { slug, bannerId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const id = parsePositiveId(bannerId, 'معرف البنر');

    const [existing] = await db
      .select()
      .from(banners)
      .where(and(eq(banners.tenantId, ctx.tenant.id), eq(banners.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'BANNER_NOT_FOUND', 'البنر غير موجود');
    }

    const deleted = await ctx.scope.deleteBanner(id);
    if (!deleted) {
      throw new AdminValidationError(404, 'BANNER_NOT_FOUND', 'البنر غير موجود');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.banner.delete',
      targetType: 'banner',
      targetId: String(id),
      targetLabel: existing.title,
    });

    return Response.json({ deleted: true, id });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
