import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

const MAX_PART_BYTES = 3_500_000; // 3.5 MB per part (safely under Vercel 4.5 MB limit)
const MAX_TOTAL_PARTS = 9; // Up to ~28 MB original instant-upload local MP4/WebM clip

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; sessionId: string }> }
) {
  try {
    const { slug, sessionId: rawSid } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const sessionId = Number(rawSid || 0);
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
      return NextResponse.json(
        { error: 'معرف الجلسة غير صالح', code: 'INVALID_SESSION_ID' },
        { status: 400 }
      );
    }

    const session = await scope.getWatchSessionById(sessionId);
    if (!session || !session.isActive) {
      return NextResponse.json(
        { error: 'جلسة البث غير نشطة أو غير موجودة', code: 'NOT_FOUND' },
        { status: 404 }
      );
    }
    if (session.hostMemberId !== authCtx.memberId) {
      return NextResponse.json(
        { error: 'فقط مضيف البث يمكنه رفع ملف الفيديو', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const url = new URL(req.url);
    const partIndex = Number(url.searchParams.get('part') ?? -1);
    const rawMime = url.searchParams.get('mimeType') || 'video/mp4';

    if (!Number.isSafeInteger(partIndex) || partIndex < 0 || partIndex >= MAX_TOTAL_PARTS) {
      return NextResponse.json(
        { error: 'رقم الجزء غير صالح أو حجم الفيديو يتجاوز 25MB', code: 'INVALID_PART' },
        { status: 400 }
      );
    }

    const buf = await req.arrayBuffer();
    if (!buf || buf.byteLength < 64) {
      return NextResponse.json(
        { error: 'الجزء المرفوع فارغ', code: 'EMPTY_PART' },
        { status: 400 }
      );
    }
    if (buf.byteLength > MAX_PART_BYTES) {
      return NextResponse.json(
        { error: 'حجم الجزء يتجاوز الحد المسموح', code: 'PART_TOO_LARGE' },
        { status: 413 }
      );
    }

    const safeMime =
      rawMime.startsWith('video/') || rawMime.startsWith('audio/')
        ? rawMime.slice(0, 96)
        : 'video/mp4';

    const saved = await scope.insertWatchUploadedMediaPart({
      sessionId,
      partIndex,
      mimeType: safeMime,
      data: Buffer.from(buf),
    });

    return NextResponse.json(
      { ok: true, partIndex: saved.seq, sizeBytes: saved.sizeBytes },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * Streams the original uploaded local MP4/WebM/MP3 with full HTTP 206 Range Support
 * so iPhone Safari, Android Chrome, and Desktop browsers seek & play smoothly at 100% original quality!
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; sessionId: string }> }
) {
  try {
    const { slug, sessionId: rawSid } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const sessionId = Number(rawSid || 0);
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
      return NextResponse.json({ error: 'معرف الجلسة غير صالح' }, { status: 400 });
    }

    const session = await scope.getWatchSessionById(sessionId);
    if (!session) {
      return NextResponse.json({ error: 'الجلسة غير موجودة' }, { status: 404 });
    }

    if (
      session.scopeType === 'pm' &&
      session.hostMemberId !== authCtx.memberId &&
      session.peerMemberId !== authCtx.memberId
    ) {
      return NextResponse.json({ error: 'غير مصرح' }, { status: 403 });
    }

    const parts = await scope.listWatchUploadedMediaParts(sessionId);
    if (parts.length === 0) {
      return NextResponse.json({ error: 'ملف الفيديو غير متوفر' }, { status: 404 });
    }

    const mimeType = parts[0].mimeType || 'video/mp4';
    const fullBuffer = Buffer.concat(parts.map((p) => Buffer.from(p.data)));
    const totalLength = fullBuffer.byteLength;
    const rangeHeader = req.headers.get('range');

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(totalLength - 1, Number(m[2])) : totalLength - 1;
        if (start >= 0 && start <= end && start < totalLength) {
          const slice = new Uint8Array(fullBuffer.subarray(start, end + 1));
          return new Response(slice, {
            status: 206,
            headers: {
              'content-type': mimeType,
              'content-length': String(slice.byteLength),
              'content-range': `bytes ${start}-${end}/${totalLength}`,
              'accept-ranges': 'bytes',
              'cache-control': 'private, max-age=300',
            },
          });
        }
      }
    }

    const allBytes = new Uint8Array(fullBuffer);
    return new Response(allBytes, {
      status: 200,
      headers: {
        'content-type': mimeType,
        'content-length': String(totalLength),
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=300',
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
