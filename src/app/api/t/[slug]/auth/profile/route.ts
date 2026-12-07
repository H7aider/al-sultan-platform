import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { matchWordFilters } from '@/lib/arabic';
import { checkCharLimit } from '@/lib/char-limits';
import {
  checkLikeRequirement,
  getCharBonusFromPurchases,
  hasStoreUnlockForFeature,
  isExemptFromLikeGates,
  normalizeLikeRequirements,
} from '@/lib/like-gates';
import { normalizeChatFontId, normalizeChatFontSize } from '@/lib/chat-fonts';
import { fetchTenantMedia } from '@/lib/media';
import { normalizeNickGradient } from '@/lib/name-gradients';
import { hasPermission } from '@/lib/permissions';
import {
  getRouteParams,
  serializeNameGiftRow,
  serializeSelfContext,
} from '@/components/chat/server/chat-helpers';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      nickname?: string;
      decoratedNick?: string | null;
      nickColor?: string;
      msgColor?: string;
      msgBg?: string | null;
      rowBgColor?: string | null;
      nickGradient?: string | null;
      fontFamily?: string;
      fontSize?: number;
      statusBio?: string | null;
      country?: string;
      avatarMediaId?: string | null;
      coverMediaId?: string | null;
      pmDisabled?: boolean;
      alertsDisabled?: boolean;
      isAway?: boolean;
    };

    const patch: Record<string, unknown> = {};
    const [filters, settings, activePurchases] = await Promise.all([
      scope.listWordFilters(true),
      scope.getSettings(),
      scope.listActivePurchasesForMember(authCtx.memberId),
    ]);

    const wantsNickChange =
      (typeof body.nickname === 'string' && body.nickname.trim() !== member.nickname) ||
      (body.decoratedNick !== undefined &&
        (body.decoratedNick?.trim() || member.nickname) !==
          (member.decoratedNick ?? member.nickname));

    const wantsBioChange =
      body.statusBio !== undefined &&
      (body.statusBio?.trim() || null) !== (member.statusBio ?? null);

    if (wantsNickChange) {
      const nickGate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: member.likesCount,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'nickChange',
        activePurchases,
      });
      if (!nickGate.allowed) {
        return NextResponse.json(
          { error: nickGate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }

    if (wantsNickChange || wantsBioChange) {
      const gate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: member.likesCount,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'profileEdit',
        activePurchases,
      });
      if (!gate.allowed) {
        return NextResponse.json(
          { error: gate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }

    if (wantsBioChange && typeof body.statusBio === 'string' && body.statusBio.trim().length > 0) {
      const bioCharCheck = checkCharLimit({
        text: body.statusBio.trim(),
        channel: 'bio',
        likesCount: member.likesCount,
        isExempt: isExemptFromLikeGates(authCtx),
        rawConfig: settings?.charLimitsJson,
        bonusChars: getCharBonusFromPurchases(activePurchases),
      });
      if (!bioCharCheck.ok) {
        return NextResponse.json(
          { error: bioCharCheck.error, code: 'CHAR_LIMIT_EXCEEDED', maxChars: bioCharCheck.maxChars },
          { status: 400 }
        );
      }
    }

    if (
      body.avatarMediaId !== undefined &&
      body.avatarMediaId !== null &&
      body.avatarMediaId !== '' &&
      body.avatarMediaId !== member.avatarMediaId
    ) {
      const gate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: member.likesCount,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'avatar',
        activePurchases,
      });
      if (!gate.allowed) {
        return NextResponse.json(
          { error: gate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }

    if (typeof body.nickname === 'string') {
      const trimmed = body.nickname.trim();
      if (trimmed.length < 2 || trimmed.length > 40) {
        return NextResponse.json(
          { error: 'الاسم المستعار يجب أن يكون بين حرفين و40 حرفاً', code: 'INVALID_NICKNAME' },
          { status: 400 }
        );
      }
      const wf = matchWordFilters(trimmed, filters);
      if (wf.blocked) {
        return NextResponse.json(
          { error: 'الاسم المستعار يحتوي على كلمات غير مسموح بها', code: 'WORD_FILTER_BLOCKED' },
          { status: 400 }
        );
      }
      const finalNick = wf.sanitizedText.trim();
      if (finalNick.length < 2 || finalNick.length > 40) {
        return NextResponse.json(
          {
            error: 'الاسم المستعار غير صالح أو قصير جداً بعد التصفية (يجب أن يكون حرفين على الأقل)',
            code: 'INVALID_NICKNAME',
          },
          { status: 400 }
        );
      }
      patch.nickname = finalNick;
      const prev = Array.isArray(member.previousNicksJson)
        ? [...member.previousNicksJson]
        : [];
      if (!prev.includes(member.nickname)) prev.push(member.nickname);
      if (!prev.includes(finalNick)) prev.push(finalNick);
      patch.previousNicksJson = prev.slice(-20);
      if (body.decoratedNick === undefined) {
        patch.decoratedNick = finalNick;
      }
    }

    if (body.decoratedNick !== undefined) {
      if (body.decoratedNick === null || body.decoratedNick.trim() === '') {
        patch.decoratedNick = (patch.nickname as string | undefined) ?? member.nickname;
      } else {
        const trimmedDec = body.decoratedNick.trim().slice(0, 120);
        const wf = matchWordFilters(trimmedDec, filters);
        if (wf.blocked) {
          return NextResponse.json(
            { error: 'الزخرفة تحتوي على كلمات غير مسموح بها', code: 'WORD_FILTER_BLOCKED' },
            { status: 400 }
          );
        }
        const cleanDec = wf.sanitizedText.trim();
        if (cleanDec.length < 2) {
          return NextResponse.json(
            {
              error: 'الاسم المزخرف غير صالح أو قصير جداً بعد التصفية',
              code: 'INVALID_NICKNAME',
            },
            { status: 400 }
          );
        }
        patch.decoratedNick = cleanDec;
      }
    }

    if (typeof body.nickColor === 'string' && HEX_COLOR_RE.test(body.nickColor.trim())) {
      patch.nickColor = body.nickColor.trim();
    }
    if (typeof body.msgColor === 'string' && HEX_COLOR_RE.test(body.msgColor.trim())) {
      patch.msgColor = body.msgColor.trim();
    }
    if (body.fontFamily !== undefined) {
      patch.fontFamily = normalizeChatFontId(body.fontFamily);
    }
    if (body.fontSize !== undefined) {
      patch.fontSize = normalizeChatFontSize(body.fontSize);
    }
    if (body.msgBg === null || body.msgBg === '') {
      patch.msgBg = null;
    } else if (typeof body.msgBg === 'string' && HEX_COLOR_RE.test(body.msgBg.trim())) {
      patch.msgBg = body.msgBg.trim();
    }

    if (body.rowBgColor === null || body.rowBgColor === '') {
      patch.rowBgColor = null;
    } else if (typeof body.rowBgColor === 'string' && HEX_COLOR_RE.test(body.rowBgColor.trim())) {
      patch.rowBgColor = body.rowBgColor.trim();
    }

    const likeReqs = normalizeLikeRequirements(settings?.likeRequirementsJson);
    const hasGradientUnlock =
      hasStoreUnlockForFeature(activePurchases, 'animatedGradient') ||
      (likeReqs.animatedGradient > 0 && member.likesCount >= likeReqs.animatedGradient);
    const canUseAnimatedGradient =
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 100 ||
      hasPermission(authCtx, 'ANIMATED_GRADIENT_NAME') ||
      hasGradientUnlock;

    if (body.nickGradient !== undefined) {
      if (body.nickGradient === null || body.nickGradient === '') {
        patch.nickGradient = null;
      } else {
        if (!canUseAnimatedGradient) {
          return NextResponse.json(
            {
              error: 'الاسم المتدرّج المتحرك متاح لأصحاب الصلاحية أو عبر الشراء من متجر النقاط ✨',
              code: 'ANIMATED_GRADIENT_FORBIDDEN',
            },
            { status: 403 }
          );
        }
        const normalizedGrad = normalizeNickGradient(body.nickGradient);
        if (!normalizedGrad) {
          return NextResponse.json(
            { error: 'نمط التدرج المتحرك غير صالح', code: 'INVALID_GRADIENT' },
            { status: 400 }
          );
        }
        patch.nickGradient = normalizedGrad;
      }
    }

    if (body.statusBio !== undefined) {
      if (body.statusBio === null || body.statusBio.trim() === '') {
        patch.statusBio = null;
      } else {
        const bio = body.statusBio.trim().slice(0, 200);
        const wf = matchWordFilters(bio, filters);
        if (wf.blocked) {
          return NextResponse.json(
            { error: 'الحالة الشخصية تحتوي على كلمات غير مسموح بها', code: 'WORD_FILTER_BLOCKED' },
            { status: 400 }
          );
        }
        patch.statusBio = wf.sanitizedText;
      }
    }

    if (typeof body.country === 'string' && /^[A-Z]{2,8}$/i.test(body.country.trim())) {
      patch.country = body.country.trim().toUpperCase();
    }

    if (body.avatarMediaId !== undefined) {
      if (body.avatarMediaId === null || body.avatarMediaId === '') {
        patch.avatarMediaId = null;
      } else {
        const media = await fetchTenantMedia(scope, body.avatarMediaId);
        if (!media) {
          return NextResponse.json(
            { error: 'الصورة الشخصية غير موجودة في هذا الشات', code: 'MEDIA_NOT_FOUND' },
            { status: 404 }
          );
        }
        patch.avatarMediaId = media.id;
      }
    }

    if (body.coverMediaId !== undefined) {
      if (body.coverMediaId === null || body.coverMediaId === '') {
        patch.coverMediaId = null;
      } else {
        const media = await fetchTenantMedia(scope, body.coverMediaId);
        if (!media) {
          return NextResponse.json(
            { error: 'صورة الغلاف غير موجودة في هذا الشات', code: 'MEDIA_NOT_FOUND' },
            { status: 404 }
          );
        }
        patch.coverMediaId = media.id;
      }
    }

    if (typeof body.pmDisabled === 'boolean') {
      patch.pmDisabled = body.pmDisabled;
    }
    if (typeof body.alertsDisabled === 'boolean') {
      patch.alertsDisabled = body.alertsDisabled;
    }
    if (typeof body.isAway === 'boolean') {
      patch.isAway = body.isAway;
      patch.awaySinceAt = body.isAway ? new Date() : null;
      if (!body.isAway) {
        patch.lastActivityAt = new Date();
      }
    }

    const updated =
      Object.keys(patch).length > 0
        ? await scope.updateMember(authCtx.memberId, patch)
        : member;

    const finalMember = updated ?? member;
    const [ranksList, activeGiftRow] = await Promise.all([
      scope.listRanks(),
      finalMember.activeNameGiftId
        ? scope.getNameGiftById(finalMember.activeNameGiftId)
        : Promise.resolve(null),
    ]);
    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));

    return NextResponse.json({
      ok: true,
      self: serializeSelfContext(authCtx, finalMember, ranksMap, {
        canUseAnimatedGradient,
        nameGift: activeGiftRow ? serializeNameGiftRow(activeGiftRow, authCtx.tenant.slug) : null,
      }),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
