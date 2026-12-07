import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { privateMessages } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { matchWordFilters } from '@/lib/arabic';
import { checkCharLimit } from '@/lib/char-limits';
import {
  checkLikeRequirement,
  getCharBonusFromPurchases,
  isExemptFromLikeGates,
} from '@/lib/like-gates';
import { fetchTenantMedia } from '@/lib/media';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const url = new URL(req.url);
    const peerMemberId = Number(url.searchParams.get('peerMemberId') || 0);
    const afterId = Math.max(0, Math.trunc(Number(url.searchParams.get('afterId') || 0) || 0));
    const markRead = url.searchParams.get('markRead') === 'true';

    const ignoredIds = new Set(await scope.listIgnoredIds(authCtx.memberId));
    const rows = await scope.listPrivateMessagesAfter(authCtx.memberId, afterId, 80, {
      minCreatedAt: authCtx.sessionCreatedAt,
    });

    const filtered = rows.filter((pm) => {
      if (
        peerMemberId > 0 &&
        !(
          (pm.fromMemberId === authCtx.memberId && pm.toMemberId === peerMemberId) ||
          (pm.fromMemberId === peerMemberId && pm.toMemberId === authCtx.memberId)
        )
      ) {
        return false;
      }
      if (pm.fromMemberId === authCtx.memberId) return true;
      if (pm.isForcedOverride) return true;
      return !ignoredIds.has(pm.fromMemberId);
    });

    if (markRead && peerMemberId > 0) {
      await db
        .update(privateMessages)
        .set({ isRead: true })
        .where(
          and(
            eq(privateMessages.tenantId, tenant.id),
            eq(privateMessages.fromMemberId, peerMemberId),
            eq(privateMessages.toMemberId, authCtx.memberId),
            eq(privateMessages.isRead, false)
          )
        );
    }

    return NextResponse.json({
      privateMessages: filtered.map((pm) => ({
        id: pm.id,
        fromMemberId: pm.fromMemberId,
        toMemberId: pm.toMemberId,
        kind: pm.kind,
        content: pm.content,
        mediaId: pm.mediaId,
        isForcedOverride: pm.isForcedOverride,
        isRead:
          markRead && peerMemberId > 0 && pm.fromMemberId === peerMemberId && pm.toMemberId === authCtx.memberId
            ? true
            : pm.isRead,
        createdAt: pm.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const body = (await req.json().catch(() => ({}))) as {
      peerMemberId?: number;
    };
    const peerMemberId = Number(body.peerMemberId || 0);

    const conds = [
      eq(privateMessages.tenantId, tenant.id),
      eq(privateMessages.toMemberId, authCtx.memberId),
      eq(privateMessages.isRead, false),
    ];
    if (Number.isSafeInteger(peerMemberId) && peerMemberId > 0) {
      conds.push(eq(privateMessages.fromMemberId, peerMemberId));
    }

    const [res] = await db
      .update(privateMessages)
      .set({ isRead: true })
      .where(and(...conds));

    return NextResponse.json({ ok: true, updated: res.affectedRows });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const sender = await scope.getMemberById(authCtx.memberId);
    if (!sender) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (
      sender.isMutedUntil &&
      sender.isMutedUntil > new Date() &&
      authCtx.platformRole !== 'super_admin'
    ) {
      return NextResponse.json(
        { error: 'أنت مكتوم مؤقتاً ولا يمكنك إرسال رسائل خاصة', code: 'MEMBER_MUTED' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      toMemberId?: number;
      kind?: 'text' | 'image';
      content?: string;
      mediaId?: string | null;
      forceOverride?: boolean;
    };

    const toMemberId = Number(body.toMemberId || 0);
    if (!Number.isSafeInteger(toMemberId) || toMemberId <= 0 || toMemberId === authCtx.memberId) {
      return NextResponse.json(
        { error: 'المستلم غير صالح', code: 'INVALID_RECIPIENT' },
        { status: 400 }
      );
    }

    const target = await scope.getMemberById(toMemberId);
    if (!target || !target.isActive) {
      return NextResponse.json(
        { error: 'العضو المستلم غير موجود في هذا الشات', code: 'TARGET_NOT_FOUND' },
        { status: 404 }
      );
    }

    const canForcePm =
      authCtx.platformRole === 'super_admin' || hasPermission(authCtx, 'FORCE_PM');

    const [settings, activePurchases] = await Promise.all([
      scope.getSettings(),
      scope.listActivePurchasesForMember(authCtx.memberId),
    ]);

    if (!canForcePm) {
      const gate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: sender.likesCount,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'sendPm',
        activePurchases,
      });
      if (!gate.allowed) {
        return NextResponse.json(
          { error: gate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }

    const ignoredByTarget = await scope.isIgnored(target.id, authCtx.memberId);
    if (ignoredByTarget && !canForcePm) {
      return NextResponse.json(
        { error: 'لا يمكنك مراسلة هذا العضو لأنه قام بتجاهلك', code: 'IGNORED_BY_TARGET' },
        { status: 403 }
      );
    }

    let isForcedOverride = false;
    if (target.pmDisabled || ignoredByTarget) {
      if (!canForcePm) {
        return NextResponse.json(
          { error: 'هذا العضو قام بتعطيل الرسائل الخاصة', code: 'PM_DISABLED' },
          { status: 403 }
        );
      }
      isForcedOverride = true;
    }

    const rawContent = typeof body.content === 'string' ? body.content.trim() : '';
    if (rawContent.length > 0) {
      const charCheck = checkCharLimit({
        text: rawContent,
        channel: 'privateChat',
        likesCount: sender.likesCount,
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
    }

    const kind = body.kind === 'image' ? 'image' : 'text';
    if (kind === 'image' || body.mediaId) {
      const pmImgGate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: sender.likesCount,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'pmImage',
        activePurchases,
      });
      if (!pmImgGate.allowed) {
        return NextResponse.json(
          { error: pmImgGate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }
    let verifiedMediaId: string | null = null;
    if (body.mediaId) {
      const media = await fetchTenantMedia(scope, body.mediaId);
      if (!media) {
        return NextResponse.json(
          { error: 'الصورة غير موجودة في هذا الشات', code: 'MEDIA_NOT_FOUND' },
          { status: 404 }
        );
      }
      verifiedMediaId = media.id;
    }

    if (kind !== 'image' && rawContent.length === 0) {
      return NextResponse.json(
        { error: 'لا يمكن إرسال رسالة فارغة', code: 'EMPTY_MESSAGE' },
        { status: 400 }
      );
    }

    let finalContent = rawContent;
    if (rawContent.length > 0) {
      const filters = await scope.listWordFilters(true);
      const wf = matchWordFilters(rawContent, filters);
      if (wf.blocked && authCtx.platformRole !== 'super_admin') {
        return NextResponse.json(
          { error: 'الرسالة تحتوي على كلمات غير مسموح بها', code: 'WORD_FILTER_BLOCKED' },
          { status: 400 }
        );
      }
      finalContent = wf.sanitizedText;
    }

    const pm = await scope.insertPrivateMessage({
      fromMemberId: authCtx.memberId,
      toMemberId: target.id,
      kind,
      content: finalContent || (kind === 'image' ? '📷 صورة' : ''),
      mediaId: verifiedMediaId,
      isForcedOverride,
    });

    if (isForcedOverride) {
      await scope.writeAuditLog({
        actorPlatformUserId: authCtx.platformUserId,
        actorMemberId: authCtx.memberId,
        actorLabel: authCtx.decoratedNick,
        action: 'force_pm',
        targetType: 'member',
        targetId: String(target.id),
        targetLabel: target.nickname,
        reason: 'تجاوز إغلاق الخاص (nopm)',
      });
    }

    return NextResponse.json(
      {
        privateMessage: {
          id: pm.id,
          fromMemberId: pm.fromMemberId,
          toMemberId: pm.toMemberId,
          kind: pm.kind,
          content: pm.content,
          mediaId: pm.mediaId,
          isForcedOverride: pm.isForcedOverride,
          isRead: pm.isRead,
          createdAt: pm.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
