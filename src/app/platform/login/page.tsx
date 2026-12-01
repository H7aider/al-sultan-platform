import { redirect } from 'next/navigation';
import AuthPortalForm from '@/components/platform/AuthPortalForm';
import {
  getPortalHomeForRole,
  getServerPlatformSession,
} from '../../api/platform/_lib/server-auth';

export const dynamic = 'force-dynamic';

export default async function PlatformLoginPage(props: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await getServerPlatformSession();
  if (session) {
    redirect(getPortalHomeForRole(session.role));
  }

  const sp = await props.searchParams;
  const initialTab = sp.tab === 'register' ? 'register' : 'login';

  return <AuthPortalForm initialTab={initialTab} />;
}
