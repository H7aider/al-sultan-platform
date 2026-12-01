import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { messages } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { canActOnTarget, hasPermission } from '@/lib/permissions';
import {
  getPlatformRolesMap,
  getRouteParams,
  resolveMemberEffectiveRank,
} from '@/components/chat/server/chat-helpers';

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const messageId = Number(id);
    if (!Number.isSafeInteger(messageId) || messageId <= 0) {
      return NextResponse.json(
        { error: 'معرف الرسالة غير صالح', code: 'INVALID_MESSAGE_ID' },
        { status: 400 }
      );
    }

    const [msg] = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.tenantId, tenant.id),
          eq(messages.id, messageId),
          eq(messages.isDeleted, false)
        )
      )
      .limit(1);

    if (!msg) {
      return NextResponse.json(
        { error: 'الرسالة غير موجودة', code: 'MESSAGE_NOT_FOUND' },
        { status: 404 }
      );
    }

    const isSelf = msg.senderMemberId === authCtx.memberId;
    if (!isSelf) {
      if (!hasPermission(authCtx, 'DELETE_MESSAGES')) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية حذف رسائل الآخرين', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }

      const senderMember = await scope.getMemberById(msg.senderMemberId);
      if (senderMember) {
        const [ranksList, pMap] = await Promise.all([
          scope.listRanks(),
          senderMember.platformUserId
            ? getPlatformRolesMap([senderMember.platformUserId])
            : Promise.resolve(new Map()),
        ]);
        const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
        const pRole = senderMember.platformUserId
          ? pMap.get(senderMember.platformUserId) ?? null
          : null;
        const eff = resolveMemberEffectiveRank(
          senderMember,
          ranksMap,
          pRole === 'super_admin' || pRole === 'support' ? pRole : null
        );
        if (
          !canActOnTarget(authCtx, {
            memberId: senderMember.id,
            rankWeight: eff.rankWeight,
            permissionsMask: eff.permissionsMask,
            platformRole: pRole === 'super_admin' || pRole === 'support' ? pRole : null,
          })
        ) {
          return NextResponse.json(
            { error: 'لا يمكنك حذف رسائل رتبة أعلى أو مساوية لك', code: 'FORBIDDEN' },
            { status: 403 }
          );
        }
      }
    }

    await scope.softDeleteMessage(messageId, authCtx.memberId);

    if (!isSelf) {
      await scope.writeAuditLog({
        actorPlatformUserId: authCtx.platformUserId,
        actorMemberId: authCtx.memberId,
        actorLabel: authCtx.decoratedNick,
        action: 'delete_messages',
        targetType: 'message',
        targetId: String(messageId),
        targetLabel: msg.senderNickSnapshot,
      });
    }

    return NextResponse.json({ ok: true, messageId });
  } catch (err) {
    return authErrorResponse(err);
  }
}
