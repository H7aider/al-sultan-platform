import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  MediaError,
  uploadTenantMedia,
  validateMediaUpload,
  type MediaKind,
} from '@/lib/media';
import { hasPermission } from '@/lib/permissions';
import {
  getRouteParams,
  getTenantStorageUsageBytes,
} from '@/components/chat/server/chat-helpers';

const ALLOWED_KINDS = new Set<MediaKind>([
  'avatar',
  'cover',
  'banner',
  'chat',
  'wall',
  'room',
  'logo',
  'gift',
  'moment',
]);

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const formData = await req.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json(
        { error: 'صيغة الطلب غير صالحة (مطلوب multipart/form-data)', code: 'INVALID_FORM_DATA' },
        { status: 400 }
      );
    }

    const rawKind = String(formData.get('kind') ?? 'chat').trim().toLowerCase() as MediaKind;
    if (!ALLOWED_KINDS.has(rawKind)) {
      return NextResponse.json(
        { error: 'تصنيف الوسائط غير صالح', code: 'INVALID_MEDIA_KIND' },
        { status: 400 }
      );
    }

    if (
      (rawKind === 'banner' || rawKind === 'logo' || rawKind === 'gift') &&
      !hasPermission(authCtx, 'ADMIN_PANEL')
    ) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية رفع ملفات الإدارة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    if (
      rawKind === 'room' &&
      !hasPermission(authCtx, 'MANAGE_ROOMS') &&
      !hasPermission(authCtx, 'CREATE_TEMP_ROOM')
    ) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية رفع صور الغرف', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const fileEntry = formData.get('file');
    if (!fileEntry || typeof fileEntry === 'string') {
      return NextResponse.json(
        { error: 'يرجى إرفاق ملف صورة', code: 'MISSING_FILE' },
        { status: 400 }
      );
    }

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    const validated = validateMediaUpload(bytes, {
      allowVideo: rawKind === 'moment',
    });

    const quotaBytes = Math.max(1, tenant.maxStorageMb) * 1024 * 1024;
    const usedBytes = await getTenantStorageUsageBytes(tenant.id);
    if (usedBytes + validated.sizeBytes > quotaBytes) {
      return NextResponse.json(
        {
          error: 'تم تجاوز الحصة التخزينية المخصصة لهذا الشات',
          code: 'STORAGE_QUOTA_EXCEEDED',
          details: { usedBytes, quotaBytes, fileBytes: validated.sizeBytes },
        },
        { status: 413 }
      );
    }

    const uploaded = await uploadTenantMedia(scope, tenant.slug, {
      uploaderMemberId: authCtx.memberId,
      kind: rawKind,
      bytes: validated.buffer,
    });

    return NextResponse.json(
      {
        id: uploaded.id,
        url: uploaded.url,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        kind: rawKind,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof MediaError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return authErrorResponse(err);
  }
}
