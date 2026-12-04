import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { tenants } from '@/db/schema';
import { normalizeLikeRequirements } from '@/lib/like-gates';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  assertTenantMediaExists,
  mediaUrlsFor,
  normalizeThemePreset,
  parseJsonBody,
  stripHtmlTags,
  validateHexColor,
} from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const [tenantRow, settings] = await Promise.all([
      ctx.scope.getTenant(),
      ctx.scope.getSettings(),
    ]);

    const logoUrls = mediaUrlsFor(ctx.tenant.slug, tenantRow?.logoMediaId);
    const bgUrls = mediaUrlsFor(ctx.tenant.slug, settings?.loginBgMediaId);
    let resolvedPreset = 'royal-dark';
    try {
      resolvedPreset = normalizeThemePreset(settings?.themePreset ?? 'royal-dark');
    } catch {
      resolvedPreset = 'royal-dark';
    }

    return Response.json({
      theme: {
        tenantName: tenantRow?.name ?? ctx.tenant.name,
        logoMediaId: tenantRow?.logoMediaId ?? null,
        logoUrl: logoUrls.publicUrl,
        logoPreviewUrl: logoUrls.adminPreviewUrl,
        chatTitle: settings?.chatTitle ?? ctx.tenant.name,
        welcomeMessage: settings?.welcomeMessage ?? '',
        themePreset: resolvedPreset,
        primaryColor: settings?.primaryColor ?? '#d97706',
        accentColor: settings?.accentColor ?? '#6366f1',
        bgColor: settings?.bgColor ?? '#0f172a',
        loginBgMediaId: settings?.loginBgMediaId ?? null,
        loginBgUrl: bgUrls.publicUrl,
        loginBgPreviewUrl: bgUrls.adminPreviewUrl,
        allowGuests: settings?.allowGuests ?? true,
        allowRegistration: settings?.allowRegistration ?? true,
        defaultRoomId: settings?.defaultRoomId ?? null,
        likeCooldownHours: settings?.likeCooldownHours ?? 24,
        likeRequirements: normalizeLikeRequirements(settings?.likeRequirementsJson),
      },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

async function handleSaveTheme(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const [tenantRow, current] = await Promise.all([
      ctx.scope.getTenant(),
      ctx.scope.getSettings(),
    ]);

    const body = await parseJsonBody<Record<string, unknown>>(req);

    const rawTenantName =
      body.tenantName !== undefined
        ? body.tenantName
        : body.name !== undefined
          ? body.name
          : undefined;
    const nextTenantName =
      rawTenantName !== undefined
        ? stripHtmlTags(String(rawTenantName)).slice(0, 120)
        : (tenantRow?.name ?? ctx.tenant.name);

    if (!nextTenantName || nextTenantName.length < 2) {
      throw new AdminValidationError(400, 'INVALID_NAME', 'اسم الشات يجب أن يكون حرفين على الأقل');
    }

    const chatTitle =
      body.chatTitle !== undefined
        ? stripHtmlTags(String(body.chatTitle)).slice(0, 120)
        : (current?.chatTitle ?? nextTenantName);
    if (!chatTitle || chatTitle.length < 2) {
      throw new AdminValidationError(400, 'INVALID_CHAT_TITLE', 'عنوان الشات يجب أن يكون حرفين على الأقل');
    }

    const welcomeMessage =
      body.welcomeMessage !== undefined
        ? stripHtmlTags(String(body.welcomeMessage)).slice(0, 1000)
        : (current?.welcomeMessage ?? '');

    const themePreset =
      body.themePreset !== undefined
        ? normalizeThemePreset(body.themePreset)
        : normalizeThemePreset(current?.themePreset ?? 'royal-dark');

    const primaryColor =
      validateHexColor(body.primaryColor, 'اللون الأساسي') ??
      current?.primaryColor ??
      '#d97706';
    const accentColor =
      validateHexColor(body.accentColor, 'اللون الثانوي') ??
      current?.accentColor ??
      '#6366f1';
    const bgColor =
      validateHexColor(body.bgColor, 'لون الخلفية') ??
      current?.bgColor ??
      '#0f172a';

    const logoMediaId =
      body.logoMediaId !== undefined
        ? await assertTenantMediaExists(
            ctx.scope,
            typeof body.logoMediaId === 'string' ? body.logoMediaId : null
          )
        : (tenantRow?.logoMediaId ?? null);

    const loginBgMediaId =
      body.loginBgMediaId !== undefined
        ? await assertTenantMediaExists(
            ctx.scope,
            typeof body.loginBgMediaId === 'string' ? body.loginBgMediaId : null
          )
        : (current?.loginBgMediaId ?? null);

    const allowGuests =
      typeof body.allowGuests === 'boolean'
        ? body.allowGuests
        : (current?.allowGuests ?? true);
    const allowRegistration =
      typeof body.allowRegistration === 'boolean'
        ? body.allowRegistration
        : (current?.allowRegistration ?? true);

    let defaultRoomId = current?.defaultRoomId ?? null;
    if (body.defaultRoomId !== undefined) {
      if (body.defaultRoomId === null || body.defaultRoomId === '') {
        defaultRoomId = null;
      } else {
        const rid = Number(body.defaultRoomId);
        if (!Number.isSafeInteger(rid) || rid <= 0) {
          throw new AdminValidationError(400, 'INVALID_ROOM_ID', 'معرف الغرفة الافتراضية غير صالح');
        }
        const room = await ctx.scope.getRoomById(rid);
        if (!room) {
          throw new AdminValidationError(404, 'ROOM_NOT_FOUND', 'الغرفة الافتراضية غير موجودة');
        }
        defaultRoomId = room.id;
      }
    }

    let likeCooldownHours = current?.likeCooldownHours ?? 24;
    if (body.likeCooldownHours !== undefined) {
      const hours = Number(body.likeCooldownHours);
      if (!Number.isSafeInteger(hours) || hours < 0 || hours > 720) {
        throw new AdminValidationError(400, 'INVALID_COOLDOWN', 'فترة انتظار الإعجاب بالساعات يجب أن تكون بين 0 و 720');
      }
      likeCooldownHours = hours;
    }

    const likeRequirementsJson =
      body.likeRequirements !== undefined
        ? normalizeLikeRequirements(body.likeRequirements)
        : normalizeLikeRequirements(current?.likeRequirementsJson);

    await db
      .update(tenants)
      .set({
        name: nextTenantName,
        logoMediaId,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, ctx.tenant.id));

    const updatedSettings = await ctx.scope.updateSettings({
      chatTitle,
      welcomeMessage,
      themePreset,
      primaryColor,
      accentColor,
      bgColor,
      loginBgMediaId,
      allowGuests,
      allowRegistration,
      defaultRoomId,
      likeCooldownHours,
      likeRequirementsJson,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.theme.update',
      targetType: 'settings',
      targetId: String(ctx.tenant.id),
      targetLabel: chatTitle,
      metadataJson: {
        themePreset,
        primaryColor,
        allowGuests,
        allowRegistration,
      },
    });

    const logoUrls = mediaUrlsFor(ctx.tenant.slug, logoMediaId);
    const bgUrls = mediaUrlsFor(ctx.tenant.slug, updatedSettings?.loginBgMediaId);

    return Response.json({
      theme: {
        tenantName: nextTenantName,
        logoMediaId,
        logoUrl: logoUrls.publicUrl,
        logoPreviewUrl: logoUrls.adminPreviewUrl,
        chatTitle: updatedSettings?.chatTitle ?? chatTitle,
        welcomeMessage: updatedSettings?.welcomeMessage ?? welcomeMessage,
        themePreset: updatedSettings?.themePreset ?? themePreset,
        primaryColor: updatedSettings?.primaryColor ?? primaryColor,
        accentColor: updatedSettings?.accentColor ?? accentColor,
        bgColor: updatedSettings?.bgColor ?? bgColor,
        loginBgMediaId: updatedSettings?.loginBgMediaId ?? null,
        loginBgUrl: bgUrls.publicUrl,
        loginBgPreviewUrl: bgUrls.adminPreviewUrl,
        allowGuests: updatedSettings?.allowGuests ?? allowGuests,
        allowRegistration: updatedSettings?.allowRegistration ?? allowRegistration,
        defaultRoomId: updatedSettings?.defaultRoomId ?? defaultRoomId,
        likeCooldownHours: updatedSettings?.likeCooldownHours ?? likeCooldownHours,
        likeRequirements: normalizeLikeRequirements(
          updatedSettings?.likeRequirementsJson ?? likeRequirementsJson
        ),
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
  return handleSaveTheme(req, context);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  return handleSaveTheme(req, context);
}
