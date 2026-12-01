import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { events } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  canManageEvents,
  getSocialRouteParams,
  parseJsonBodySafe,
  parsePositiveInt,
  resolveSocialDefaultRoomId,
} from '@/components/social/server/social-helpers';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getSocialRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    if (!canManageEvents(authCtx)) {
      return NextResponse.json(
        { error: 'ليس لديك صلاحية إطلاق المسابقات', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const parsedBody = await parseJsonBodySafe<{
      title?: unknown;
      question?: unknown;
      options?: unknown;
      correctIndex?: unknown;
      answer?: unknown;
      pointsReward?: unknown;
      mode?: unknown;
      roomId?: unknown;
      durationMinutes?: unknown;
    }>(req);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 2 || title.length > 160) {
      return NextResponse.json(
        { error: 'عنوان المسابقة يجب أن يكون بين حرفين و160 حرفاً', code: 'INVALID_TITLE' },
        { status: 400 }
      );
    }

    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (question.length < 2 || question.length > 500) {
      return NextResponse.json(
        { error: 'نص السؤال يجب أن يكون بين حرفين و500 حرف', code: 'INVALID_QUESTION' },
        { status: 400 }
      );
    }

    let options: string[] | undefined;
    let correctIndex: number | undefined;
    let answer: string | undefined;

    if (Array.isArray(body.options)) {
      options = body.options
        .filter((o): o is string => typeof o === 'string')
        .map((o) => o.trim().slice(0, 120))
        .filter((o) => o.length > 0);
      if (options.length < 2 || options.length > 6) {
        return NextResponse.json(
          { error: 'يجب توفير بين خيارين و6 خيارات للمسابقة', code: 'INVALID_OPTIONS' },
          { status: 400 }
        );
      }
      const cIdx = Number(body.correctIndex);
      if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx >= options.length) {
        return NextResponse.json(
          { error: 'رقم الإجابة الصحيحة خارج نطاق الخيارات', code: 'INVALID_CORRECT_INDEX' },
          { status: 400 }
        );
      }
      correctIndex = cIdx;
    } else if (typeof body.answer === 'string' && body.answer.trim().length > 0) {
      answer = body.answer.trim().slice(0, 255);
    } else {
      return NextResponse.json(
        { error: 'يجب تحديد خيارات المسابقة أو الإجابة النصية الصحيحة', code: 'MISSING_ANSWER_KEY' },
        { status: 400 }
      );
    }

    const rawPoints = body.pointsReward ?? 50;
    const pointsReward =
      typeof rawPoints === 'number' && Number.isFinite(rawPoints)
        ? Math.min(10000, Math.max(1, Math.trunc(rawPoints)))
        : 50;

    const isKickRival =
      body.mode === 'kick_opponent' || body.mode === 'kick_rival';
    const kind = isKickRival ? 'kick_rival' : 'quiz';

    let roomId: number | null = null;
    if (body.roomId !== undefined && body.roomId !== null && body.roomId !== '') {
      const parsedRid = parsePositiveInt(body.roomId);
      if (!parsedRid) {
        return NextResponse.json(
          { error: 'معرف الغرفة غير صالح', code: 'INVALID_ROOM_ID' },
          { status: 400 }
        );
      }
      const room = await scope.getRoomById(parsedRid);
      if (!room) {
        return NextResponse.json(
          { error: 'الغرفة المحددة غير موجودة', code: 'ROOM_NOT_FOUND' },
          { status: 404 }
        );
      }
      roomId = room.id;
    }

    let endsAt: Date | null = null;
    if (body.durationMinutes !== undefined && body.durationMinutes !== null) {
      const mins = Number(body.durationMinutes);
      if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
        return NextResponse.json(
          { error: 'مدة المسابقة بالدقائق غير صالحة', code: 'INVALID_DURATION' },
          { status: 400 }
        );
      }
      endsAt = new Date(Date.now() + mins * 60_000);
    }

    const payloadJson: Record<string, unknown> = {
      question,
      pointsReward,
      rewardPoints: pointsReward,
      mode: isKickRival ? 'kick_opponent' : 'standard',
      ...(options ? { options, correctIndex } : {}),
      ...(answer ? { answer } : {}),
    };

    const now = new Date();
    const [res] = await db.insert(events).values({
      tenantId: tenant.id,
      roomId,
      kind,
      title,
      payloadJson,
      status: 'active',
      winnerMemberId: null,
      createdByMemberId: authCtx.memberId,
      endsAt,
      createdAt: now,
    });

    const [created] = await db
      .select()
      .from(events)
      .where(eq(events.id, Number(res.insertId)))
      .limit(1);

    const member = await scope.getMemberById(authCtx.memberId);
    const announceRoomId =
      roomId ?? member?.currentRoomId ?? (await resolveSocialDefaultRoomId(scope));

    if (announceRoomId) {
      await scope.insertMessage({
        roomId: announceRoomId,
        senderMemberId: authCtx.memberId,
        senderNickSnapshot: 'بوت الفعاليات 🏆',
        kind: 'quiz',
        content: `🏆 مسابقة جديدة (${title}): ${question} — الجائزة: ${pointsReward} نقطة${isKickRival ? ' + ميزة أطرد خصمك ⚡' : ''}`,
      });
    }

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'event.quiz.create',
      targetType: 'event',
      targetId: String(created.id),
      targetLabel: created.title,
      metadataJson: { kind, roomId, pointsReward },
    });

    return NextResponse.json(
      {
        event: {
          id: created.id,
          roomId: created.roomId ?? null,
          kind: created.kind,
          title: created.title,
          payloadJson: created.payloadJson,
          status: created.status,
          winnerMemberId: created.winnerMemberId ?? null,
          endsAt: created.endsAt ? created.endsAt.toISOString() : null,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
