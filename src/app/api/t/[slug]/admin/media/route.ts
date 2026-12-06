import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { tenantMedia } from '@/db/schema';
import { uploadTenantMedia, validateMediaUpload, type MediaKind } from '@/lib/media';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import { adminErrorResponse, AdminValidationError } from '@/components/admin/admin-utils';

const ALLOWED_ADMIN_MEDIA_KINDS = new Set<MediaKind>([
  'banner',
  'logo',
  'cover',
  'room',
  'gift',
  'avatar',
  'wall',
  'chat',
  'smiley',
  'announcement',
]);

const tenantUploadQueue = new Map<number, Promise<void>>();

async function withTenantUploadLock<T>(
  tenantId: number,
  fn: () => Promise<T>
): Promise<T> {
  const previous = tenantUploadQueue.get(tenantId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate, () => gate);
  tenantUploadQueue.set(tenantId, chained);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (tenantUploadQueue.get(tenantId) === chained) {
      tenantUploadQueue.delete(tenantId);
    }
  }
}

async function getTenantUsedBytes(tenantId: number): Promise<number> {
  const [usageRow] = await db
    .select({
      usedBytes: sql<number>`COALESCE(SUM(${tenantMedia.sizeBytes}), 0)`,
    })
    .from(tenantMedia)
    .where(eq(tenantMedia.tenantId, tenantId));
  return Number(usageRow?.usedBytes || 0);
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw new AdminValidationError(400, 'INVALID_FORM_DATA', 'يرجى إرسال الملف عبر multipart/form-data');
    }

    const fileEntry = formData.get('file');
    if (!(fileEntry instanceof File)) {
      throw new AdminValidationError(400, 'MISSING_FILE', 'لم يتم إرفاق ملف الصورة');
    }

    const rawKind = String(formData.get('kind') ?? 'banner').trim().toLowerCase() as MediaKind;
    if (!ALLOWED_ADMIN_MEDIA_KINDS.has(rawKind)) {
      throw new AdminValidationError(400, 'INVALID_MEDIA_KIND', 'تصنيف الصورة غير مدعوم');
    }

    const arrayBuf = await fileEntry.arrayBuffer();
    const bytes = Buffer.from(arrayBuf);
    const validated = validateMediaUpload(bytes);
    const maxStorageBytes = ctx.tenant.maxStorageMb * 1024 * 1024;

    const { uploaded, postUsedBytes } = await withTenantUploadLock(
      ctx.tenant.id,
      async () => {
        const usedBytes = await getTenantUsedBytes(ctx.tenant.id);
        if (usedBytes + validated.sizeBytes > maxStorageBytes) {
          throw new AdminValidationError(
            413,
            'STORAGE_QUOTA_EXCEEDED',
            `تم استهلاك مساحة التخزين المخصصة للشات (${ctx.tenant.maxStorageMb} ميغابايت)`
          );
        }

        const created = await uploadTenantMedia(ctx.scope, ctx.tenant.slug, {
          uploaderMemberId: ctx.actorMemberId,
          kind: rawKind,
          bytes: validated.buffer,
        });

        const totalAfter = await getTenantUsedBytes(ctx.tenant.id);
        if (totalAfter > maxStorageBytes) {
          await db
            .delete(tenantMedia)
            .where(
              and(
                eq(tenantMedia.tenantId, ctx.tenant.id),
                eq(tenantMedia.id, created.id)
              )
            );
          throw new AdminValidationError(
            413,
            'STORAGE_QUOTA_EXCEEDED',
            `تم استهلاك مساحة التخزين المخصصة للشات (${ctx.tenant.maxStorageMb} ميغابايت)`
          );
        }

        return { uploaded: created, postUsedBytes: totalAfter };
      }
    );

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.media.upload',
      targetType: 'media',
      targetId: uploaded.id,
      targetLabel: rawKind,
      metadataJson: {
        kind: rawKind,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
      },
    });

    return Response.json(
      {
        id: uploaded.id,
        kind: rawKind,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        url: uploaded.url,
        adminPreviewUrl: `/api/t/${ctx.tenant.slug}/admin/media/${uploaded.id}`,
        storageUsedBytes: postUsedBytes,
        maxStorageBytes,
      },
      { status: 201 }
    );
  } catch (err) {
    return adminErrorResponse(err);
  }
}
