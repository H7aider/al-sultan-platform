import { NextResponse } from 'next/server';
import { and, count, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  memberMomentBlocks,
  memberMomentComments,
  memberMoments,
} from '@/db/schema';
import { matchWordFilters } from '@/lib/arabic';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkCharLimit } from '@/lib/char-limits';
import {
  checkLikeRequirement,
  getCharBonusFromPurchases,
  isExemptFromLikeGates,
} from '@/lib/like-gates';
import { normalizeProfileMomentsConfig } from '@/lib/profile-moments-config';
import { getRouteParams } from '@/components/chat/server/chat-helpers';
import { resolveSocialAuthorsMap } from '@/components/social/server/social-helpers';
import type { MemberMomentCommentDTO } from '@/components/chat/types';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string; momentId: string }> }
) {
  try {
    const { slug, memberId: rawMemberId, momentId: rawMomentId } =
      await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const ownerId = Number(rawMemberId);
    const momentId = Number(rawMomentId);
    if (!Number.isSafeInteger(ownerId) || !Number.isSafeInteger(momentId)) {
      return NextResponse.json({ error: 'بيانات غير صالحة' }, { status: 400 });
    }

    const member = await scope.getMemberById(authCtx.memberId);
    if (member?.isMutedUntil && member.isMutedUntil > new Date()) {
      return NextResponse.json(
        { error: 'أنت مكتوم مؤقتاً ولا يمكنك التعليق حالياً' },
        { status: 403 }
      );
    }

    const [moment] = await db
      .select()
      .from(memberMoments)
      .where(
        and(
          eq(memberMoments.tenantId, tenant.id),
          eq(memberMoments.id, momentId),
          eq(memberMoments.authorMemberId, ownerId)
        )
      )
      .limit(1);
    if (!moment) {
      return NextResponse.json({ error: 'اللحظة غير موجودة' }, { status: 404 });
    }

    if (ownerId !== authCtx.memberId && authCtx.platformRole !== 'super_admin') {
      const [blocked] = await db
        .select({ id: memberMomentBlocks.id })
        .from(memberMomentBlocks)
        .where(
          and(
            eq(memberMomentBlocks.tenantId, tenant.id),
            eq(memberMomentBlocks.ownerMemberId, ownerId),
            eq(memberMomentBlocks.blockedMemberId, authCtx.memberId)
          )
        )
        .limit(1);
      if (blocked) {
        return NextResponse.json(
          { error: 'لا يمكنك التعليق على لحظات هذا العضو', code: 'MOMENTS_BLOCKED' },
          { status: 403 }
        );
      }
    }

    const [settings, activePurchases] = await Promise.all([
      scope.getSettings(),
      scope.listActivePurchasesForMember(authCtx.memberId),
    ]);
    const pmCfg = normalizeProfileMomentsConfig(settings?.profileMomentsConfigJson);
    const isExempt = isExemptFromLikeGates(authCtx);

    if (!isExempt && !pmCfg.enabled) {
      return NextResponse.json(
        { error: 'قسم اللحظات والتعليقات متوقف مؤقتاً من إدارة الشات' },
        { status: 403 }
      );
    }
    if (!isExempt && authCtx.isGuest && !pmCfg.allowGuestsComments) {
      return NextResponse.json(
        { error: 'التعليق على اللحظات متاح للأعضاء المسجلين فقط — سجّل عضويتك مجاناً!' },
        { status: 403 }
      );
    }

    const commentGate = checkLikeRequirement({
      actor: authCtx,
      currentLikes: member?.likesCount ?? 0,
      rawRequirements: settings?.likeRequirementsJson,
      feature: 'momentComment',
      extraMinimum: pmCfg.minLikesMomentComment,
      activePurchases,
    });
    if (!commentGate.allowed) {
      return NextResponse.json(
        { error: commentGate.error, code: 'MIN_LIKES_REQUIRED' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as { content?: string };
    let content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return NextResponse.json({ error: 'اكتب تعليقاً قبل الإرسال' }, { status: 400 });
    }
    const charCheck = checkCharLimit({
      text: content,
      channel: 'comment',
      likesCount: member?.likesCount ?? 0,
      isExempt,
      rawConfig: settings?.charLimitsJson,
      bonusChars: getCharBonusFromPurchases(activePurchases),
    });
    if (!charCheck.ok) {
      return NextResponse.json(
        { error: charCheck.error, code: 'CHAR_LIMIT_EXCEEDED', maxChars: charCheck.maxChars },
        { status: 400 }
      );
    }

    const filters = await scope.listWordFilters();
    const matched = matchWordFilters(content, filters);
    if (matched.matched) {
      if (matched.blocked) {
        return NextResponse.json(
          { error: 'التعليق يحتوي على كلمات غير مسموح بها' },
          { status: 400 }
        );
      }
      content = matched.sanitizedText;
    }

    const now = new Date();
    const [inserted] = await db.insert(memberMomentComments).values({
      tenantId: tenant.id,
      momentId,
      authorMemberId: authCtx.memberId,
      content,
      createdAt: now,
    });

    const [cntRow] = await db
      .select({ total: count() })
      .from(memberMomentComments)
      .where(
        and(
          eq(memberMomentComments.tenantId, tenant.id),
          eq(memberMomentComments.momentId, momentId)
        )
      );
    const commentsCount = Number(cntRow?.total ?? 0);

    await db
      .update(memberMoments)
      .set({ commentsCount })
      .where(and(eq(memberMoments.tenantId, tenant.id), eq(memberMoments.id, momentId)));

    const authorsMap = await resolveSocialAuthorsMap(tenant.id, [authCtx.memberId]);
    const author = authorsMap.get(authCtx.memberId);

    const dto: MemberMomentCommentDTO = {
      id: Number(inserted.insertId),
      momentId,
      authorMemberId: authCtx.memberId,
      authorNickname: author?.decoratedNick ?? authCtx.decoratedNick,
      authorAvatarMediaId: author?.avatarMediaId ?? null,
      authorNickColor: author?.nickColor ?? '#38bdf8',
      authorRankNameAr: author?.rankNameAr ?? 'عضو',
      content,
      canDelete: true,
      createdAt: now.toISOString(),
    };

    return NextResponse.json({ ok: true, comment: dto, commentsCount }, { status: 201 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
