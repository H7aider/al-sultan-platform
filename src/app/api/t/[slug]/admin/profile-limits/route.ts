import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import { adminErrorResponse, parseJsonBody } from '@/components/admin/admin-utils';
import { normalizeCharLimitsConfig } from '@/lib/char-limits';
import { normalizeLikeRequirements } from '@/lib/like-gates';
import { normalizeProfileMomentsConfig } from '@/lib/profile-moments-config';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const settings = await ctx.scope.getSettings();
    return Response.json({
      profileMomentsConfig: normalizeProfileMomentsConfig(settings?.profileMomentsConfigJson),
      charLimits: normalizeCharLimitsConfig(settings?.charLimitsJson),
      likeRequirements: normalizeLikeRequirements(settings?.likeRequirementsJson),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const body = await parseJsonBody<Record<string, unknown>>(req);
    const current = await ctx.scope.getSettings();

    const patch: Record<string, unknown> = {};
    let nextProfileMoments = normalizeProfileMomentsConfig(current?.profileMomentsConfigJson);
    let nextCharLimits = normalizeCharLimitsConfig(current?.charLimitsJson);
    let nextLikeReqs = normalizeLikeRequirements(current?.likeRequirementsJson);

    if (body.profileMomentsConfig !== undefined) {
      nextProfileMoments = normalizeProfileMomentsConfig(body.profileMomentsConfig);
      patch.profileMomentsConfigJson = nextProfileMoments;
      // Keep synced with likeRequirements for moments / comment / avatar if supplied
      nextLikeReqs = {
        ...nextLikeReqs,
        moments: nextProfileMoments.minLikesMoments,
        momentComment: nextProfileMoments.minLikesMomentComment,
        avatar: nextProfileMoments.minLikesAvatar,
      };
      patch.likeRequirementsJson = nextLikeReqs;
    }

    if (body.charLimits !== undefined) {
      nextCharLimits = normalizeCharLimitsConfig(body.charLimits);
      patch.charLimitsJson = nextCharLimits;
    }

    if (body.likeRequirements !== undefined) {
      nextLikeReqs = normalizeLikeRequirements(body.likeRequirements);
      patch.likeRequirementsJson = nextLikeReqs;
      // Keep profileMomentsConfig minLikes synced too
      nextProfileMoments = {
        ...nextProfileMoments,
        minLikesMoments: nextLikeReqs.moments,
        minLikesMomentComment: nextLikeReqs.momentComment,
        minLikesAvatar: nextLikeReqs.avatar,
      };
      patch.profileMomentsConfigJson = nextProfileMoments;
    }

    await ctx.scope.updateSettings(patch);
    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'update_profile_limits_and_char_tiers',
      targetType: 'settings',
      targetId: String(ctx.tenant.id),
    });

    return Response.json({
      ok: true,
      profileMomentsConfig: nextProfileMoments,
      charLimits: nextCharLimits,
      likeRequirements: nextLikeReqs,
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
