import {
  ALL_PERMISSION_KEYS,
  ALL_PERMISSIONS_MASK,
  decodePermissions,
  encodePermissions,
  parsePermissionsMask,
  serializePermissionsMask,
  type PermissionKey,
} from '@/lib/permissions';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  serializeRankRow,
  validateHexColor,
} from '@/components/admin/admin-utils';
import { PERMISSION_META } from '@/components/admin/types';

const KEY_NAME_RE = /^[a-z][a-z0-9_]{1,48}$/;
const RESERVED_SYSTEM_RANK_KEYS = new Set([
  'owner',
  'super',
  'moderator',
  'vip',
  'member',
  'visitor',
]);

function resolvePermissionsInput(body: Record<string, unknown>): {
  mask: bigint;
  keys: PermissionKey[];
} {
  if (Array.isArray(body.permissions)) {
    const validSet = new Set<string>(ALL_PERMISSION_KEYS);
    const keys: PermissionKey[] = [];
    for (const item of body.permissions) {
      if (typeof item !== 'string' || !validSet.has(item)) {
        throw new AdminValidationError(400, 'INVALID_PERMISSION', `صلاحية غير صالحة: ${String(item)}`);
      }
      keys.push(item as PermissionKey);
    }
    const mask = encodePermissions(keys);
    return { mask, keys: decodePermissions(mask) };
  }
  if (body.permissionsMask !== undefined) {
    const mask = parsePermissionsMask(
      typeof body.permissionsMask === 'string' || typeof body.permissionsMask === 'number'
        ? body.permissionsMask
        : '0'
    );
    return { mask, keys: decodePermissions(mask) };
  }
  return { mask: 0n, keys: [] };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const ranks = await ctx.scope.listRanks();

    return Response.json({
      ranks: ranks.map((r) => serializeRankRow(r, ctx.tenant.slug)),
      permissionCatalog: PERMISSION_META,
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
      requiredPermission: 'CHANGE_RANK',
    });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const rawKeyName = typeof body.keyName === 'string' ? body.keyName.trim().toLowerCase() : '';
    if (!KEY_NAME_RE.test(rawKeyName)) {
      throw new AdminValidationError(
        400,
        'INVALID_RANK_KEY',
        'معرف الرتبة (keyName) يجب أن يبدأ بحرف إنجليزي صغير ويحتوي على أحرف وأرقام و _ فقط'
      );
    }
    if (RESERVED_SYSTEM_RANK_KEYS.has(rawKeyName)) {
      throw new AdminValidationError(403, 'PROTECTED_SYSTEM_RANK', 'لا يمكن إنشاء رتبة بمفتاح محجوز للنظام');
    }

    const nameAr = typeof body.nameAr === 'string' ? body.nameAr.trim() : '';
    if (nameAr.length < 2 || nameAr.length > 80) {
      throw new AdminValidationError(400, 'INVALID_RANK_NAME', 'اسم الرتبة العربي يجب أن يكون بين 2 و 80 حرفاً');
    }

    const weight = Number(body.weight);
    if (!Number.isSafeInteger(weight) || weight < 0 || weight > 999999) {
      throw new AdminValidationError(
        400,
        'INVALID_RANK_WEIGHT',
        'وزن الرتبة يجب أن يكون عدداً صحيحاً غير سالب (بدون حد أقصى 99 — حتى 999999)'
      );
    }

    const isFullOwnerOrSuper =
      ctx.platformRole === 'super_admin' ||
      ctx.roleKey === 'owner' ||
      ctx.rankWeight >= 100;
    if (!isFullOwnerOrSuper && weight >= ctx.rankWeight) {
      throw new AdminValidationError(
        403,
        'RANK_ESCALATION_DENIED',
        'لا يمكنك إنشاء رتبة بوزن يساوي أو يفوق وزن رتبتك الحالية'
      );
    }

    const existing = await ctx.scope.getRankByKey(rawKeyName);
    if (existing) {
      throw new AdminValidationError(409, 'DUPLICATE_RANK_KEY', 'يوجد رتبة بنفس المعرف الإنجليزي مسبقاً');
    }

    const color = validateHexColor(body.color, 'لون الرتبة') ?? '#38bdf8';
    const badgeIcon =
      typeof body.badgeIcon === 'string' && body.badgeIcon.trim().length > 0
        ? body.badgeIcon.trim().slice(0, 32)
        : 'award';

    const bannerMediaId =
      body.bannerMediaId !== undefined
        ? await assertTenantMediaExists(
            ctx.scope,
            typeof body.bannerMediaId === 'string' ? body.bannerMediaId : null
          )
        : null;

    const { mask: rawMask, keys } = resolvePermissionsInput(body);
    if (!isFullOwnerOrSuper && (rawMask & ~ctx.permissionsMask) !== 0n) {
      throw new AdminValidationError(
        403,
        'PERMISSION_ESCALATION_DENIED',
        'لا يمكنك إنشاء رتبة بصلاحيات لا تملكها'
      );
    }
    const mask = rawMask & ALL_PERMISSIONS_MASK;
    const created = await ctx.scope.upsertRank({
      keyName: rawKeyName,
      nameAr,
      weight,
      color,
      badgeIcon,
      bannerMediaId,
      permissionsMask: serializePermissionsMask(mask),
      permissionsJson: keys,
      isSystem: false,
    });

    if (!created) {
      throw new AdminValidationError(400, 'RANK_CREATE_FAILED', 'تعذر إنشاء الرتبة');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.rank.create',
      targetType: 'rank',
      targetId: String(created.id),
      targetLabel: created.nameAr,
      metadataJson: {
        keyName: created.keyName,
        weight: created.weight,
        bannerMediaId: created.bannerMediaId,
        permissionsCount: keys.length,
      },
    });

    return Response.json({ rank: serializeRankRow(created, ctx.tenant.slug) }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
