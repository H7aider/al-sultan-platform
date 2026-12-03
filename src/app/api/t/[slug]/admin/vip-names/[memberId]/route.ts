import { canActOnTarget, parsePermissionsMask } from '@/lib/permissions';
import { requireTenantAdminAuth, resolveTargetPlatformRole } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  parsePositiveId,
  sanitizeMemberRow,
  serializeRankRow,
  stripHtmlTags,
  validateHexColor,
} from '@/components/admin/admin-utils';
import type { AdminRankItem, VipStyleConfig } from '@/components/admin/types';

const ALLOWED_FRAMES = new Set(['none', 'gold', 'neon', 'royal', 'rose']);

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(memberId, 'معرف العضو');
    const member = await ctx.scope.getMemberById(id);
    if (!member) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'العضو غير موجود');
    }
    const ranks = await ctx.scope.listRanks();
    const rankMap = new Map<number, AdminRankItem>(
      ranks.map((r) => [r.id, serializeRankRow(r)])
    );
    return Response.json({ member: sanitizeMemberRow(member, rankMap) });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, {
      requiredPermission: 'CHANGE_NICK',
    });
    const id = parsePositiveId(memberId, 'معرف العضو');

    const target = await ctx.scope.getMemberById(id);
    if (!target) {
      throw new AdminValidationError(404, 'MEMBER_NOT_FOUND', 'العضو غير موجود');
    }

    const targetPlatformRole = await resolveTargetPlatformRole(target.platformUserId);
    if (targetPlatformRole === 'super_admin' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPER_ADMIN', 'لا يمكن تعديل مظهر المدير الأعلى');
    }
    if (targetPlatformRole === 'support' && ctx.platformRole !== 'super_admin') {
      throw new AdminValidationError(403, 'PROTECTED_SUPPORT', 'لا يمكن تعديل مظهر حساب دعم فني المنصة');
    }

    const ranks = await ctx.scope.listRanks();
    const rankMap = new Map<number, AdminRankItem>(
      ranks.map((r) => [r.id, serializeRankRow(r)])
    );
    const targetIsTenantOwner = target.platformUserId === ctx.tenant.ownerUserId;
    const isFullOwnerOrSuper = ctx.platformRole === 'super_admin' || ctx.rankWeight >= 100;

    if (!isFullOwnerOrSuper) {
      if (targetIsTenantOwner) {
        throw new AdminValidationError(403, 'PROTECTED_OWNER', 'لا يمكن تعديل مظهر صاحب الشات');
      }
      const rankExpired =
        target.rankExpiresAt !== null && target.rankExpiresAt <= new Date();
      const targetWeight =
        targetPlatformRole === 'super_admin'
          ? 999
          : targetPlatformRole === 'support'
            ? 900
            : target.rankId && !rankExpired
              ? (rankMap.get(target.rankId)?.weight ?? (target.isGuest ? 0 : 10))
              : (target.isGuest ? 0 : 10);
      const actorPermObj = {
        memberId: ctx.actorMemberId ?? undefined,
        rankWeight: ctx.rankWeight,
        permissionsMask: ctx.permissionsMask,
        platformRole: ctx.platformRole,
      };
      const targetPermObj = {
        memberId: target.id,
        rankWeight: targetWeight,
        permissionsMask:
          target.rankId && !rankExpired
            ? parsePermissionsMask(rankMap.get(target.rankId)?.permissionsMask ?? '0')
            : 0n,
        platformRole: targetPlatformRole,
      };
      if (!canActOnTarget(actorPermObj, targetPermObj)) {
        throw new AdminValidationError(
          403,
          'RANK_HIERARCHY_DENIED',
          'لا يمكنك تعديل مظهر عضو يساويك أو يفوقك بالرتبة'
        );
      }
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const patch: Record<string, unknown> = {};

    if (body.decoratedNick !== undefined) {
      const cleaned =
        body.decoratedNick === null
          ? target.nickname
          : stripHtmlTags(String(body.decoratedNick)).slice(0, 200);
      patch.decoratedNick = cleaned || target.nickname;
    }

    if (body.nickColor !== undefined) {
      patch.nickColor = validateHexColor(body.nickColor, 'لون الاسم') ?? target.nickColor;
    }
    if (body.msgColor !== undefined) {
      patch.msgColor = validateHexColor(body.msgColor, 'لون الرسالة') ?? target.msgColor;
    }
    if (body.msgBg !== undefined) {
      patch.msgBg =
        body.msgBg === null || body.msgBg === ''
          ? null
          : (validateHexColor(body.msgBg, 'خلفية الرسالة') ?? null);
    }

    let nextFeatured = target.isFeaturedVip;
    if (typeof body.isFeaturedVip === 'boolean') {
      nextFeatured = body.isFeaturedVip;
      patch.isFeaturedVip = nextFeatured;
    }

    if (body.vipStyleJson !== undefined) {
      if (body.vipStyleJson === null) {
        patch.vipStyleJson = null;
      } else if (typeof body.vipStyleJson === 'object' && !Array.isArray(body.vipStyleJson)) {
        const rawStyle = body.vipStyleJson as Record<string, unknown>;
        const style: VipStyleConfig = {};

        if (typeof rawStyle.preset === 'string') {
          style.preset = stripHtmlTags(rawStyle.preset).slice(0, 40);
        }
        if (rawStyle.gradientFrom !== undefined && rawStyle.gradientFrom !== '') {
          style.gradientFrom = validateHexColor(rawStyle.gradientFrom, 'بداية التدرج');
        }
        if (rawStyle.gradientTo !== undefined && rawStyle.gradientTo !== '') {
          style.gradientTo = validateHexColor(rawStyle.gradientTo, 'نهاية التدرج');
        }
        if (rawStyle.glowColor !== undefined && rawStyle.glowColor !== '') {
          style.glowColor = validateHexColor(rawStyle.glowColor, 'لون التوهج');
        }
        if (rawStyle.glowIntensity !== undefined) {
          const gi = Number(rawStyle.glowIntensity);
          if (!Number.isFinite(gi) || gi < 0 || gi > 24) {
            throw new AdminValidationError(400, 'INVALID_GLOW', 'شدة التوهج يجب أن تكون بين 0 و 24');
          }
          style.glowIntensity = Math.round(gi);
        }
        if (typeof rawStyle.vipBadgeText === 'string') {
          style.vipBadgeText = stripHtmlTags(rawStyle.vipBadgeText).slice(0, 24);
        }
        if (typeof rawStyle.vipBadgeIcon === 'string') {
          style.vipBadgeIcon = stripHtmlTags(rawStyle.vipBadgeIcon).slice(0, 24);
        }
        if (typeof rawStyle.frameStyle === 'string' && ALLOWED_FRAMES.has(rawStyle.frameStyle)) {
          style.frameStyle = rawStyle.frameStyle as VipStyleConfig['frameStyle'];
        }
        if (typeof rawStyle.decorationPrefix === 'string') {
          style.decorationPrefix = stripHtmlTags(rawStyle.decorationPrefix).slice(0, 20);
        }
        if (typeof rawStyle.decorationSuffix === 'string') {
          style.decorationSuffix = stripHtmlTags(rawStyle.decorationSuffix).slice(0, 20);
        }
        if (typeof rawStyle.pinToTop === 'boolean') {
          style.pinToTop = rawStyle.pinToTop;
          if (typeof body.isFeaturedVip !== 'boolean') {
            nextFeatured = rawStyle.pinToTop;
            patch.isFeaturedVip = nextFeatured;
          }
        } else {
          style.pinToTop = nextFeatured;
        }
        patch.vipStyleJson = style;
      } else {
        throw new AdminValidationError(400, 'INVALID_VIP_STYLE', 'بيانات تنسيق الاسم المميز غير صالحة');
      }
    } else if (typeof body.isFeaturedVip === 'boolean' && target.vipStyleJson) {
      patch.vipStyleJson = { ...target.vipStyleJson, pinToTop: nextFeatured };
    }

    const updated = await ctx.scope.updateMember(target.id, patch);

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.vip_name.update',
      targetType: 'member',
      targetId: String(target.id),
      targetLabel: updated?.nickname ?? target.nickname,
      metadataJson: {
        isFeaturedVip: updated?.isFeaturedVip ?? nextFeatured,
        decoratedNick: updated?.decoratedNick ?? null,
      },
    });

    return Response.json({
      member: updated ? sanitizeMemberRow(updated, rankMap) : null,
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
