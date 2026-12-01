import { NextResponse } from 'next/server';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from '@/db';
import { eventEntries, events, gifts, giftTransactions } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  buildWheelState,
  canManageEvents,
  getSocialRouteParams,
  parsePositiveInt,
  redactEventPayloadForViewer,
  resolveSocialAuthorsMap,
} from '@/components/social/server/social-helpers';
import type {
  GiftTransactionDTO,
  PollResultsDTO,
  SocialEventDTO,
} from '@/components/social/types';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const url = new URL(req.url);
    const roomId = parsePositiveInt(url.searchParams.get('roomId'));

    const eventConds = [eq(events.tenantId, tenant.id)];
    if (roomId) {
      eventConds.push(or(eq(events.roomId, roomId), isNull(events.roomId))!);
    }

    const [eventRows, member, giftRows, recentGiftTxRows] = await Promise.all([
      db
        .select()
        .from(events)
        .where(and(...eventConds))
        .orderBy(desc(events.id))
        .limit(40),
      scope.getMemberById(authCtx.memberId),
      scope.listGifts(),
      db
        .select()
        .from(giftTransactions)
        .where(eq(giftTransactions.tenantId, tenant.id))
        .orderBy(desc(giftTransactions.id))
        .limit(15),
    ]);

    const eventIds = eventRows.map((e) => e.id);
    const entriesRows =
      eventIds.length > 0
        ? await db
            .select()
            .from(eventEntries)
            .where(
              and(
                eq(eventEntries.tenantId, tenant.id),
                inArray(eventEntries.eventId, eventIds)
              )
            )
        : [];

    const entriesByEvent = new Map<number, typeof entriesRows>();
    for (const ent of entriesRows) {
      const list = entriesByEvent.get(ent.eventId) ?? [];
      list.push(ent);
      entriesByEvent.set(ent.eventId, list);
    }

    const memberIdsToResolve = [
      ...eventRows
        .map((e) => e.winnerMemberId)
        .filter((id): id is number => id !== null && id > 0),
      ...recentGiftTxRows.flatMap((tx) => [tx.senderMemberId, tx.receiverMemberId]),
    ];
    const authorsMap = await resolveSocialAuthorsMap(tenant.id, memberIdsToResolve);

    const canManage = canManageEvents(authCtx);
    const now = new Date();

    const eventDtos: SocialEventDTO[] = eventRows.map((e) => {
      const entries = entriesByEvent.get(e.id) ?? [];
      const userEnt = entries.find((ent) => ent.memberId === authCtx.memberId);
      const isExpired = e.endsAt !== null && e.endsAt <= now;
      const effectiveStatus: 'active' | 'ended' =
        e.status === 'active' && !isExpired ? 'active' : 'ended';

      let pollResults: PollResultsDTO | undefined;
      if (e.kind === 'poll') {
        const rawOpts = Array.isArray(e.payloadJson?.options)
          ? e.payloadJson.options.map((o) => String(o))
          : [];
        const counts = rawOpts.map(() => 0);
        let userVote: number | null = null;
        for (const ent of entries) {
          const idx = Number(ent.answerValue);
          if (Number.isInteger(idx) && idx >= 0 && idx < counts.length) {
            counts[idx] += 1;
            if (ent.memberId === authCtx.memberId) {
              userVote = idx;
            }
          }
        }
        const totalVotes = counts.reduce((a, b) => a + b, 0);
        const percentages = counts.map((c) =>
          totalVotes > 0 ? Math.round((c / totalVotes) * 100) : 0
        );
        pollResults = {
          options: rawOpts,
          counts,
          percentages,
          totalVotes,
          userVote,
        };
      }

      const isKickRivalEvent =
        e.kind === 'kick_rival' || e.payloadJson?.mode === 'kick_opponent';
      const canKickRival =
        isKickRivalEvent &&
        e.winnerMemberId === authCtx.memberId &&
        e.payloadJson?.rivalKickUsed !== true;

      return {
        id: e.id,
        roomId: e.roomId ?? null,
        kind: e.kind,
        title: e.title,
        payloadJson: redactEventPayloadForViewer(
          { kind: e.kind, status: effectiveStatus, payloadJson: e.payloadJson },
          canManage
        ),
        status: effectiveStatus,
        winnerMemberId: e.winnerMemberId ?? null,
        winnerNickname: e.winnerMemberId
          ? authorsMap.get(e.winnerMemberId)?.decoratedNick ?? null
          : null,
        entriesCount: entries.length,
        userEntry: userEnt
          ? {
              answerValue: userEnt.answerValue,
              isCorrect: userEnt.isCorrect,
              pointsEarned: userEnt.pointsEarned,
            }
          : null,
        canKickRival,
        pollResults,
        endsAt: e.endsAt ? e.endsAt.toISOString() : null,
        createdAt: e.createdAt.toISOString(),
      };
    });

    const giftIds = Array.from(new Set(recentGiftTxRows.map((tx) => tx.giftId)));
    const allGiftRows =
      giftIds.length > 0
        ? await db
            .select()
            .from(gifts)
            .where(and(eq(gifts.tenantId, tenant.id), inArray(gifts.id, giftIds)))
        : [];
    const giftById = new Map(allGiftRows.map((g) => [g.id, g]));

    const recentGiftTransactions: GiftTransactionDTO[] = recentGiftTxRows.map((tx) => {
      const g = giftById.get(tx.giftId);
      const sender = authorsMap.get(tx.senderMemberId);
      const receiver = authorsMap.get(tx.receiverMemberId);
      return {
        id: tx.id,
        giftId: tx.giftId,
        giftName: g?.name ?? 'هدية',
        giftIconEmoji: g?.iconEmoji ?? '🎁',
        giftMediaId: g?.mediaId ?? null,
        senderMemberId: tx.senderMemberId,
        senderNickname: sender?.decoratedNick ?? 'عضو',
        receiverMemberId: tx.receiverMemberId,
        receiverNickname: receiver?.decoratedNick ?? 'عضو',
        note: tx.note,
        pointsAwarded: tx.pointsAwarded,
        createdAt: tx.createdAt.toISOString(),
      };
    });

    return NextResponse.json({
      events: eventDtos,
      wheel: buildWheelState(member?.lastDailyRewardAt ?? null),
      gifts: giftRows.map((g) => ({
        id: g.id,
        name: g.name,
        iconEmoji: g.iconEmoji,
        mediaId: g.mediaId,
        pointsValue: g.pointsValue,
        animationStyle: g.animationStyle,
      })),
      recentGiftTransactions,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
