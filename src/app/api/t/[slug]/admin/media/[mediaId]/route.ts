import { buildMediaResponseHeaders, fetchTenantMedia } from '@/lib/media';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import { adminErrorResponse } from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; mediaId: string }> }
) {
  try {
    const { slug, mediaId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const media = await fetchTenantMedia(ctx.scope, mediaId);

    if (!media) {
      return Response.json(
        { error: 'الصورة غير موجودة', code: 'MEDIA_NOT_FOUND' },
        { status: 404 }
      );
    }

    return new Response(new Uint8Array(media.data), {
      status: 200,
      headers: buildMediaResponseHeaders(media.mimeType, media.sizeBytes),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
