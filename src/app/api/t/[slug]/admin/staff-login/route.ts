import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  mediaUrlsFor,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const settings = await ctx.scope.getSettings();
    const logoUrls = mediaUrlsFor(ctx.tenant.slug, settings?.staffLoginLogoMediaId);

    return Response.json({
      staffLogin: {
        staffLoginTitle:
          settings?.staffLoginTitle ?? `بوابة دخول طاقم إدارة ${ctx.tenant.name}`,
        staffLoginSubtitle:
          settings?.staffLoginSubtitle ?? 'مخصصة للمالك والمراقبين والسوابر المصرح لهم فقط',
        staffLoginShowRoster: settings?.staffLoginShowRoster ?? true,
        staffLoginLogoMediaId: settings?.staffLoginLogoMediaId ?? null,
        staffLoginLogoUrl: logoUrls.publicUrl,
        staffLoginLogoPreviewUrl: logoUrls.adminPreviewUrl,
      },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

async function handleSaveStaffLogin(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const current = await ctx.scope.getSettings();
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const title =
      body.staffLoginTitle !== undefined
        ? stripHtmlTags(String(body.staffLoginTitle)).slice(0, 120)
        : current?.staffLoginTitle ?? `بوابة دخول طاقم إدارة ${ctx.tenant.name}`;

    if (!title) {
      throw new AdminValidationError(400, 'INVALID_TITLE', 'عنوان صفحة دخول الإدارة لا يمكن أن يكون فارغاً');
    }

    let subtitle = current?.staffLoginSubtitle ?? '';
    if (typeof body.staffLoginSubtitle === 'string') {
      subtitle = stripHtmlTags(body.staffLoginSubtitle).slice(0, 1000);
    } else if (
      typeof body.staffLoginWelcome === 'string' ||
      typeof body.staffLoginNotice === 'string'
    ) {
      const parts = [
        typeof body.staffLoginWelcome === 'string'
          ? stripHtmlTags(body.staffLoginWelcome).trim()
          : '',
        typeof body.staffLoginNotice === 'string'
          ? stripHtmlTags(body.staffLoginNotice).trim()
          : '',
      ].filter(Boolean);
      subtitle = parts.join(' — ').slice(0, 1000);
    }

    const staffLoginShowRoster =
      typeof body.staffLoginShowRoster === 'boolean'
        ? body.staffLoginShowRoster
        : (current?.staffLoginShowRoster ?? true);

    const staffLoginLogoMediaId =
      body.staffLoginLogoMediaId !== undefined
        ? await assertTenantMediaExists(
            ctx.scope,
            typeof body.staffLoginLogoMediaId === 'string'
              ? body.staffLoginLogoMediaId
              : null
          )
        : (current?.staffLoginLogoMediaId ?? null);

    const updated = await ctx.scope.updateSettings({
      staffLoginTitle: title,
      staffLoginSubtitle: subtitle,
      staffLoginShowRoster,
      staffLoginLogoMediaId,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.staff_login.update',
      targetType: 'settings',
      targetId: String(ctx.tenant.id),
      targetLabel: 'صفحة دخول الإدارة',
      metadataJson: {
        staffLoginTitle: title,
        staffLoginShowRoster,
        hasLogo: Boolean(staffLoginLogoMediaId),
      },
    });

    const logoUrls = mediaUrlsFor(ctx.tenant.slug, updated?.staffLoginLogoMediaId);

    return Response.json({
      staffLogin: {
        staffLoginTitle: updated?.staffLoginTitle ?? title,
        staffLoginSubtitle: updated?.staffLoginSubtitle ?? subtitle,
        staffLoginShowRoster: updated?.staffLoginShowRoster ?? staffLoginShowRoster,
        staffLoginLogoMediaId: updated?.staffLoginLogoMediaId ?? null,
        staffLoginLogoUrl: logoUrls.publicUrl,
        staffLoginLogoPreviewUrl: logoUrls.adminPreviewUrl,
      },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  return handleSaveStaffLogin(req, context);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  return handleSaveStaffLogin(req, context);
}
