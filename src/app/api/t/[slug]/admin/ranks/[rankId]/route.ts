import {
  ALL_PERMISSION_KEYS,
  ALL_PERMISSIONS_MASK,
  decodePermissions,
  encodePermissions,
  parsePermissionsMask,
  PERMISSIONS,
  serializePermissionsMask,
  type PermissionKey,
} from '@/lib/permissions';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  parseJsonBody,
  parsePositiveId,
  serializeRankRow,
  validateHexColor,
} from '@/components/admin/admin-utils';

const SYSTEM_RANK_KEYS = new Set([
  'owner',
  'super',
  'moderator',
  'vip',
  'member',
  'visitor',
]);

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; rankId: string }> }
) {
  try {
    const { slug, rankId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(rankId, 'معرف الرتبة');
    const rank = await ctx.scope.getRankById(id);
    if (!rank) {
      throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'الرتبة غير موجودة');
    }
    return Response.json({ rank: serializeRankRow(rank, ctx.tenant.slug) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; rankId: string }> }
) {
  try {
    const { slug, rankId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'CHANGE_RANK',
    });
    const id = parsePositiveId(rankId, 'معرف الرتبة');
    const existing = await ctx.scope.getRankById(id);
    if (!existing) {
      throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'الرتبة غير موجودة');
    }

    const isFullOwnerOrSuper =
      ctx.platformRole === 'super_admin' ||
      ctx.roleKey === 'owner' ||
      ctx.rankWeight >= 100;
    const isProtectedSystem = existing.isSystem || SYSTEM_RANK_KEYS.has(existing.keyName);
    if (!isFullOwnerOrSuper && isProtectedSystem) {
      throw new AdminValidationError(
        403,
        'PROTECTED_SYSTEM_RANK',
        'لا يمكن تعديل رتب النظام الأساسية إلا من صاحب الشات أو المدير الأعلى'
      );
    }
    if (!isFullOwnerOrSuper && existing.weight >= ctx.rankWeight) {
      throw new AdminValidationError(403, 'RANK_ESCALATION_DENIED', 'لا يمكنك تعديل رتبة تساوي أو تفوق رتبتك');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const nameAr =
      typeof body.nameAr === 'string' && body.nameAr.trim().length > 0
        ? body.nameAr.trim().slice(0, 80)
        : existing.nameAr;

    let weight = existing.weight;
    if (body.weight !== undefined) {
      const nextWeight = Number(body.weight);
      if (!Number.isSafeInteger(nextWeight) || nextWeight < 0 || nextWeight > 999999) {
        throw new AdminValidationError(400, 'INVALID_RANK_WEIGHT', 'وزن الرتبة يجب أن يكون عدداً صحيحاً بين 0 و 999999');
      }
      if (existing.keyName === 'owner' && nextWeight < 100) {
        throw new AdminValidationError(403, 'PROTECTED_SYSTEM_RANK', 'لا يمكن تخفيض وزن رتبة صاحب الشات عن 100');
      }
      if ((existing.keyName === 'visitor' || existing.keyName === 'member') && nextWeight >= 50) {
        throw new AdminValidationError(
          403,
          'PROTECTED_SYSTEM_RANK',
          'لا يمكن رفع وزن رتبة الزائر أو العضو العادي إلى مستوى الإشراف'
        );
      }
      if (!isFullOwnerOrSuper && nextWeight >= ctx.rankWeight) {
        throw new AdminValidationError(403, 'RANK_ESCALATION_DENIED', 'لا يمكنك رفع وزن الرتبة فوق أو مساوياً لرتبتك');
      }
      weight = nextWeight;
    }

    const color = validateHexColor(body.color, 'لون الرتبة') ?? existing.color;
    const badgeIcon =
      typeof body.badgeIcon === 'string' && body.badgeIcon.trim().length > 0
        ? body.badgeIcon.trim().slice(0, 32)
        : existing.badgeIcon;

    const bannerMediaId =
      body.bannerMediaId !== undefined
        ? await assertTenantMediaExists(
            ctx.scope,
            typeof body.bannerMediaId === 'string' ? body.bannerMediaId : null
          )
        : existing.bannerMediaId;

    let mask = parsePermissionsMask(existing.permissionsMask);
    if (Array.isArray(body.permissions)) {
      const validSet = new Set<string>(ALL_PERMISSION_KEYS);
      const keys: PermissionKey[] = [];
      for (const item of body.permissions) {
        if (typeof item !== 'string' || !validSet.has(item)) {
          throw new AdminValidationError(400, 'INVALID_PERMISSION', `صلاحية غير صالحة: ${String(item)}`);
        }
        keys.push(item as PermissionKey);
      }
      mask = encodePermissions(keys);
    } else if (body.permissionsMask !== undefined) {
      mask = parsePermissionsMask(
        typeof body.permissionsMask === 'string' || typeof body.permissionsMask === 'number'
          ? body.permissionsMask
          : existing.permissionsMask
      );
    }

    if (!isFullOwnerOrSuper && (mask & ~ctx.permissionsMask) !== 0n) {
      throw new AdminValidationError(
        403,
        'PERMISSION_ESCALATION_DENIED',
        'لا يمكنك منح أو تعديل رتبة بصلاحيات لا تملكها'
      );
    }

    mask &= ALL_PERMISSIONS_MASK;

    if (
      (existing.keyName === 'visitor' || existing.keyName === 'member') &&
      (mask & (PERMISSIONS.ADMIN_PANEL | PERMISSIONS.CHANGE_RANK)) !== 0n
    ) {
      throw new AdminValidationError(
        403,
        'PROTECTED_SYSTEM_RANK',
        'لا يمكن منح صلاحيات الإدارة أو تغيير الرتب لرتبة الزائر أو العضو العادي'
      );
    }

    if (existing.keyName === 'owner') {
      mask |= PERMISSIONS.ADMIN_PANEL | PERMISSIONS.CHANGE_RANK;
    }

    const updated = await ctx.scope.upsertRank({
      id: existing.id,
      keyName: existing.keyName,
      nameAr,
      weight,
      color,
      badgeIcon,
      bannerMediaId,
      permissionsMask: serializePermissionsMask(mask),
      permissionsJson: decodePermissions(mask),
    });

    if (!updated) {
      throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'تعذر تحديث الرتبة');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.rank.update',
      targetType: 'rank',
      targetId: String(updated.id),
      targetLabel: updated.nameAr,
      metadataJson: {
        keyName: updated.keyName,
        weight: updated.weight,
        bannerMediaId: updated.bannerMediaId,
        permissionsCount: decodePermissions(mask).length,
      },
    });

    return Response.json({ rank: serializeRankRow(updated, ctx.tenant.slug) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; rankId: string }> }
) {
  try {
    const { slug, rankId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'CHANGE_RANK',
    });
    const id = parsePositiveId(rankId, 'معرف الرتبة');
    const existing = await ctx.scope.getRankById(id);
    if (!existing) {
      throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'الرتبة غير موجودة');
    }

    const isFullOwnerOrSuper = ctx.platformRole === 'super_admin' || ctx.rankWeight >= 100;
    if (existing.isSystem || SYSTEM_RANK_KEYS.has(existing.keyName)) {
      throw new AdminValidationError(403, 'PROTECTED_SYSTEM_RANK', 'لا يمكن حذف الرتب الأساسية للنظام');
    }
    if (!isFullOwnerOrSuper && existing.weight >= ctx.rankWeight) {
      throw new AdminValidationError(403, 'RANK_ESCALATION_DENIED', 'لا يمكنك حذف رتبة تساوي أو تفوق رتبتك');
    }

    const deleted = await ctx.scope.deleteRank(id);
    if (!deleted) {
      throw new AdminValidationError(404, 'RANK_NOT_FOUND', 'الرتبة غير موجودة');
    }

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.rank.delete',
      targetType: 'rank',
      targetId: String(id),
      targetLabel: existing.nameAr,
      metadataJson: { keyName: existing.keyName },
    });

    return Response.json({ deleted: true, id });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
