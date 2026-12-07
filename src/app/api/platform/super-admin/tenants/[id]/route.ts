import { and, eq, inArray, or } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import {
  announcements,
  auditLogs,
  banners,
  bans,
  eventEntries,
  events,
  gifts,
  giftTransactions,
  memberAlerts,
  memberIgnores,
  memberLikes,
  memberMomentBlocks,
  memberMomentComments,
  memberMomentLikes,
  memberMoments,
  memberPurchases,
  memberStories,
  memberStreaks,
  messages,
  platformUsers,
  privateMessages,
  roomMics,
  rooms,
  scheduledAnnouncements,
  storeItems,
  tenantMedia,
  tenantMembers,
  tenantNameGifts,
  tenantRanks,
  tenants,
  tenantSessions,
  tenantSettings,
  tenantSmileys,
  userRatings,
  wallComments,
  wallPosts,
  wallPostsTempArchive,
  watchLogs,
  watchSessions,
  watchStreamChunks,
  webrtcSignals,
  wordFilters,
} from '@/db/schema';
import { normalizeArabicIdentifier } from '@/lib/arabic';
import { requirePlatformAuth } from '@/lib/auth';
import {
  decodePermissions,
  DEFAULT_RANK_TIERS,
  serializePermissionsMask,
} from '@/lib/permissions';
import { createTenantScope } from '@/lib/tenant-dal';
import { writePlatformAuditLog } from '../../../_lib/audit';
import { handleApiError, jsonError, jsonOk } from '../../../_lib/http';
import { fetchTenantMetricsMap } from '../../../_lib/tenant-stats';
import {
  parseJsonBody,
  parsePositiveIntId,
  validatePlan,
  validateRangeInt,
  validateTenantName,
} from '../../../_lib/validation';

