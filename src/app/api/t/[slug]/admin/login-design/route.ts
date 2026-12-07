import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { normalizeLoginDesign } from '@/lib/login-design';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    if (
      authCtx.platformRole !== 'super_admin' &&
      !hasPermission(authCtx, 'ADMIN_PANEL')
    ) {
      return NextResponse.json({ error: 'غير مصرح', code: 'FORBIDDEN' }, { status: 403 });
    }
    const settings = await authCtx.scope.getSettings();
    return NextResponse.json({
      loginDesign: normalizeLoginDesign(settings?.loginDesignJson),
      chatTitle: settings?.chatTitle || authCtx.tenant.name,
      welcomeMessage: settings?.welcomeMessage ?? '',
      logoMediaId: authCtx.tenant.logoMediaId ?? null,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    if (
      authCtx.platformRole !== 'super_admin' &&
      !hasPermission(authCtx, 'ADMIN_PANEL')
    ) {
      return NextResponse.json({ error: 'غير مصرح', code: 'FORBIDDEN' }, { status: 403 });
    }
    const body = (await req.json().catch(() => ({}))) as { loginDesign?: unknown };
    const normalized = normalizeLoginDesign(body.loginDesign ?? body);
    await authCtx.scope.updateSettings({
      loginDesignJson: normalized as unknown as Record<string, unknown>,
    });
    await authCtx.scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'update_login_design',
      targetType: 'settings',
      targetId: String(authCtx.tenant.id),
      targetLabel: normalized.templateKey,
    });
    return NextResponse.json({ ok: true, loginDesign: normalized });
  } catch (err) {
    return authErrorResponse(err);
  }
}
