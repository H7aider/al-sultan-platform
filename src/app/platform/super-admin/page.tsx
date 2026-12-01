import SuperAdminDashboard from '@/components/platform/SuperAdminDashboard';
import { requireServerPlatformPage } from '../../api/platform/_lib/server-auth';

export const dynamic = 'force-dynamic';

export default async function SuperAdminPage() {
  const user = await requireServerPlatformPage(['super_admin']);
  return <SuperAdminDashboard currentUser={user} />;
}
