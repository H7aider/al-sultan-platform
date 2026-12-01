import { eq } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '@/db';
import { platformUsers } from '@/db/schema';
import {
  PLATFORM_COOKIE_NAME,
  verifyPlatformToken,
  type PlatformContext,
  type PlatformRole,
} from '@/lib/auth';

export function getPortalHomeForRole(role: PlatformRole): string {
  if (role === 'super_admin') return '/platform/super-admin';
  if (role === 'support') return '/platform/support';
  return '/platform/owner';
}

export async function getServerPlatformSession(): Promise<PlatformContext | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(PLATFORM_COOKIE_NAME)?.value;
    if (!token) return null;

    const payload = await verifyPlatformToken(token);
    const [user] = await db
      .select({
        id: platformUsers.id,
        username: platformUsers.username,
        displayName: platformUsers.displayName,
        role: platformUsers.role,
        isActive: platformUsers.isActive,
      })
      .from(platformUsers)
      .where(eq(platformUsers.id, payload.userId))
      .limit(1);

    if (!user || !user.isActive) {
      return null;
    }

    return {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
    };
  } catch {
    return null;
  }
}

export async function requireServerPlatformPage(
  allowedRoles: readonly PlatformRole[]
): Promise<PlatformContext> {
  const session = await getServerPlatformSession();
  if (!session) {
    redirect('/platform/login');
  }
  if (!allowedRoles.includes(session.role)) {
    redirect(getPortalHomeForRole(session.role));
  }
  return session;
}
