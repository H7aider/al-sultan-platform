import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import {
  auditLogs,
  messages,
  platformUsers,
  tenantMedia,
  tenantMembers,
  tenants,
} from '@/db/schema';
import { requirePlatformAuth } from '@/lib/auth';
import { handleApiError, jsonOk } from '../../_lib/http';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    await requirePlatformAuth(req, ['super_admin']);

    const cutoff = new Date(Date.now() - 45_000);

    const [
      tenantRows,
      userRows,
      [memberCountRow],
      [onlineCountRow],
      [messageCountRow],
      [storageRow],
      recentAuditRows,
    ] = await Promise.all([
      db.select().from(tenants).orderBy(desc(tenants.id)),
      db
        .select({
          id: platformUsers.id,
          role: platformUsers.role,
          isActive: platformUsers.isActive,
        })
        .from(platformUsers),
      db.select({ cnt: sql<number>`COUNT(*)` }).from(tenantMembers),
      db
        .select({ cnt: sql<number>`COUNT(*)` })
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.isActive, true),
            eq(tenantMembers.isStealth, false),
            gte(tenantMembers.lastSeenAt, cutoff)
          )
        ),
      db.select({ cnt: sql<number>`COUNT(*)` }).from(messages),
      db
        .select({
          totalBytes: sql<number>`COALESCE(SUM(${tenantMedia.sizeBytes}), 0)`,
        })
        .from(tenantMedia),
      db.select().from(auditLogs).orderBy(desc(auditLogs.id)).limit(10),
    ]);

    const activeTenants = tenantRows.filter((t) => t.status === 'active').length;
    const suspendedTenants = tenantRows.filter((t) => t.status === 'suspended').length;
    const archivedTenants = tenantRows.filter((t) => t.status === 'archived').length;

    const ownersCount = userRows.filter((u) => u.role === 'owner').length;
    const supportCount = userRows.filter((u) => u.role === 'support').length;
    const superAdminsCount = userRows.filter((u) => u.role === 'super_admin').length;
    const totalStorageBytes = Number(storageRow?.totalBytes ?? 0);

    return jsonOk({
      ok: true,
      kpis: {
        totalTenants: tenantRows.length,
        activeTenants,
        suspendedTenants,
        archivedTenants,
        totalUsers: userRows.length,
        ownersCount,
        supportCount,
        superAdminsCount,
        totalMembers: Number(memberCountRow?.cnt ?? 0),
        totalOnline: Number(onlineCountRow?.cnt ?? 0),
        totalMessages: Number(messageCountRow?.cnt ?? 0),
        totalStorageBytes,
        totalStorageMb: Number((totalStorageBytes / (1024 * 1024)).toFixed(2)),
      },
      recentTenants: tenantRows.slice(0, 5),
      recentAuditLogs: recentAuditRows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
