import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

const MAX_CHUNK_BYTES = 4_000_000; // 4 MB safety ceiling (under Vercel 4.5 MB limit)

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const url = new URL(req.url);
    const sessionId = Number(url.searchParams.get('sessionId') || 0);
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
      return NextResponse.json(
        { error: 'معرف جلسة البث غير صالح', code: 'INVALID_SESSION_ID' },
        { status: 400 }
      );
    }

    const session = await scope.getWatchSessionById(sessionId);
    if (!session) {
      return NextResponse.json(
        { error: 'جلسة البث غير موجودة', code: 'NOT_FOUND' },
        { status: 404 }
      );
    }

    if (
      session.scopeType === 'pm' &&
      session.hostMemberId !== authCtx.memberId &&
      session.peerMemberId !== authCtx.memberId
    ) {
      return NextResponse.json(
        { error: 'غير مصرح بمشاهدة هذه الجلسة الخاصة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const seqParam = url.searchParams.get('seq');
    if (seqParam !== null) {
      const seq = Number(seqParam);
      if (!Number.isSafeInteger(seq) || seq < 0) {
        return NextResponse.json(
          { error: 'رقم المقطع غير صالح', code: 'INVALID_SEQ' },
          { status: 400 }
        );
      }
      const chunk = await scope.getWatchStreamChunk(sessionId, seq);
      if (!chunk) {
        return NextResponse.json(
          { error: 'المقطع غير متوفر حالياً', code: 'CHUNK_NOT_FOUND' },
          { status: 404 }
        );
      }
      const bytes = new Uint8Array(chunk.data);
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': chunk.mimeType || 'video/webm;codecs=vp8,opus',
          'content-length': String(bytes.byteLength),
          'cache-control': 'private, max-age=120',
          'x-chunk-seq': String(chunk.seq),
          'x-chunk-duration-ms': String(chunk.durationMs),
        },
      });
    }

    const chunks = await scope.listWatchStreamChunkMeta(sessionId);
    return NextResponse.json({
      sessionId: session.id,
      isActive: session.isActive,
      isPlaying: session.isPlaying,
      relayMimeType: session.relayMimeType || 'video/webm;codecs=vp8,opus',
      relayDelaySec: Number(session.relayDelaySec ?? 20),
      relayQuality: session.relayQuality || '480p',
      relayLatestSeq: Number(session.relayLatestSeq ?? -1),
      chunks: chunks.map((c) => ({
        seq: c.seq,
        durationMs: c.durationMs,
        sizeBytes: c.sizeBytes,
        createdAt: c.createdAt.toISOString(),
      })),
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
    const { scope } = authCtx;

    const url = new URL(req.url);
    const sessionId = Number(url.searchParams.get('sessionId') || 0);
    const seq = Number(url.searchParams.get('seq') ?? -1);
    const durationMs = Number(url.searchParams.get('durationMs') || 4000);
    const rawMime =
      url.searchParams.get('mimeType') ||
      req.headers.get('x-chunk-mime') ||
      'video/webm;codecs=vp8,opus';

    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
      return NextResponse.json(
        { error: 'معرف الجلسة غير صالح', code: 'INVALID_SESSION_ID' },
        { status: 400 }
      );
    }
    if (!Number.isSafeInteger(seq) || seq < 0) {
      return NextResponse.json(
        { error: 'رقم المقطع غير صالح', code: 'INVALID_SEQ' },
        { status: 400 }
      );
    }

    const session = await scope.getWatchSessionById(sessionId);
    if (!session || !session.isActive) {
      return NextResponse.json(
        { error: 'جلسة البث متوقفة أو غير موجودة', code: 'SESSION_INACTIVE' },
        { status: 404 }
      );
    }
    if (session.hostMemberId !== authCtx.memberId) {
      return NextResponse.json(
        { error: 'فقط مضيف البث يمكنه رفع مقاطع البث المؤقت', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const arrayBuf = await req.arrayBuffer();
    if (!arrayBuf || arrayBuf.byteLength < 64) {
      return NextResponse.json(
        { error: 'حجم المقطع فارغ أو غير صالح', code: 'EMPTY_CHUNK' },
        { status: 400 }
      );
    }
    if (arrayBuf.byteLength > MAX_CHUNK_BYTES) {
      return NextResponse.json(
        { error: 'حجم مقطع الفيديو تجاوز الحد المسموح (4MB)', code: 'CHUNK_TOO_LARGE' },
        { status: 413 }
      );
    }

    const safeMime =
      rawMime.startsWith('video/') || rawMime.startsWith('audio/')
        ? rawMime.slice(0, 96)
        : 'video/webm;codecs=vp8,opus';

    const saved = await scope.insertWatchStreamChunk({
      sessionId,
      seq,
      mimeType: safeMime,
      durationMs: Number.isFinite(durationMs) ? durationMs : 4000,
      data: Buffer.from(arrayBuf),
    });

    return NextResponse.json(
      {
        ok: true,
        sessionId,
        seq: saved.seq,
        sizeBytes: saved.sizeBytes,
      },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
