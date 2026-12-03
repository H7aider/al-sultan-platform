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
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const member = await scope.getMemberById(authCtx.memberId);
    const prevRoomId = member?.currentRoomId ?? null;

    await scope.revokeSession(authCtx.sessionId);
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
    return authErrorResponse(err);
  }
}
