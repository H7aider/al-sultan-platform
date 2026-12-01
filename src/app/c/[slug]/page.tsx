import { ChatWorkspace } from '@/components/chat/ChatWorkspace';
import { TenantLoginGate } from '@/components/chat/TenantLoginGate';
import {
  loadChatBootstrap,
  loadLobbyPreview,
  loadTenantForLayout,
  toTenantPublicInfo,
  verifyTenantServerSession,
} from '@/components/chat/server/tenant-server';

export const dynamic = 'force-dynamic';

export default async function TenantChatPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { tenant, settings } = await loadTenantForLayout(slug);

  if (!tenant || tenant.status !== 'active') {
    return null;
  }

  const publicInfo = toTenantPublicInfo(tenant, settings);
  const { authCtx, banNotice } = await verifyTenantServerSession(tenant.slug);

  if (authCtx) {
    const bootstrap = await loadChatBootstrap(authCtx);
    if (bootstrap) {
      return <ChatWorkspace tenant={publicInfo} initialData={bootstrap} />;
    }
  }

  const lobby = await loadLobbyPreview(tenant.slug);

  return (
    <TenantLoginGate
      tenant={publicInfo}
      initialLobby={
        lobby ?? {
          onlineCount: 0,
          onlinePreview: [],
          loginBanners: [],
          roomCount: 0,
        }
      }
      banNotice={banNotice}
    />
  );
}
