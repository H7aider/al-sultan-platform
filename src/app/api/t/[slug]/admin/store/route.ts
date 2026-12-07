import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';
import {
  normalizePointsEconomy,
  type StoreEffectType,
} from '@/lib/points-economy';

const VALID_EFFECT_TYPES = new Set<StoreEffectType>([
  'frame',
  'nick_glow',
  'animated_gradient',
  'royal_entrance',
  'royal_entrance_sound',
  'room_applause',
  'room_ambiance',
  'vip_badge',
  'permission_pass',
  'char_boost',
  'name_gift',
]);

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);

    const [settings, items] = await Promise.all([
      ctx.scope.getSettings(),
      ctx.scope.listStoreItems(false),
    ]);

    return Response.json({
      pointsEconomy: normalizePointsEconomy(settings?.pointsEconomyJson),
      items: items.map((i) => ({
        id: i.id,
        keyName: i.keyName,
        nameAr: i.nameAr,
        descriptionAr: i.descriptionAr,
        iconEmoji: i.iconEmoji,
        effectType: i.effectType,
        effectValue: i.effectValue,
        pricePoints: i.pricePoints,
        durationHours: i.durationHours,
        isActive: i.isActive,
        sortOrder: i.sortOrder,
      })),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const normalized = normalizePointsEconomy(body);
    await ctx.scope.updateSettings({
      pointsEconomyJson: normalized as unknown as Record<string, unknown>,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'update_points_economy',
      targetType: 'store',
      metadataJson: normalized as unknown as Record<string, unknown>,
    });

    return Response.json({ ok: true, pointsEconomy: normalized });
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
      const restored = await ctx.scope.restoreDefaultStoreItems();
      const items = await ctx.scope.listStoreItems(false);
      return Response.json({ ok: true, restored, items });
    }

    const nameAr = stripHtmlTags(String(body.nameAr ?? '')).trim();
    if (nameAr.length < 2 || nameAr.length > 100) {
      throw new AdminValidationError(
        400,
        'INVALID_NAME',
        'اسم المنتج يجب أن يكون بين حرفين و 100 حرف'
      );
    }

    const effectType = String(body.effectType ?? '') as StoreEffectType;
    if (!VALID_EFFECT_TYPES.has(effectType)) {
      throw new AdminValidationError(
        400,
        'INVALID_EFFECT',
        'نوع تأثير المنتج غير صالح'
      );
    }

    const effectValue =
      stripHtmlTags(String(body.effectValue ?? '')).trim() || 'gold';
    const descriptionAr = stripHtmlTags(String(body.descriptionAr ?? '')).trim();
    const iconEmoji = stripHtmlTags(String(body.iconEmoji ?? '✨')).trim() || '✨';
    const pricePoints = Number(body.pricePoints ?? 50);
    const durationHours = Number(body.durationHours ?? 24);
    const sortOrder = Number(body.sortOrder ?? 50);

    const created = await ctx.scope.createStoreItem({
      nameAr,
      descriptionAr,
      iconEmoji,
      effectType,
      effectValue,
      pricePoints: Number.isFinite(pricePoints) ? pricePoints : 50,
      durationHours: Number.isFinite(durationHours) ? durationHours : 24,
      sortOrder: Number.isFinite(sortOrder) ? sortOrder : 50,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
    });

    if (!created) {
      throw new AdminValidationError(400, 'CREATE_FAILED', 'تعذر إضافة المنتج للمتجر');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'create_store_item',
      targetType: 'store_item',
      targetId: String(created.id),
      targetLabel: created.nameAr,
    });

    return Response.json({ ok: true, item: created }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
