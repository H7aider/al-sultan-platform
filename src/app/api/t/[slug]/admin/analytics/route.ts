import { and, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  auditLogs,
  banners,
  bans,
  messages,
  rooms,
  tenantMedia,
  tenantMembers,
  wordFilters,
} from '@/db/schema';
import { requireTenantAdminAuth, toActorSummary, toTenantSummary } from '@/components/admin/admin-auth';
import { adminErrorResponse } from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const tid = ctx.tenant.id;
    const now = new Date();
    const onlineCutoff = new Date(now.getTime() - 45_000);
    const todayCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [
      [memberAgg],
      [roomAgg],
      [msgAgg],
      [banAgg],
      [filterAgg],
      [bannerAgg],
      storageRows,
      topRoomRows,
      topMemberRows,
      recentAudits,
    ] = await Promise.all([
      db
        .select({
          totalMembers: sql<number>`COUNT(*)`,
          registeredCount: sql<number>`SUM(CASE WHEN ${tenantMembers.isGuest} = 0 THEN 1 ELSE 0 END)`,
          guestCount: sql<number>`SUM(CASE WHEN ${tenantMembers.isGuest} = 1 THEN 1 ELSE 0 END)`,
          onlineMembers: sql<number>`SUM(CASE WHEN ${tenantMembers.isActive} = 1 AND ${tenantMembers.lastSeenAt} >= ${onlineCutoff} THEN 1 ELSE 0 END)`,
          stealthOnlineCount: sql<number>`SUM(CASE WHEN ${tenantMembers.isActive} = 1 AND ${tenantMembers.isStealth} = 1 AND ${tenantMembers.lastSeenAt} >= ${onlineCutoff} THEN 1 ELSE 0 END)`,
        })
        .from(tenantMembers)
        .where(eq(tenantMembers.tenantId, tid)),
      db
        .select({
          totalRooms: sql<number>`COUNT(*)`,
          permanentRooms: sql<number>`SUM(CASE WHEN ${rooms.isTemporary} = 0 THEN 1 ELSE 0 END)`,
          tempRooms: sql<number>`SUM(CASE WHEN ${rooms.isTemporary} = 1 THEN 1 ELSE 0 END)`,
        })
        .from(rooms)
        .where(eq(rooms.tenantId, tid)),
      db
        .select({
          messagesTotal: sql<number>`COUNT(*)`,
          messagesToday: sql<number>`SUM(CASE WHEN ${messages.createdAt} >= ${todayCutoff} THEN 1 ELSE 0 END)`,
        })
        .from(messages)
        .where(and(eq(messages.tenantId, tid), eq(messages.isDeleted, false))),
      db
        .select({
          activeBans: sql<number>`COUNT(*)`,
        })
        .from(bans)
        .where(
          and(
            eq(bans.tenantId, tid),
            eq(bans.isActive, true),
            or(isNull(bans.expiresAt), gte(bans.expiresAt, now))
          )
        ),
      db
        .select({
          activeFilters: sql<number>`COUNT(*)`,
        })
        .from(wordFilters)
        .where(and(eq(wordFilters.tenantId, tid), eq(wordFilters.isActive, true))),
      db
        .select({
          activeBanners: sql<number>`COUNT(*)`,
        })
        .from(banners)
        .where(and(eq(banners.tenantId, tid), eq(banners.isActive, true))),
      db
        .select({
          kind: tenantMedia.kind,
          bytes: sql<number>`COALESCE(SUM(${tenantMedia.sizeBytes}), 0)`,
          count: sql<number>`COUNT(*)`,
        })
        .from(tenantMedia)
        .where(eq(tenantMedia.tenantId, tid))
        .groupBy(tenantMedia.kind),
      db
        .select({
          id: rooms.id,
          name: rooms.name,
          color: rooms.color,
          messageCount: sql<number>`COUNT(${messages.id})`,
        })
        .from(rooms)
        .leftJoin(
          messages,
          and(
            eq(messages.tenantId, tid),
            eq(messages.roomId, rooms.id),
            eq(messages.isDeleted, false)
          )
        )
        .where(eq(rooms.tenantId, tid))
        .groupBy(rooms.id, rooms.name, rooms.color)
        .orderBy(desc(sql`COUNT(${messages.id})`))
        .limit(5),
      db
        .select({
          id: tenantMembers.id,
          nickname: tenantMembers.nickname,
          decoratedNick: tenantMembers.decoratedNick,
          likesCount: tenantMembers.likesCount,
          points: tenantMembers.points,
        })
        .from(tenantMembers)
        .where(and(eq(tenantMembers.tenantId, tid), eq(tenantMembers.isActive, true)))
        .orderBy(desc(tenantMembers.likesCount), desc(tenantMembers.points))
        .limit(5),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.tenantId, tid))
        .orderBy(desc(auditLogs.id))
        .limit(10),
    ]);

    const roomOccupancyRows = await db
      .select({
        roomId: tenantMembers.currentRoomId,
        onlineCount: sql<number>`COUNT(*)`,
      })
      .from(tenantMembers)
      .where(
        and(
          eq(tenantMembers.tenantId, tid),
          eq(tenantMembers.isActive, true),
          gte(tenantMembers.lastSeenAt, onlineCutoff)
        )
      )
      .groupBy(tenantMembers.currentRoomId);

    const occupancyMap = new Map<number, number>();
    for (const r of roomOccupancyRows) {
      if (r.roomId !== null) {
        occupancyMap.set(r.roomId, Number(r.onlineCount || 0));
      }
    }

    const storageByKind = storageRows.map((s) => ({
      kind: s.kind,
      bytes: Number(s.bytes || 0),
      count: Number(s.count || 0),
    }));
    const storageUsedBytes = storageByKind.reduce((acc, item) => acc + item.bytes, 0);
    const maxStorageBytes = ctx.tenant.maxStorageMb * 1024 * 1024;

    return Response.json({
      tenant: toTenantSummary(ctx.tenant),
      actor: toActorSummary(ctx),
      analytics: {
        onlineMembers: Number(memberAgg?.onlineMembers || 0),
        stealthOnlineCount: Number(memberAgg?.stealthOnlineCount || 0),
        registeredCount: Number(memberAgg?.registeredCount || 0),
        guestCount: Number(memberAgg?.guestCount || 0),
        totalMembers: Number(memberAgg?.totalMembers || 0),
        totalRooms: Number(roomAgg?.totalRooms || 0),
        permanentRooms: Number(roomAgg?.permanentRooms || 0),
        tempRooms: Number(roomAgg?.tempRooms || 0),
        messagesToday: Number(msgAgg?.messagesToday || 0),
        messagesTotal: Number(msgAgg?.messagesTotal || 0),
        activeBans: Number(banAgg?.activeBans || 0),
        activeFilters: Number(filterAgg?.activeFilters || 0),
        activeBanners: Number(bannerAgg?.activeBanners || 0),
        storageUsedBytes,
        maxStorageBytes,
        storageByKind,
        topRooms: topRoomRows.map((r) => ({
          id: r.id,
          name: r.name,
          color: r.color,
          messageCount: Number(r.messageCount || 0),
          onlineCount: occupancyMap.get(r.id) ?? 0,
        })),
        topMembers: topMemberRows,
        recentAuditLogs: recentAudits.map((a) => ({
          ...a,
          createdAt: a.createdAt.toISOString(),
        })),
        quotas: {
          maxRooms: ctx.tenant.maxRooms,
          maxOnline: ctx.tenant.maxOnline,
          maxStorageMb: ctx.tenant.maxStorageMb,
        },
      },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
