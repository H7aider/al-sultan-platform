import { NextResponse } from 'next/server';
import { authErrorResponse } from '@/lib/auth';
import { buildMediaResponseHeaders, fetchTenantMedia } from '@/lib/media';
import { createTenantScope, requireActiveTenantBySlug } from '@/lib/tenant-dal';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

export async function GET(
  _req: Request,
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

    return new Response(new Uint8Array(media.data), {
      status: 200,
      headers: buildMediaResponseHeaders(media.mimeType, media.sizeBytes),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
