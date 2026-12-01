import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  executeRivalKick,
  getSocialRouteParams,
  parseJsonBodySafe,
  parsePositiveInt,
} from '@/components/social/server/social-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);

    const parsedBody = await parseJsonBodySafe<{
      eventId?: unknown;
      targetMemberId?: unknown;
    }>(req);
    if (!parsedBody.ok) return parsedBody.response;

    const eventId = parsePositiveInt(parsedBody.data.eventId);
    const targetMemberId = parsePositiveInt(parsedBody.data.targetMemberId);
    if (!eventId || !targetMemberId) {
      return NextResponse.json(
        { error: 'معرف المسابقة أو الخصم غير صالح', code: 'INVALID_PARAMS' },
        { status: 400 }
      );
    }

    const result = await executeRivalKick(authCtx, eventId, targetMemberId);
    if (!result.ok) return result.response;

    return NextResponse.json({
      ok: true,
      eventId,
      kickedMemberId: result.kickedMemberId,
      kickedNickname: result.kickedNickname,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
