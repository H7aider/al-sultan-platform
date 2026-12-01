import { and, desc, eq, like, or, type SQL } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers, tenants } from '@/db/schema';
import { requirePlatformAuth } from '@/lib/auth';
import { handleApiError, jsonOk } from '../../_lib/http';
import { fetchTenantMetricsMap } from '../../_lib/tenant-stats';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    await requirePlatformAuth(req, ['super_admin', 'support']);

    const url = new URL(req.url);
    const search = url.searchParams.get('search')?.trim() ?? '';

    const conditions: SQL[] = [eq(tenants.status, 'active')];
    if (search.length > 0) {
      const q = `%${search}%`;
      const cond = or(like(tenants.name, q), like(tenants.slug, q));
      if (cond) conditions.push(cond);
    }

    const rows = await db
      .select({
        id: tenants.id,
        slug: tenants.slug,
        name: tenants.name,
        status: tenants.status,
        plan: tenants.plan,
        maxRooms: tenants.maxRooms,
        maxOnline: tenants.maxOnline,
        createdAt: tenants.createdAt,
        ownerDisplayName: platformUsers.displayName,
        ownerUsername: platformUsers.username,
      })
      .from(tenants)
      .leftJoin(platformUsers, eq(tenants.ownerUserId, platformUsers.id))
      .where(and(...conditions))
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
          ...metrics,
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
