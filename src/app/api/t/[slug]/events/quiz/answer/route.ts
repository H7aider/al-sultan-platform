import { NextResponse } from 'next/server';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '@/db';
import { eventEntries, events, tenantMembers } from '@/db/schema';
import { normalizeArabicText } from '@/lib/arabic';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  awardMemberBadge,
  executeRivalKick,
  getSocialRouteParams,
  isDuplicateKeyError,
  parseJsonBodySafe,
  parsePositiveInt,
  resolveSocialDefaultRoomId,
  SOCIAL_BADGE_KEYS,
} from '@/components/social/server/social-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const parsedBody = await parseJsonBodySafe<{
      eventId?: unknown;
      selectedIndex?: unknown;
      answer?: unknown;
      targetKickMemberId?: unknown;
    }>(req);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const eventId = parsePositiveInt(body.eventId);
    if (!eventId) {
      return NextResponse.json(
        { error: 'معرف المسابقة غير صالح', code: 'INVALID_EVENT_ID' },
        { status: 400 }
      );
    }

    const hasSelectedIndex = typeof body.selectedIndex === 'number';
    const hasTextAnswer =
      typeof body.answer === 'string' && body.answer.trim().length > 0;

    if (!hasSelectedIndex && !hasTextAnswer) {
      return NextResponse.json(
        { error: 'يرجى اختيار إجابة أو كتابتها', code: 'MISSING_ANSWER' },
        { status: 400 }
      );
    }

    const targetKickMemberId =
      body.targetKickMemberId !== undefined && body.targetKickMemberId !== null
        ? parsePositiveInt(body.targetKickMemberId)
        : null;

    const now = new Date();

    const txResult = await db.transaction(async (tx) => {
      const [ev] = await tx
        .select()
        .from(events)
        .where(and(eq(events.tenantId, tenant.id), eq(events.id, eventId)))
        .limit(1);

      if (!ev) {
        return {
          status: 404 as const,
          code: 'EVENT_NOT_FOUND',
          error: 'المسابقة غير موجودة',
        };
      }

      if (ev.kind !== 'quiz' && ev.kind !== 'kick_rival') {
        return {
          status: 400 as const,
          code: 'NOT_A_QUIZ',
          error: 'هذه الفعالية ليست مسابقة أسئلة',
        };
      }

      if (ev.status !== 'active') {
        return {
          status: 409 as const,
          code: 'EVENT_ENDED',
          error: 'انتهت هذه المسابقة بالفعل',
        };
      }

      if (ev.endsAt && ev.endsAt <= now) {
        await tx
          .update(events)
          .set({ status: 'ended' })
          .where(and(eq(events.tenantId, tenant.id), eq(events.id, ev.id)));
        return {
          status: 410 as const,
          code: 'EVENT_EXPIRED',
          error: 'انتهى وقت المسابقة',
        };
      }

      const [existingEntry] = await tx
        .select({ id: eventEntries.id })
        .from(eventEntries)
        .where(
          and(
            eq(eventEntries.tenantId, tenant.id),
            eq(eventEntries.eventId, ev.id),
            eq(eventEntries.memberId, authCtx.memberId)
          )
        )
        .limit(1);

      if (existingEntry) {
        return {
          status: 409 as const,
          code: 'ALREADY_ANSWERED',
          error: 'لقد شاركت في هذه المسابقة مسبقاً',
        };
      }

      const payload = ev.payloadJson ?? {};
      const options = Array.isArray(payload.options)
        ? payload.options.map((o) => String(o))
        : null;
      const correctIndex =
        typeof payload.correctIndex === 'number' ? payload.correctIndex : null;
      const textAnswerKey =
        typeof payload.answer === 'string' ? payload.answer.trim() : '';

      let isCorrect = false;
      let answerValue = '';

      if (options && correctIndex !== null) {
        if (hasSelectedIndex) {
          if (
            !Number.isInteger(body.selectedIndex) ||
            (body.selectedIndex as number) < 0 ||
            (body.selectedIndex as number) >= options.length
          ) {
            return {
              status: 400 as const,
              code: 'INVALID_OPTION_INDEX',
              error: 'رقم الخيار المحدد غير صالح',
            };
          }
          const idx = body.selectedIndex as number;
          isCorrect = idx === correctIndex;
          answerValue = String(idx);
        } else {
          const userAns = (body.answer as string).trim();
          const expectedOption = options[correctIndex] ?? '';
          isCorrect =
            normalizeArabicText(userAns) === normalizeArabicText(expectedOption) ||
            userAns === String(correctIndex);
          answerValue = userAns.slice(0, 255);
        }
      } else if (textAnswerKey.length > 0) {
        const userAns = hasTextAnswer
          ? (body.answer as string).trim()
          : String(body.selectedIndex);
        isCorrect =
          normalizeArabicText(userAns) === normalizeArabicText(textAnswerKey);
        answerValue = userAns.slice(0, 255);
      } else {
        return {
          status: 400 as const,
          code: 'MANUAL_QUIZ',
          error: 'هذه المسابقة تدار يدوياً ولا تحتوي على مفتاح إجابة آلي',
        };
      }

      if (!isCorrect) {
        try {
          await tx.insert(eventEntries).values({
            tenantId: tenant.id,
            eventId: ev.id,
            memberId: authCtx.memberId,
            answerValue,
            isCorrect: false,
            pointsEarned: 0,
            createdAt: now,
          });
        } catch (err) {
          if (isDuplicateKeyError(err)) {
            return {
              status: 409 as const,
              code: 'ALREADY_ANSWERED',
              error: 'لقد شاركت في هذه المسابقة مسبقاً',
            };
          }
          throw err;
        }
        return {
          status: 200 as const,
          won: false,
          correct: false,
          pointsAwarded: 0,
          canKickRival: false,
          event: ev,
        };
      }

      // Correct answer: atomically claim win
      const [winRes] = await tx
        .update(events)
        .set({
          winnerMemberId: authCtx.memberId,
          status: 'ended',
        })
        .where(
          and(
            eq(events.tenantId, tenant.id),
            eq(events.id, ev.id),
            eq(events.status, 'active'),
            isNull(events.winnerMemberId)
          )
        );

      if (winRes.affectedRows === 0) {
        return {
          status: 409 as const,
          code: 'EVENT_ALREADY_WON',
          error: 'سبقك عضو آخر بالإجابة الصحيحة والفوز بهذه الجولة',
        };
      }

      const rawReward = Number(payload.pointsReward ?? payload.rewardPoints ?? 50);
      const pointsAwarded = Number.isFinite(rawReward)
        ? Math.min(10000, Math.max(1, Math.trunc(rawReward)))
        : 50;

      try {
        await tx.insert(eventEntries).values({
          tenantId: tenant.id,
          eventId: ev.id,
          memberId: authCtx.memberId,
          answerValue,
          isCorrect: true,
          pointsEarned: pointsAwarded,
          createdAt: now,
        });
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          return {
            status: 409 as const,
            code: 'ALREADY_ANSWERED',
            error: 'لقد شاركت في هذه المسابقة مسبقاً',
          };
        }
        throw err;
      }

      await tx
        .update(tenantMembers)
        .set({ points: sql`${tenantMembers.points} + ${pointsAwarded}` })
        .where(
          and(
            eq(tenantMembers.tenantId, tenant.id),
            eq(tenantMembers.id, authCtx.memberId)
          )
        );

      return {
        status: 200 as const,
        won: true,
        correct: true,
        pointsAwarded,
        canKickRival:
          ev.kind === 'kick_rival' || payload.mode === 'kick_opponent',
        event: { ...ev, winnerMemberId: authCtx.memberId, status: 'ended' as const },
      };
    });

    if (txResult.status !== 200) {
      return NextResponse.json(
        { error: txResult.error, code: txResult.code },
        { status: txResult.status }
      );
    }

    if (!txResult.won) {
      return NextResponse.json({
        won: false,
        correct: false,
        pointsAwarded: 0,
        canKickRival: false,
        event: {
          id: txResult.event.id,
          kind: txResult.event.kind,
          title: txResult.event.title,
          status: txResult.event.status,
          winnerMemberId: txResult.event.winnerMemberId,
        },
      });
    }

    await awardMemberBadge(
      tenant.id,
      authCtx.memberId,
      SOCIAL_BADGE_KEYS.QUIZ_CHAMPION
    );

    const member = await scope.getMemberById(authCtx.memberId);
    const announceRoomId =
      txResult.event.roomId ??
      member?.currentRoomId ??
      (await resolveSocialDefaultRoomId(scope));

    if (announceRoomId) {
      await scope.insertMessage({
        roomId: announceRoomId,
        senderMemberId: authCtx.memberId,
        senderNickSnapshot: 'بوت الفعاليات 🏆',
        kind: 'quiz',
        content: `🎉 فاز ${authCtx.decoratedNick} في مسابقة (${txResult.event.title}) وحصل على +${txResult.pointsAwarded} نقطة!`,
      });
    }

    let kickedMemberId: number | null = null;
    if (txResult.canKickRival && targetKickMemberId) {
      const kickOutcome = await executeRivalKick(
        authCtx,
        txResult.event.id,
        targetKickMemberId
      );
      if (kickOutcome.ok) {
        kickedMemberId = kickOutcome.kickedMemberId;
      }
    }

    return NextResponse.json({
      won: true,
      correct: true,
      pointsAwarded: txResult.pointsAwarded,
      canKickRival: txResult.canKickRival && kickedMemberId === null,
      kickedMemberId,
      event: {
        id: txResult.event.id,
        kind: txResult.event.kind,
        title: txResult.event.title,
        status: txResult.event.status,
        winnerMemberId: txResult.event.winnerMemberId,
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
