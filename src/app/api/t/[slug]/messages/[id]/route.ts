import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { messages } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { matchWordFilters } from '@/lib/arabic';
import { checkCharLimit } from '@/lib/char-limits';
import { getCharBonusFromPurchases, isExemptFromLikeGates } from '@/lib/like-gates';
import { canActOnTarget, hasPermission } from '@/lib/permissions';
import {
  getPlatformRolesMap,
  getRouteParams,
  mapMessageToDTO,
  resolveMemberEffectiveRank,
} from '@/components/chat/server/chat-helpers';

const EDIT_WINDOW_MS = 60_000;

export async function PATCH(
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

    const body = (await req.json().catch(() => ({}))) as { content?: unknown };
    const rawContent = typeof body.content === 'string' ? body.content.trim() : '';
    if (!rawContent) {
      return NextResponse.json(
        { error: 'نص الرسالة لا يمكن أن يكون فارغاً', code: 'EMPTY_CONTENT' },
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

    if (msg.senderMemberId !== authCtx.memberId) {
      return NextResponse.json(
        { error: 'يمكنك تعديل رسائلك الخاصة فقط', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    if (msg.kind !== 'text') {
      return NextResponse.json(
        { error: 'يمكن تعديل الرسائل النصية فقط', code: 'UNEDITABLE_KIND' },
        { status: 400 }
      );
    }

    if (Date.now() - msg.createdAt.getTime() > EDIT_WINDOW_MS) {
      return NextResponse.json(
        { error: 'انتهت مهلة تعديل الرسالة (60 ثانية)', code: 'EDIT_WINDOW_EXPIRED' },
        { status: 400 }
      );
    }

    const [member, settings, filters, activePurchases] = await Promise.all([
      scope.getMemberById(authCtx.memberId),
      scope.getSettings(),
      scope.listWordFilters(true),
      scope.listActivePurchasesForMember(authCtx.memberId),
    ]);

    const charCheck = checkCharLimit({
      text: rawContent,
      channel: 'publicChat',
      likesCount: member?.likesCount ?? 0,
      isExempt: isExemptFromLikeGates(authCtx),
      rawConfig: settings?.charLimitsJson,
      bonusChars: getCharBonusFromPurchases(activePurchases),
    });
    if (!charCheck.ok) {
      return NextResponse.json(
        { error: charCheck.error, code: 'CHAR_LIMIT_EXCEEDED', maxChars: charCheck.maxChars },
        { status: 400 }
      );
    }

    const filterResult = matchWordFilters(rawContent, filters);
    if (filterResult.blocked) {
      return NextResponse.json(
        { error: 'تحتوي الرسالة على كلمة محظورة', code: 'WORD_FILTER_BLOCKED' },
        { status: 400 }
      );
    }

    const editedAt = new Date();
    const finalContent = filterResult.sanitizedText;
    await db
      .update(messages)
      .set({ content: finalContent, editedAt })
      .where(and(eq(messages.tenantId, tenant.id), eq(messages.id, messageId)));

    return NextResponse.json({
      ok: true,
      message: mapMessageToDTO({ ...msg, content: finalContent, editedAt }),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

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
