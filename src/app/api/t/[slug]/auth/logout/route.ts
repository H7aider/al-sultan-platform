import { NextResponse } from 'next/server';
import {
  authErrorResponse,
  clearTenantCookie,
  requireTenantAuth,
} from '@/lib/auth';
import {
  deleteTempRoomIfEmpty,
  emitRoomPresenceMessage,
  getRouteParams,
  releaseMemberMics,
} from '@/components/chat/server/chat-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  let resolvedSlug = '';
  try {
    const { slug } = await getRouteParams(context);
    resolvedSlug = slug;
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;
    resolvedSlug = tenant.slug;

    const member = await scope.getMemberById(authCtx.memberId);
    const prevRoomId = member?.currentRoomId ?? null;

    await scope.revokeSession(authCtx.sessionId);
    await scope.markAllPrivateMessagesRead(authCtx.memberId);
    const remaining = await scope.hasActiveMemberSessions(authCtx.memberId);

    if (!remaining.anyActive) {
      if (prevRoomId && member && !member.isStealth) {
        await emitRoomPresenceMessage(scope, {
          roomId: prevRoomId,
          member,
          kind: 'leave_chat',
        });
      }
      await releaseMemberMics(tenant.id, authCtx.memberId);
      await scope.updateMember(authCtx.memberId, {
        currentRoomId: null,
        isStealth: false,
        lastSeenAt: new Date(Date.now() - 120_000),
      });

      if (prevRoomId) {
        await deleteTempRoomIfEmpty(scope, prevRoomId);
      }
    } else {
      await scope.updateMember(authCtx.memberId, {
        isStealth: remaining.anyStealth,
      });
    }

    const res = NextResponse.json({ ok: true });
    res.cookies.set(clearTenantCookie(tenant.slug));
    return res;
  } catch (err) {
    const errRes = authErrorResponse(err);
    const bodyText = await errRes.text();
    const res = new NextResponse(bodyText, {
      status: errRes.status,
      headers: errRes.headers,
    });
    if (resolvedSlug) {
      res.cookies.set(clearTenantCookie(resolvedSlug));
    }
    return res;
  }
}
