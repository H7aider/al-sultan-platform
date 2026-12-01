import { and, asc, desc, eq, like, or, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { tenantMembers } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  sanitizeMemberRow,
  serializeRankRow,
} from '@/components/admin/admin-utils';
import type { AdminRankItem } from '@/components/admin/types';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const url = new URL(req.url);
    const search = url.searchParams.get('search')?.trim() || '';
    const onlyVip = url.searchParams.get('onlyVip') === '1';

    const ranks = await ctx.scope.listRanks();
    const rankMap = new Map<number, AdminRankItem>();
    for (const r of ranks) {
      rankMap.set(r.id, serializeRankRow(r));
    }

    const conditions: SQL[] = [
      eq(tenantMembers.tenantId, ctx.tenant.id),
      eq(tenantMembers.isActive, true),
    ];
    if (onlyVip) {
      conditions.push(eq(tenantMembers.isFeaturedVip, true));
    }
    if (search) {
      const q = `%${search}%`;
      const cond = or(
        like(tenantMembers.nickname, q),
        like(tenantMembers.username, q),
        like(tenantMembers.decoratedNick, q)
      );
      if (cond) conditions.push(cond);
    }

    const rows = await db
      .select()
      .from(tenantMembers)
      .where(and(...conditions))
      .orderBy(desc(tenantMembers.isFeaturedVip), desc(tenantMembers.likesCount), asc(tenantMembers.id))
      .limit(200);

    return Response.json({
      members: rows.map((m) => sanitizeMemberRow(m, rankMap)),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
