import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { rooms, tenantMedia, tenantMembers } from '@/db/schema';

export interface TenantMetrics {
  roomsCount: number;
  membersCount: number;
  onlineCount: number;
  storageBytes: number;
  storageMb: number;
}

const EMPTY_METRICS: TenantMetrics = {
  roomsCount: 0,
  membersCount: 0,
  onlineCount: 0,
  storageBytes: 0,
  storageMb: 0,
};

export async function fetchTenantMetricsMap(
  tenantIds: number[]
): Promise<Map<number, TenantMetrics>> {
  const result = new Map<number, TenantMetrics>();
  if (tenantIds.length === 0) return result;

  for (const id of tenantIds) {
    result.set(id, { ...EMPTY_METRICS });
  }

  const cutoff = new Date(Date.now() - 45_000);

  const [roomRows, memberRows, onlineRows, mediaRows] = await Promise.all([
    db
      .select({
        tenantId: rooms.tenantId,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(rooms)
      .where(inArray(rooms.tenantId, tenantIds))
      .groupBy(rooms.tenantId),
    db
      .select({
        tenantId: tenantMembers.tenantId,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(tenantMembers)
      .where(inArray(tenantMembers.tenantId, tenantIds))
      .groupBy(tenantMembers.tenantId),
    db
      .select({
        tenantId: tenantMembers.tenantId,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(tenantMembers)
      .where(
        and(
          inArray(tenantMembers.tenantId, tenantIds),
          eq(tenantMembers.isActive, true),
          eq(tenantMembers.isStealth, false),
          gte(tenantMembers.lastSeenAt, cutoff)
        )
      )
      .groupBy(tenantMembers.tenantId),
    db
      .select({
        tenantId: tenantMedia.tenantId,
        totalBytes: sql<number>`COALESCE(SUM(${tenantMedia.sizeBytes}), 0)`,
      })
      .from(tenantMedia)
      .where(inArray(tenantMedia.tenantId, tenantIds))
      .groupBy(tenantMedia.tenantId),
  ]);

  for (const row of roomRows) {
    const m = result.get(row.tenantId);
    if (m) m.roomsCount = Number(row.cnt) || 0;
  }
  for (const row of memberRows) {
    const m = result.get(row.tenantId);
    if (m) m.membersCount = Number(row.cnt) || 0;
  }
  for (const row of onlineRows) {
    const m = result.get(row.tenantId);
    if (m) m.onlineCount = Number(row.cnt) || 0;
  }
  for (const row of mediaRows) {
    const m = result.get(row.tenantId);
    if (m) {
      const bytes = Number(row.totalBytes) || 0;
      m.storageBytes = bytes;
      m.storageMb = Number((bytes / (1024 * 1024)).toFixed(2));
    }
  }

  return result;
}
