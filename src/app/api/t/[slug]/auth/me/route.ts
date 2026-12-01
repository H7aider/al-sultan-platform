import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  getRouteParams,
  mapRanksToDTO,
  resolveDefaultRoomId,
  serializeSelfContext,
} from '@/components/chat/server/chat-helpers';
import { toTenantPublicInfo } from '@/components/chat/server/tenant-server';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const [member, settings, ranksList, giftsList, defaultRoomId] = await Promise.all([
      scope.getMemberById(authCtx.memberId),
      scope.getSettings(),
      scope.listRanks(),
      scope.listGifts(),
      resolveDefaultRoomId(scope),
    ]);

    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));

    return NextResponse.json({
      self: serializeSelfContext(authCtx, member, ranksMap),
      tenant: toTenantPublicInfo(tenant, settings),
      ranks: mapRanksToDTO(ranksList),
      gifts: giftsList.map((g) => ({
        id: g.id,
        name: g.name,
        iconEmoji: g.iconEmoji,
        mediaId: g.mediaId,
        pointsValue: g.pointsValue,
        animationStyle: g.animationStyle,
      })),
      defaultRoomId,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
