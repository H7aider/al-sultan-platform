import OwnerDashboard from '@/components/platform/OwnerDashboard';
import { requireServerPlatformPage } from '../../api/platform/_lib/server-auth';

export const dynamic = 'force-dynamic';

export default async function OwnerPage() {
  const user = await requireServerPlatformPage(['super_admin', 'owner']);
  return <OwnerDashboard currentUser={user} />;
}
