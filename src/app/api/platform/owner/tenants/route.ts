import { and, desc, eq, ne } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { tenants } from '@/db/schema';
import { requirePlatformAuth } from '@/lib/auth';
import { handleApiError, jsonOk } from '../../_lib/http';
import { fetchTenantMetricsMap } from '../../_lib/tenant-stats';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin', 'owner']);

    const rows = await db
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
        createdAt: tenants.createdAt,
        updatedAt: tenants.updatedAt,
      })
      .from(tenants)
      .where(
        and(
          eq(tenants.ownerUserId, auth.userId),
          ne(tenants.status, 'archived')
        )
      )
      .orderBy(desc(tenants.id));

    const metricsMap = await fetchTenantMetricsMap(rows.map((r) => r.id));

    return jsonOk({
      ok: true,
      tenants: rows.map((row) => {
        const metrics = metricsMap.get(row.id) ?? {
          roomsCount: 0,
          membersCount: 0,
          onlineCount: 0,
          storageBytes: 0,
          storageMb: 0,
        };
        return {
          ...row,
          shareUrl: `/c/${row.slug}`,
          adminUrl: `/c/${row.slug}/admin`,
          ...metrics,
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
