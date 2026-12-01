import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    if (!hasPermission(authCtx, 'REVEAL_NICKS')) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية كشف النكات المستعارة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const targetId = Number(memberId);
    if (!Number.isSafeInteger(targetId) || targetId <= 0) {
      return NextResponse.json(
        { error: 'معرف العضو غير صالح', code: 'INVALID_TARGET' },
        { status: 400 }
      );
    }

    const target = await scope.getMemberById(targetId);
    if (!target) {
      return NextResponse.json(
        { error: 'العضو غير موجود في هذا الشات', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    const aliases = await scope.revealAliases({
      memberId: target.id,
      ipHash: target.lastIpHash,
      deviceFingerprint: target.deviceFingerprint,
    });

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'reveal_nicks',
      targetType: 'member',
      targetId: String(target.id),
      targetLabel: target.nickname,
      metadataJson: { aliasCount: aliases.length },
    });

    return NextResponse.json({
      memberId: target.id,
      nickname: target.nickname,
      aliases,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
