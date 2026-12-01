import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { eventEntries, events } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  getSocialRouteParams,
  isDuplicateKeyError,
  parseJsonBodySafe,
  parsePositiveInt,
} from '@/components/social/server/social-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; eventId: string }> }
) {
  try {
    const { slug, eventId: rawEventId } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const eventId = parsePositiveInt(rawEventId);
    if (!eventId) {
      return NextResponse.json(
        { error: 'معرف الاستطلاع غير صالح', code: 'INVALID_EVENT_ID' },
        { status: 400 }
      );
    }

    const parsedBody = await parseJsonBodySafe<{ optionIndex?: unknown }>(req);
    if (!parsedBody.ok) return parsedBody.response;

    const optionIndex = parsedBody.data.optionIndex;
    if (typeof optionIndex !== 'number' || !Number.isInteger(optionIndex)) {
      return NextResponse.json(
        { error: 'رقم الخيار يجب أن يكون عدداً صحيحاً', code: 'INVALID_OPTION' },
        { status: 400 }
      );
    }

    const [ev] = await db
      .select()
      .from(events)
      .where(and(eq(events.tenantId, tenant.id), eq(events.id, eventId)))
      .limit(1);

    if (!ev) {
      return NextResponse.json(
        { error: 'الاستطلاع غير موجود', code: 'EVENT_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (ev.kind !== 'poll') {
      return NextResponse.json(
        { error: 'هذه الفعالية ليست استطلاع رأي', code: 'NOT_A_POLL' },
        { status: 400 }
      );
    }

    if (ev.status !== 'active') {
      return NextResponse.json(
        { error: 'تم إغلاق هذا الاستطلاع بالفعل', code: 'EVENT_ENDED' },
        { status: 409 }
      );
    }

    const now = new Date();
    if (ev.endsAt && ev.endsAt <= now) {
      await db
        .update(events)
        .set({ status: 'ended' })
        .where(and(eq(events.tenantId, tenant.id), eq(events.id, ev.id)));
      return NextResponse.json(
        { error: 'انتهى وقت التصويت في هذا الاستطلاع', code: 'EVENT_EXPIRED' },
        { status: 410 }
      );
    }

    const options = Array.isArray(ev.payloadJson?.options)
      ? ev.payloadJson.options.map((o) => String(o))
      : [];

    if (optionIndex < 0 || optionIndex >= options.length) {
      return NextResponse.json(
        { error: 'الخيار المحدد خارج النطاق المتاح', code: 'INVALID_OPTION' },
        { status: 400 }
      );
    }

    try {
      await db.insert(eventEntries).values({
        tenantId: tenant.id,
        eventId: ev.id,
        memberId: authCtx.memberId,
        answerValue: String(optionIndex),
        isCorrect: false,
        pointsEarned: 0,
        createdAt: now,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return NextResponse.json(
          { error: 'لقد صوّت في هذا الاستطلاع مسبقاً', code: 'ALREADY_VOTED' },
          { status: 409 }
        );
      }
      throw err;
    }

    const allEntries = await db
      .select({ answerValue: eventEntries.answerValue })
      .from(eventEntries)
      .where(
        and(
          eq(eventEntries.tenantId, tenant.id),
          eq(eventEntries.eventId, ev.id)
        )
      );

    const counts = options.map(() => 0);
    for (const ent of allEntries) {
      const idx = Number(ent.answerValue);
      if (Number.isInteger(idx) && idx >= 0 && idx < counts.length) {
        counts[idx] += 1;
      }
    }
    const totalVotes = counts.reduce((a, b) => a + b, 0);
    const percentages = counts.map((c) =>
      totalVotes > 0 ? Math.round((c / totalVotes) * 100) : 0
    );

    return NextResponse.json({
      ok: true,
      eventId: ev.id,
      optionIndex,
      counts,
      percentages,
      totalVotes,
      userVote: optionIndex,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
