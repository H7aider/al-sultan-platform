import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { gifts } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  mediaUrlsFor,
  parseJsonBody,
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

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);

    const rows = await db
      .select()
      .from(gifts)
      .where(eq(gifts.tenantId, ctx.tenant.id))
      .orderBy(asc(gifts.pointsValue), asc(gifts.id));

    return Response.json({
      gifts: rows.map((g) => serializeGift(g, ctx.tenant.slug)),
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
      requiredPermission: 'MANAGE_EVENTS',
    });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const name = typeof body.name === 'string' ? stripHtmlTags(body.name) : '';
    if (name.length < 2 || name.length > 80) {
      throw new AdminValidationError(400, 'INVALID_GIFT_NAME', 'اسم الهدية يجب أن يكون بين 2 و 80 حرفاً');
    }

    const rawIcon =
      typeof body.iconEmoji === 'string'
        ? body.iconEmoji
        : typeof body.icon === 'string'
          ? body.icon
          : '🎁';
    const iconEmoji = stripHtmlTags(rawIcon).slice(0, 32) || '🎁';

    const rawPoints =
      body.pointsValue !== undefined
        ? body.pointsValue
        : body.pointsCost !== undefined
          ? body.pointsCost
          : 10;
    const pointsValue = Number(rawPoints);
    if (!Number.isSafeInteger(pointsValue) || pointsValue < 0 || pointsValue > 1_000_000) {
      throw new AdminValidationError(400, 'INVALID_POINTS_VALUE', 'قيمة نقاط الهدية غير صالحة');
    }

    const mediaId = await assertTenantMediaExists(
      ctx.scope,
      typeof body.mediaId === 'string' ? body.mediaId : null
    );
    const animationStyle =
      typeof body.animationStyle === 'string' && body.animationStyle.trim().length > 0
        ? stripHtmlTags(body.animationStyle).slice(0, 32)
        : 'sparkle';
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;

    const created = await ctx.scope.upsertGift({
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
      action: 'admin.gift.create',
      targetType: 'gift',
      targetId: String(created.id),
      targetLabel: created.name,
      metadataJson: { pointsValue, isActive },
    });

    return Response.json(
      { gift: serializeGift(created, ctx.tenant.slug) },
      { status: 201 }
    );
  } catch (err) {
    return adminErrorResponse(err);
  }
}
