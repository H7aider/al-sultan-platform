import SupportDashboard from '@/components/platform/SupportDashboard';
import { requireServerPlatformPage } from '../../api/platform/_lib/server-auth';

export const dynamic = 'force-dynamic';

export default async function SupportPage() {
  const user = await requireServerPlatformPage(['super_admin', 'support']);
  return <SupportDashboard currentUser={user} />;
}
