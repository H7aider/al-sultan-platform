import { getServerPlatformSession } from './api/platform/_lib/server-auth';
import LandingShowcase from '@/components/platform/LandingShowcase';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const currentUser = await getServerPlatformSession();
  return <LandingShowcase currentUser={currentUser} />;
}