const VALID_STATUSES = ['active', 'suspended', 'archived'] as const;
type TenantStatus = (typeof VALID_STATUSES)[number];

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    await requirePlatformAuth(req, ['super_admin']);
    const { id: rawId } = await context.params;
    const tenantId = parsePositiveIntId(rawId);
    if (!tenantId) {
      return jsonError(400, 'INVALID_TENANT_ID', 'معرف الشات غير صالح');
    }

    const [row] = await db
      .select({
        id: tenants.id,
        slug: tenants.slug,
        name: tenants.name,
        ownerUserId: tenants.ownerUserId,
        status: tenants.status,
        plan: tenants.plan,
        maxRooms: tenants.maxRooms,
        maxOnline: tenants.maxOnline,
        maxStorageMb: tenants.maxStorageMb,
        logoMediaId: tenants.logoMediaId,
        createdAt: tenants.createdAt,
        updatedAt: tenants.updatedAt,
        ownerUsername: platformUsers.username,
        ownerDisplayName: platformUsers.displayName,
      })
      .from(tenants)
      .leftJoin(platformUsers, eq(tenants.ownerUserId, platformUsers.id))
      .where(eq(tenants.id, tenantId))
      .limit(1);

    if (!row) {
      return jsonError(404, 'TENANT_NOT_FOUND', 'الشات المطلوب غير موجود');
    }

    const scope = createTenantScope(tenantId);
    const [settings, ranks, metricsMap] = await Promise.all([
      scope.getSettings(),
      scope.listRanks(),
      fetchTenantMetricsMap([tenantId]),
    ]);

    const metrics = metricsMap.get(tenantId);

    return jsonOk({
      ok: true,
      tenant: {
        ...row,
        shareUrl: `/c/${row.slug}`,
        adminUrl: `/c/${row.slug}/admin`,
        ...metrics,
      },
      settings,
      ranksCount: ranks.length,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin']);
    const { id: rawId } = await context.params;
    const tenantId = parsePositiveIntId(rawId);
    if (!tenantId) {
      return jsonError(400, 'INVALID_TENANT_ID', 'معرف الشات غير صالح');
    }

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) return bodyResult.response;
    const body = bodyResult.data;

    const [existing] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    if (!existing) {
      return jsonError(404, 'TENANT_NOT_FOUND', 'الشات المطلوب غير موجود');
    }

    const patch: Partial<typeof tenants.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.name !== undefined) {
      const nameRes = validateTenantName(body.name);
      if (!nameRes.ok) return nameRes.response;
      patch.name = nameRes.data;
    }

    if (body.status !== undefined) {
      if (
        typeof body.status !== 'string' ||
        !VALID_STATUSES.includes(body.status as TenantStatus)
      ) {
        return jsonError(400, 'VALIDATION_ERROR', 'حالة الشات غير صالحة', {
          status: 'invalid_value',
        });
      }
      patch.status = body.status as TenantStatus;
    }

    if (body.plan !== undefined) {
      const planRes = validatePlan(body.plan);
      if (!planRes.ok) return planRes.response;
      patch.plan = planRes.data;
    }

    if (body.maxRooms !== undefined) {
      const res = validateRangeInt(
        body.maxRooms,
        'maxRooms',
        'الحد الأقصى للغرف',
        1,
        200
      );
      if (!res.ok) return res.response;
      patch.maxRooms = res.data;
    }

    if (body.maxOnline !== undefined) {
      const res = validateRangeInt(
        body.maxOnline,
        'maxOnline',
        'الحد الأقصى للمتصلين',
        10,
        10000
      );
      if (!res.ok) return res.response;
      patch.maxOnline = res.data;
    }

    if (body.maxStorageMb !== undefined) {
      const res = validateRangeInt(
        body.maxStorageMb,
        'maxStorageMb',
        'مساحة التخزين (MB)',
        64,
        10240
      );
      if (!res.ok) return res.response;
      patch.maxStorageMb = res.data;
    }

    let newOwner: typeof platformUsers.$inferSelect | null = null;
    if (body.ownerUserId !== undefined) {
      if (
        typeof body.ownerUserId === 'boolean' ||
        body.ownerUserId === null ||
        (typeof body.ownerUserId !== 'number' && typeof body.ownerUserId !== 'string')
      ) {
        return jsonError(400, 'VALIDATION_ERROR', 'معرف المالك غير صالح', {
          ownerUserId: 'invalid',
        });
      }
      const ownerId = Number(body.ownerUserId);
      if (!Number.isSafeInteger(ownerId) || ownerId <= 0) {
        return jsonError(400, 'VALIDATION_ERROR', 'معرف المالك غير صالح', {
          ownerUserId: 'invalid',
        });
      }
      if (ownerId !== existing.ownerUserId) {
        const [foundOwner] = await db
          .select()
          .from(platformUsers)
          .where(eq(platformUsers.id, ownerId))
          .limit(1);

        if (!foundOwner) {
          return jsonError(404, 'NOT_FOUND', 'حساب المالك الجديد غير موجود');
        }
        if (!foundOwner.isActive || foundOwner.role === 'support') {
          return jsonError(
            400,
            'VALIDATION_ERROR',
            'يجب أن يكون المالك الجديد حساب مالك نشط'
          );
        }
        newOwner = foundOwner;
        patch.ownerUserId = foundOwner.id;
      }
    }

    await db.transaction(async (tx) => {
      await tx.update(tenants).set(patch).where(eq(tenants.id, tenantId));

      // If owner reassigned, atomically demote & revoke previous owner and provision/link new owner
      if (newOwner) {
        const now = new Date();

        const [memberRank] = await tx
          .select()
          .from(tenantRanks)
          .where(
            and(
              eq(tenantRanks.tenantId, tenantId),
              eq(tenantRanks.keyName, 'member')
            )
          )
          .limit(1);

        const oldOwnerMembers = await tx
          .select({ id: tenantMembers.id })
          .from(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tenantId),
              eq(tenantMembers.platformUserId, existing.ownerUserId)
            )
          );
        const oldOwnerMemberIds = oldOwnerMembers.map((m) => m.id);

        if (oldOwnerMemberIds.length > 0) {
          await tx
            .update(tenantMembers)
            .set({
              rankId: memberRank?.id ?? null,
              isFeaturedVip: false,
            })
            .where(
              and(
                eq(tenantMembers.tenantId, tenantId),
                eq(tenantMembers.platformUserId, existing.ownerUserId)
              )
            );
        }

        const sessionRevokeCond =
          oldOwnerMemberIds.length > 0
            ? or(
                eq(tenantSessions.platformUserId, existing.ownerUserId),
                inArray(tenantSessions.memberId, oldOwnerMemberIds)
              )
            : eq(tenantSessions.platformUserId, existing.ownerUserId);

        await tx
          .update(tenantSessions)
          .set({ isRevoked: true })
          .where(and(eq(tenantSessions.tenantId, tenantId), sessionRevokeCond));

        let [ownerRank] = await tx
          .select()
          .from(tenantRanks)
          .where(
            and(
              eq(tenantRanks.tenantId, tenantId),
              eq(tenantRanks.keyName, 'owner')
            )
          )
          .limit(1);

        if (!ownerRank) {
          const tier = DEFAULT_RANK_TIERS[0];
          const [rankInsert] = await tx.insert(tenantRanks).values({
            tenantId,
            keyName: tier.keyName,
            nameAr: tier.nameAr,
            weight: tier.weight,
            color: tier.color,
            badgeIcon: tier.badgeIcon,
            permissionsMask: serializePermissionsMask(tier.mask),
            permissionsJson: decodePermissions(tier.mask),
            isSystem: tier.isSystem,
            createdAt: now,
          });
          const [insertedRank] = await tx
            .select()
            .from(tenantRanks)
            .where(
              and(
                eq(tenantRanks.tenantId, tenantId),
                eq(tenantRanks.id, Number(rankInsert.insertId))
              )
            )
            .limit(1);
          ownerRank = insertedRank;
        }

        const [settings] = await tx
          .select({ defaultRoomId: tenantSettings.defaultRoomId })
          .from(tenantSettings)
          .where(eq(tenantSettings.tenantId, tenantId))
          .limit(1);

        const [byPlatformUser] = await tx
          .select()
          .from(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tenantId),
              eq(tenantMembers.platformUserId, newOwner.id)
            )
          )
          .limit(1);

        const normUsername = newOwner.username.trim().toLowerCase();
        const [byUsername] = await tx
          .select()
          .from(tenantMembers)
          .where(
            and(
              eq(tenantMembers.tenantId, tenantId),
              eq(tenantMembers.usernameNormalized, normUsername)
            )
          )
          .limit(1);

        const ownerMember =
          byPlatformUser ??
          (byUsername && byUsername.platformUserId === newOwner.id
            ? byUsername
            : null);

        if (ownerMember) {
          await tx
            .update(tenantMembers)
            .set({
              platformUserId: newOwner.id,
              rankId: ownerRank?.id ?? ownerMember.rankId,
              isActive: true,
            })
            .where(
              and(
                eq(tenantMembers.tenantId, tenantId),
                eq(tenantMembers.id, ownerMember.id)
              )
            );
        } else {
          const safeUsername =
            byUsername === undefined
              ? normUsername
              : `__platform_owner_${newOwner.id}`;
          const trimmedNick = newOwner.displayName.trim();
          await tx.insert(tenantMembers).values({
            tenantId,
            platformUserId: newOwner.id,
            username: safeUsername,
            usernameNormalized: safeUsername,
            nickname: trimmedNick,
            nicknameNormalized: normalizeArabicIdentifier(trimmedNick),
            decoratedNick: `👑 ${trimmedNick}`,
            passwordHash: null,
            isGuest: false,
            isActive: true,
            rankId: ownerRank?.id ?? null,
            nickColor: '#f59e0b',
            msgColor: '#fef3c7',
            country: 'SA',
            currentRoomId: settings?.defaultRoomId ?? null,
            isStealth: false,
            previousNicksJson: [trimmedNick],
            lastSeenAt: now,
            createdAt: now,
          });
        }
      }
    });

    await writePlatformAuditLog({
      tenantId,
      actorPlatformUserId: auth.userId,
      actorLabel: auth.displayName,
      action: 'platform.tenant.update',
      targetType: 'tenant',
      targetId: String(tenantId),
      targetLabel: existing.slug,
      metadataJson: {
        updatedFields: Object.keys(patch).filter((k) => k !== 'updatedAt'),
        previousStatus: existing.status,
        nextStatus: patch.status ?? existing.status,
      },
    });

    const [updated] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    return jsonOk({ ok: true, tenant: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin']);
    const { id: rawId } = await context.params;
    const tenantId = parsePositiveIntId(rawId);
    if (!tenantId) {
      return jsonError(400, 'INVALID_TENANT_ID', 'معرف الشات غير صالح');
    }

    const [existing] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    if (!existing) {
      return jsonError(404, 'TENANT_NOT_FOUND', 'الشات المطلوب غير موجود');
    }

    const url = new URL(req.url);
    const permanentFromQuery =
      url.searchParams.get('permanent') === '1' ||
      url.searchParams.get('permanent') === 'true';

    let body: Record<string, unknown> = {};
    const bodyRes = await parseJsonBody(req, { allowEmpty: true });
    if (bodyRes.ok) {
      body = bodyRes.data;
    }

    const isPermanent = permanentFromQuery || body.permanent === true;

    if (isPermanent) {
      const confirmSlug =
        typeof body.confirmSlug === 'string'
          ? body.confirmSlug.trim().toLowerCase()
          : (url.searchParams.get('confirmSlug') || '').trim().toLowerCase();

      if (!confirmSlug || confirmSlug !== existing.slug.toLowerCase()) {
        return jsonError(
          400,
          'CONFIRM_SLUG_MISMATCH',
          `لتأكيد الحذف النهائي يجب كتابة معرف الشات الدقيق: ${existing.slug}`
        );
      }

      // Cascade delete all 40 tenant-scoped tables in child-first order, then the tenant record itself
      const tenantScopedTables = [
        watchStreamChunks,
        watchSessions,
        memberMomentLikes,
        memberMomentComments,
        memberMomentBlocks,
        memberMoments,
        memberPurchases,
        memberStreaks,
        storeItems,
        tenantNameGifts,
        tenantSmileys,
        scheduledAnnouncements,
        memberStories,
        wallPostsTempArchive,
        announcements,
        memberAlerts,
        memberLikes,
        memberIgnores,
        roomMics,
        watchLogs,
        auditLogs,
        eventEntries,
        events,
        userRatings,
        giftTransactions,
        gifts,
        banners,
        wordFilters,
        bans,
        wallComments,
        wallPosts,
        webrtcSignals,
        privateMessages,
        messages,
        tenantSessions,
        rooms,
        tenantMembers,
        tenantRanks,
        tenantMedia,
        tenantSettings,
      ] as const;

      for (const tbl of tenantScopedTables) {
        await db.delete(tbl).where(eq(tbl.tenantId, tenantId));
      }
      await db.delete(tenants).where(eq(tenants.id, tenantId));

      await writePlatformAuditLog({
        tenantId: null,
        actorPlatformUserId: auth.userId,
        actorLabel: auth.displayName,
        action: 'platform.tenant.delete_permanent',
        targetType: 'tenant',
        targetId: String(tenantId),
        targetLabel: existing.slug,
        reason: `حذف نهائي للشات "${existing.name}" وجميع بياناته من لوحة المدير الأعلى`,
        metadataJson: {
          deletedName: existing.name,
          deletedSlug: existing.slug,
          ownerUserId: existing.ownerUserId,
        },
      });

      return jsonOk({
        ok: true,
        permanent: true,
        deletedId: tenantId,
        slug: existing.slug,
        name: existing.name,
      });
    }

    await db
      .update(tenants)
      .set({ status: 'archived', updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));

    await writePlatformAuditLog({
      tenantId,
      actorPlatformUserId: auth.userId,
      actorLabel: auth.displayName,
      action: 'platform.tenant.archive',
      targetType: 'tenant',
      targetId: String(tenantId),
      targetLabel: existing.slug,
      reason: 'أرشفة الشات من لوحة المدير الأعلى',
    });

    return jsonOk({
      ok: true,
      archivedId: tenantId,
      slug: existing.slug,
      status: 'archived',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
