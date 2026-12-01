import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth';
import { createTenantScope, requireActiveTenantBySlug } from '@/lib/tenant-dal';
import { getRouteParams } from '@/components/chat/server/chat-helpers';
import { loadLobbyPreview, toTenantPublicInfo } from '@/components/chat/server/tenant-server';

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const tenant = await requireActiveTenantBySlug(slug);
    const scope = createTenantScope(tenant.id);
    const [settings, lobby] = await Promise.all([
      scope.getSettings(),
      loadLobbyPreview(tenant.slug),
    ]);

    return NextResponse.json({
      tenant: toTenantPublicInfo(tenant, settings),
      onlineCount: lobby?.onlineCount ?? 0,
      onlinePreview: lobby?.onlinePreview ?? [],
      loginBanners: lobby?.loginBanners ?? [],
      roomCount: lobby?.roomCount ?? 0,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
