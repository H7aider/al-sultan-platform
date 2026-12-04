import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

const VALID_AMBIANCE = new Set(['none', 'snow', 'roses', 'stars', 'confetti', 'night']);
const AMBIANCE_LABELS: Record<string, string> = {
  none: 'إيقاف المؤثرات الجوية',
  snow: '❄️ تساقط الثلج',
  roses: '🌹 تساقط بتلات الورد',
  stars: '✨ نجوم ذهبية متلألئة',
  confetti: '🎉 قصاصات احتفالية',
  night: '🌙 أجواء ليلية هادئة',
};

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const roomId = Number(id);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) {
      return NextResponse.json({ error: 'معرف الغرفة غير صالح' }, { status: 400 });
    }

    const room = await scope.getRoomById(roomId);
    if (!room) {
      return NextResponse.json({ error: 'الغرفة غير موجودة' }, { status: 404 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      type?: 'ambiance' | 'spotlight' | 'applause';
      effect?: string;
      text?: string | null;
    };

    if (body.type === 'ambiance') {
      if (!hasPermission(authCtx, 'ROOM_AMBIANCE')) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية تغيير المؤثرات الجوية للغرفة', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      const effect = typeof body.effect === 'string' ? body.effect.trim() : 'none';
      if (!VALID_AMBIANCE.has(effect)) {
        return NextResponse.json({ error: 'المؤثر المختار غير صالح' }, { status: 400 });
      }
      const stored = effect === 'none' ? null : effect;
      await scope.updateRoom(roomId, { ambianceEffect: stored });
      await scope.insertMessage({
        roomId,
        senderMemberId: authCtx.memberId,
        senderNickSnapshot: authCtx.decoratedNick,
        senderColorSnapshot: '#f59e0b',
        kind: 'system',
        content:
          effect === 'none'
            ? `✨ أوقف ${authCtx.decoratedNick} المؤثرات الجوية في الغرفة`
            : `✨ فعّل ${authCtx.decoratedNick} أجواء الغرفة: ${AMBIANCE_LABELS[effect]}`,
      });
      return NextResponse.json({ ok: true, ambianceEffect: stored });
    }

    if (body.type === 'spotlight') {
      if (!hasPermission(authCtx, 'PIN_ROOM_SPOTLIGHT')) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية تثبيت أضواء الغرفة', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      const text =
        typeof body.text === 'string' && body.text.trim().length > 0
          ? body.text.trim().slice(0, 220)
          : null;
      await scope.updateRoom(roomId, { spotlightText: text });
      return NextResponse.json({ ok: true, spotlightText: text });
    }

    if (body.type === 'applause') {
      if (!hasPermission(authCtx, 'PIN_ROOM_SPOTLIGHT')) {
        return NextResponse.json(
          { error: 'لا تملك صلاحية إطلاق التصفيق الجماعي', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      await scope.insertMessage({
        roomId,
        senderMemberId: authCtx.memberId,
        senderNickSnapshot: authCtx.decoratedNick,
        senderColorSnapshot: '#f59e0b',
        kind: 'gift',
        content: `👏🔥👑 أطلق ${authCtx.decoratedNick} موجة تصفيق واحتفال ملكي لجميع المتواجدين في الغرفة! 🎉✨`,
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'نوع العملية غير مدعوم' }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
