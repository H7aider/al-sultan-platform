import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

/**
 * Lightweight beacon endpoint triggered on real non-persisted tab close.
 * Marks `closing_at` on the session instead of immediately revoking it,
 * granting a 10-minute grace window so accidental tab closes or phone
 * reloads resume seamlessly, while unreturned tabs clean up automatically.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    await authCtx.scope.markSessionClosing(authCtx.sessionId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
