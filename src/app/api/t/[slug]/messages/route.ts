import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { messages } from '@/db/schema';
import { authErrorResponse, requireTenantAuth, verifyPassword } from '@/lib/auth';
import { matchWordFilters } from '@/lib/arabic';
import { checkCharLimit } from '@/lib/char-limits';
import {
  checkLikeRequirement,
  getCharBonusFromPurchases,
  isExemptFromLikeGates,
} from '@/lib/like-gates';
import { fetchTenantMedia } from '@/lib/media';
import { hasPermission } from '@/lib/permissions';
import {
  checkRoomKickBan,
  countRoomOnlineMembers,
  getRouteParams,
  mapMessageToDTO,
  releaseMemberMics,
  resolveDefaultRoomId,
  resolveMemberEffectiveRank,
  toPlatformBadge,
} from '@/components/chat/server/chat-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const url = new URL(req.url);
    const member = await scope.getMemberById(authCtx.memberId);
    const defaultRoomId = await resolveDefaultRoomId(scope);
    const roomIdParam = Number(url.searchParams.get('roomId') || 0);
    const roomId = roomIdParam > 0 ? roomIdParam : member?.currentRoomId ?? defaultRoomId;
    const afterId = Math.max(0, Math.trunc(Number(url.searchParams.get('afterId') || 0) || 0));

    if (!roomId) {
      return NextResponse.json({ messages: [] });
    }

    const room = await scope.getRoomById(roomId);
    if (!room) {
      return NextResponse.json(
        { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (authCtx.platformRole !== 'super_admin') {
      const kick = await checkRoomKickBan(tenant.id, authCtx.memberId, roomId);
      if (kick) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية قراءة هذه الغرفة', code: 'ROOM_ACCESS_DENIED' },
          { status: 403 }
        );
      }
      const bypass =
        authCtx.rankWeight >= 100 || hasPermission(authCtx, 'MANAGE_ROOMS');
      if (
        !bypass &&
        member?.currentRoomId !== roomId &&
        (room.isPasswordProtected || (member?.likesCount ?? 0) < room.minLikes)
      ) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية قراءة هذه الغرفة', code: 'ROOM_ACCESS_DENIED' },
          { status: 403 }
        );
      }
    }

    const ignoredIds = new Set(await scope.listIgnoredIds(authCtx.memberId));
    const rows = await scope.listMessagesAfter(roomId, afterId, 60, {
      viewerMemberId: authCtx.memberId,
    });

    return NextResponse.json({
      messages: rows
        .filter((m) => !ignoredIds.has(m.senderMemberId))
        .map(mapMessageToDTO),
    });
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
    const { scope, tenant } = authCtx;

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json(
        { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
        { status: 404 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      roomId?: number;
      password?: string;
      kind?: 'text' | 'image';
      content?: string;
      mediaId?: string | null;
      replyToMessageId?: number | null;
      whisperTargetMemberId?: number | null;
      mentions?: string[];
    };

    const defaultRoomId = await resolveDefaultRoomId(scope);
    const roomId =
      typeof body.roomId === 'number' && body.roomId > 0
        ? body.roomId
        : member.currentRoomId ?? defaultRoomId;

    if (!roomId) {
      return NextResponse.json(
        { error: 'لا توجد غرفة نشطة للإرسال', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    const room = await scope.getRoomById(roomId);
    if (!room) {
      return NextResponse.json(
        { error: 'الغرفة غير موجودة', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (authCtx.platformRole !== 'super_admin') {
      const kick = await checkRoomKickBan(tenant.id, authCtx.memberId, roomId);
      if (kick) {
        return NextResponse.json(
          { error: kick.reason || 'تم طردك من هذه الغرفة', code: 'ROOM_KICKED' },
          { status: 403 }
        );
      }

      const canBypassGates =
        authCtx.rankWeight >= 100 || hasPermission(authCtx, 'MANAGE_ROOMS');

      if (!canBypassGates && member.currentRoomId !== roomId) {
        if (member.likesCount < room.minLikes) {
          return NextResponse.json(
            {
              error: `يتطلب الإرسال في هذه الغرفة ${room.minLikes} إعجاب على الأقل`,
              code: 'MIN_LIKES_REQUIRED',
            },
            { status: 403 }
          );
        }
        if (room.isPasswordProtected) {
          const providedPwd = typeof body.password === 'string' ? body.password : '';
          const pwdValid =
            Boolean(room.passwordHash) &&
            providedPwd.length > 0 &&
            (await verifyPassword(providedPwd, room.passwordHash!));
          if (!pwdValid) {
            return NextResponse.json(
              {
                error: 'لا تملك صلاحية الإرسال في هذه الغرفة المحمية',
                code: 'ROOM_PASSWORD_REQUIRED',
              },
              { status: 403 }
            );
          }
        }
        const currentCount = await countRoomOnlineMembers(tenant.id, roomId);
        if (currentCount >= room.maxUsers) {
          return NextResponse.json(
            { error: 'الغرفة ممتلئة حالياً', code: 'ROOM_FULL' },
            { status: 403 }
          );
        }
      }

      if (member.isMutedUntil && member.isMutedUntil > new Date()) {
        return NextResponse.json(
          {
            error: 'أنت مكتوم كتابياً مؤقتاً ولا يمكنك إرسال الرسائل حالياً',
            code: 'MEMBER_MUTED',
            details: { isMutedUntil: member.isMutedUntil.toISOString() },
          },
          { status: 403 }
        );
      }

      if (
        room.isFrozen &&
        authCtx.rankWeight < 50 &&
        !hasPermission(authCtx, 'FREEZE_ROOM')
      ) {
        return NextResponse.json(
          { error: 'الغرفة مجمدة مؤقتاً — الكتابة متاحة للإدارة فقط', code: 'ROOM_FROZEN' },
          { status: 403 }
        );
      }

      const slowSec = Number(room.slowModeSeconds ?? 0);
      if (
        slowSec > 0 &&
        authCtx.rankWeight < 50 &&
        !hasPermission(authCtx, 'FREEZE_ROOM')
      ) {
        const [lastOwn] = await db
          .select({ createdAt: messages.createdAt })
          .from(messages)
          .where(
            and(
              eq(messages.tenantId, tenant.id),
              eq(messages.roomId, roomId),
              eq(messages.senderMemberId, authCtx.memberId),
              eq(messages.isDeleted, false)
            )
          )
          .orderBy(desc(messages.id))
          .limit(1);
        if (lastOwn) {
          const elapsedMs = Date.now() - lastOwn.createdAt.getTime();
          if (elapsedMs < slowSec * 1000) {
            const waitSec = Math.max(1, Math.ceil((slowSec * 1000 - elapsedMs) / 1000));
            return NextResponse.json(
              {
                error: `🐢 الوضع البطيء مفعّل — يرجى الانتظار ${waitSec} ثانية قبل إرسال رسالتك التالية`,
                code: 'SLOW_MODE_ACTIVE',
                details: { retryAfterSeconds: waitSec, slowModeSeconds: slowSec },
              },
              { status: 429 }
            );
          }
        }
      }
    }

    const [settings, activePurchases] = await Promise.all([
      scope.getSettings(),
      scope.listActivePurchasesForMember(authCtx.memberId),
    ]);

    const rawContent = typeof body.content === 'string' ? body.content.trim() : '';
    if (rawContent.length > 0) {
      const charCheck = checkCharLimit({
        text: rawContent,
        channel: 'publicChat',
        likesCount: member.likesCount,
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

    if (kind === 'image' || verifiedMediaId) {
      const imgGate = checkLikeRequirement({
        actor: authCtx,
        currentLikes: member.likesCount,
        rawRequirements: settings?.likeRequirementsJson,
        feature: 'chatImage',
        activePurchases,
      });
      const canSendPublicImage =
        authCtx.platformRole === 'super_admin' ||
        authCtx.rankWeight >= 100 ||
        hasPermission(authCtx, 'SEND_PUBLIC_IMAGE') ||
        (imgGate.allowed && imgGate.unlockedBy === 'store');
      if (!canSendPublicImage) {
        return NextResponse.json(
          {
            error: 'لا تملك صلاحية إرسال الصور في الشات العام — متاح للرتب المصرح لها أو عبر تذكرة المتجر 🛍️',
            code: 'SEND_PUBLIC_IMAGE_FORBIDDEN',
          },
          { status: 403 }
        );
      }
      if (!imgGate.allowed) {
        return NextResponse.json(
          { error: imgGate.error, code: 'MIN_LIKES_REQUIRED' },
          { status: 403 }
        );
      }
    }

    let verifiedWhisperTargetId: number | null = null;
    if (body.whisperTargetMemberId !== undefined && body.whisperTargetMemberId !== null) {
      if (!hasPermission(authCtx, 'GHOST_WHISPER')) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية الهمس السري داخل الشات العام', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      const wId = Number(body.whisperTargetMemberId);
      if (!Number.isSafeInteger(wId) || wId <= 0 || wId === authCtx.memberId) {
        return NextResponse.json(
          { error: 'العضو المستهدف للهمسة غير صالح', code: 'INVALID_TARGET' },
          { status: 400 }
        );
      }
      const wTarget = await scope.getMemberById(wId);
      if (!wTarget || !wTarget.isActive) {
        return NextResponse.json(
          { error: 'العضو المستهدف للهمسة غير موجود', code: 'TARGET_NOT_FOUND' },
          { status: 404 }
        );
      }
      verifiedWhisperTargetId = wTarget.id;
    }

    if (kind !== 'image' && rawContent.length === 0) {
      return NextResponse.json(
        { error: 'لا يمكن إرسال رسالة فارغة', code: 'EMPTY_MESSAGE' },
        { status: 400 }
      );
    }

    let finalContent = rawContent;
    let warningMessage: string | null = null;

    if (rawContent.length > 0) {
      const filters = await scope.listWordFilters(true);
      const wf = matchWordFilters(rawContent, filters);

      if (wf.matched) {
        if (wf.highestAction === 'ban' && authCtx.platformRole !== 'super_admin') {
          await scope.createBan({
            targetMemberId: member.id,
            targetUsername: member.username,
            targetNickname: member.nickname,
            banIpHash: member.lastIpHash,
            banFingerprint: member.deviceFingerprint,
            banType: 'combined',
            reason: 'حظر تلقائي: مخالفة فلتر الكلمات المحظورة',
          });
          await scope.revokeAllMemberSessions(member.id);
          await releaseMemberMics(tenant.id, member.id);
          await scope.updateMember(member.id, { currentRoomId: null });
          await scope.writeAuditLog({
            actorMemberId: member.id,
            actorLabel: 'نظام الفلترة التلقائي',
            action: 'word_filter_ban',
            targetType: 'member',
            targetId: String(member.id),
            targetLabel: member.nickname,
            reason: 'مخالفة فلتر الكلمات',
            metadataJson: { matches: wf.matches },
          });
          return NextResponse.json(
            {
              error: 'تم حظرك تلقائياً بسبب إرسال كلمات محظورة',
              code: 'WORD_FILTER_BAN',
            },
            { status: 403 }
          );
        }

        if (wf.highestAction === 'mute' && authCtx.platformRole !== 'super_admin') {
          const mins = wf.muteDurationMinutes ?? 15;
          const mutedUntil = new Date(Date.now() + mins * 60_000);
          await scope.updateMember(member.id, { isMutedUntil: mutedUntil });
          await scope.createAlert({
            toMemberId: member.id,
            isOfficialWarning: true,
            message: `تم كتمك تلقائياً لمدة ${mins} دقيقة بسبب مخالفة فلتر الكلمات`,
          });
          await scope.writeAuditLog({
            actorMemberId: member.id,
            actorLabel: 'نظام الفلترة التلقائي',
            action: 'word_filter_mute',
            targetType: 'member',
            targetId: String(member.id),
            targetLabel: member.nickname,
            reason: `كتم تلقائي ${mins} دقيقة`,
            metadataJson: { matches: wf.matches },
          });
          return NextResponse.json(
            {
              error: `تم كتمك تلقائياً لمدة ${mins} دقيقة لمخالفة فلتر الكلمات`,
              code: 'WORD_FILTER_MUTED',
            },
            { status: 403 }
          );
        }

        if (wf.highestAction === 'block' && authCtx.platformRole !== 'super_admin') {
          return NextResponse.json(
            {
              error: 'الرسالة تحتوي على كلمات محظورة ولا يمكن إرسالها',
              code: 'WORD_FILTER_BLOCKED',
            },
            { status: 400 }
          );
        }

        if (wf.highestAction === 'warn') {
          warningMessage = 'تنبيه: تحتوي رسالتك على ألفاظ خاضعة للمراقبة';
          await scope.createAlert({
            toMemberId: member.id,
            isOfficialWarning: true,
            message: warningMessage,
          });
        }

        finalContent = wf.sanitizedText;
      }
    }

    const ranksList = await scope.listRanks();
    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
    const effRank = resolveMemberEffectiveRank(
      member,
      ranksMap,
      authCtx.platformRole === 'super_admin' || authCtx.platformRole === 'support'
        ? authCtx.platformRole
        : null
    );

    let verifiedReplyToId: number | null = null;
    if (body.replyToMessageId !== undefined && body.replyToMessageId !== null) {
      const candidateReplyId = Number(body.replyToMessageId);
      if (!Number.isSafeInteger(candidateReplyId) || candidateReplyId <= 0) {
        return NextResponse.json(
          { error: 'معرف الرسالة المقتبسة غير صالح', code: 'INVALID_REPLY_TARGET' },
          { status: 400 }
        );
      }
      const parentMsg = await scope.getMessageById(candidateReplyId, roomId);
      if (!parentMsg) {
        return NextResponse.json(
          { error: 'الرسالة المراد الرد عليها غير موجودة في هذه الغرفة', code: 'REPLY_TARGET_NOT_FOUND' },
          { status: 404 }
        );
      }
      verifiedReplyToId = parentMsg.id;
    }

    const mentionsJson = Array.isArray(body.mentions)
      ? body.mentions.filter((m): m is string => typeof m === 'string').slice(0, 10)
      : null;

    const inserted = await scope.insertMessage({
      roomId,
      senderMemberId: member.id,
      senderNickSnapshot: member.decoratedNick ?? member.nickname,
      senderRankSnapshot: effRank.rankNameAr,
      senderColorSnapshot: member.nickColor,
      senderFontSnapshot: member.fontFamily || 'cairo',
      platformBadge: toPlatformBadge(authCtx.platformRole),
      kind,
      content: finalContent || (kind === 'image' ? '📷 صورة' : ''),
      mediaId: verifiedMediaId,
      replyToMessageId: verifiedReplyToId,
      whisperTargetMemberId: verifiedWhisperTargetId,
      mentionsJson,
    });

    await scope.updateRoom(roomId, { lastActivityAt: new Date() });
    void scope.touchActivity(member.id);
    void scope.recordDailyActivity(member.id, 'message');

    if (member.isWatched) {
      await scope.writeWatchLog({
        targetMemberId: member.id,
        eventType: 'message',
        summary: `أرسل رسالة في (${room.name}): ${(finalContent || '[صورة]').slice(0, 120)}`,
        roomId,
      });
    }

    return NextResponse.json(
      {
        message: mapMessageToDTO(inserted),
        warning: warningMessage,
      },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
