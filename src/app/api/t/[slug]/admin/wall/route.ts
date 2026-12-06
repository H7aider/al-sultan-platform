import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
} from '@/components/admin/admin-utils';
import { normalizeWallSettings } from '@/lib/wall-settings';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);

    const [settings, activeRows, archivedRows] = await Promise.all([
      ctx.scope.getSettings(),
      ctx.scope.listWallPostsForAdmin(250),
      ctx.scope.listArchivedWallPosts(150),
    ]);

    const wallSettings = normalizeWallSettings(settings?.wallSettingsJson);

    return Response.json({
      wallSettings,
      activePosts: activeRows.map((r) => ({
        id: r.post.id,
        authorMemberId: r.post.authorMemberId,
        authorNick: r.authorDecoratedNick || r.authorNick || `عضو #${r.post.authorMemberId}`,
        authorAvatarMediaId: r.authorAvatarMediaId ?? null,
        authorIsGuest: Boolean(r.authorIsGuest),
        content: r.post.content,
        mediaId: r.post.mediaId,
        youtubeUrl: r.post.youtubeUrl,
        likesCount: r.post.likesCount,
        commentsCount: r.post.commentsCount,
        isPinned: r.post.isPinned,
        createdAt: r.post.createdAt.toISOString(),
      })),
      archivedPosts: archivedRows.map((r) => ({
        id: r.archive.id,
        originalPostId: r.archive.originalPostId,
        authorMemberId: r.archive.authorMemberId,
        authorNick: r.authorDecoratedNick || r.authorNick || `عضو #${r.archive.authorMemberId}`,
        content: r.archive.content,
        mediaId: r.archive.mediaId,
        youtubeUrl: r.archive.youtubeUrl,
        likesCount: r.archive.likesCount,
        commentsCount: r.archive.commentsCount,
        originalCreatedAt: r.archive.originalCreatedAt.toISOString(),
        archivedAt: r.archive.archivedAt.toISOString(),
        expiresAt: r.archive.expiresAt.toISOString(),
      })),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const normalized = normalizeWallSettings(body);
    await ctx.scope.updateSettings({
      wallSettingsJson: normalized as unknown as Record<string, unknown>,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'update_wall_settings',
      targetType: 'wall',
      metadataJson: normalized as unknown as Record<string, unknown>,
    });

    return Response.json({ ok: true, wallSettings: normalized });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const body = await parseJsonBody<Record<string, unknown>>(req);
    const action = typeof body.action === 'string' ? body.action : '';

    if (action === 'pin' || action === 'unpin') {
      const postId = Number(body.postId);
      if (!Number.isSafeInteger(postId) || postId <= 0) {
        throw new AdminValidationError(400, 'INVALID_POST_ID', 'معرف المنشور غير صالح');
      }
      const ok = await ctx.scope.setWallPostPinned(postId, action === 'pin');
      if (!ok) {
        throw new AdminValidationError(404, 'POST_NOT_FOUND', 'المنشور غير موجود');
      }
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: action === 'pin' ? 'pin_wall_post' : 'unpin_wall_post',
        targetType: 'wall_post',
        targetId: String(postId),
      });
      return Response.json({ ok: true });
    }

    if (action === 'delete_post') {
      const postId = Number(body.postId);
      if (!Number.isSafeInteger(postId) || postId <= 0) {
        throw new AdminValidationError(400, 'INVALID_POST_ID', 'معرف المنشور غير صالح');
      }
      const ok = await ctx.scope.deleteWallPostById(postId);
      if (!ok) {
        throw new AdminValidationError(404, 'POST_NOT_FOUND', 'المنشور غير موجود');
      }
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: 'delete_wall_post',
        targetType: 'wall_post',
        targetId: String(postId),
      });
      return Response.json({ ok: true });
    }

    if (action === 'clear_wall') {
      const deletedCount = await ctx.scope.clearAllActiveWallPosts();
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: 'clear_wall_posts',
        targetType: 'wall',
        metadataJson: { deletedCount },
      });
      return Response.json({ ok: true, deletedCount });
    }

    if (action === 'restore_archive') {
      const archiveId = Number(body.archiveId);
      if (!Number.isSafeInteger(archiveId) || archiveId <= 0) {
        throw new AdminValidationError(400, 'INVALID_ARCHIVE_ID', 'معرف الأرشيف غير صالح');
      }
      const ok = await ctx.scope.restoreArchivedWallPost(archiveId);
      if (!ok) {
        throw new AdminValidationError(404, 'ARCHIVE_NOT_FOUND', 'المنشور المؤرشف غير موجود');
      }
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: 'restore_archived_wall_post',
        targetType: 'wall_archive',
        targetId: String(archiveId),
      });
      return Response.json({ ok: true });
    }

    if (action === 'purge_archive') {
      const purgedCount = await ctx.scope.purgeWallArchive();
      await ctx.scope.writeAuditLog({
        actorPlatformUserId: ctx.actorPlatformUserId,
        actorMemberId: ctx.actorMemberId,
        actorLabel: ctx.actorLabel,
        action: 'purge_wall_archive',
        targetType: 'wall_archive',
        metadataJson: { purgedCount },
      });
      return Response.json({ ok: true, purgedCount });
    }

    throw new AdminValidationError(400, 'INVALID_ACTION', 'إجراء غير معروف في مدير الجدار');
  } catch (err) {
    return adminErrorResponse(err);
  }
}
