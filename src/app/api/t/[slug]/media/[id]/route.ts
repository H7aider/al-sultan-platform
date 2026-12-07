import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth';
import { buildMediaResponseHeaders, fetchTenantMedia } from '@/lib/media';
import { createTenantScope, requireActiveTenantBySlug } from '@/lib/tenant-dal';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const tenant = await requireActiveTenantBySlug(slug);
    const scope = createTenantScope(tenant.id);
    const media = await fetchTenantMedia(scope, id);

    if (!media) {
      return NextResponse.json(
        { error: 'الملف غير موجود في هذا الشات', code: 'MEDIA_NOT_FOUND' },
        { status: 404 }
      );
    }

    const total = media.data.byteLength;
    const baseHeaders = buildMediaResponseHeaders(media.mimeType, total);
    baseHeaders['Accept-Ranges'] = 'bytes';

    const rangeHeader = req.headers.get('range');
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
      const start = Math.max(0, Number.parseInt(startStr || '0', 10) || 0);
      const end = endStr
        ? Math.min(total - 1, Number.parseInt(endStr, 10) || total - 1)
        : total - 1;
      if (start <= end && start < total) {
        const chunk = media.data.subarray(start, end + 1);
        return new Response(new Uint8Array(chunk), {
          status: 206,
          headers: {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': String(chunk.byteLength),
          },
        });
      }
    }

    return new Response(new Uint8Array(media.data), {
      status: 200,
      headers: baseHeaders,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
