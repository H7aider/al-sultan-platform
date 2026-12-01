import { getServerAdminContext } from '@/components/admin/admin-auth';
import { AdminShell } from '@/components/admin/AdminShell';

export const dynamic = 'force-dynamic';

export default async function TenantAdminPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const auth = await getServerAdminContext(slug);

  if (!auth.ok) {
    return null;
  }

  return (
    <AdminShell
      slug={auth.tenantSummary.slug}
      tenant={auth.tenantSummary}
      actor={auth.actorSummary}
    />
  );
}
