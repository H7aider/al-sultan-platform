import { and, asc, desc, eq, gt, isNotNull, like, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { tenantMembers, tenantRanks } from '@/db/schema';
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
    const type = url.searchParams.get('type')?.trim().toLowerCase() || 'all';
    const status = url.searchParams.get('status')?.trim().toLowerCase() || 'all';
    const rankIdParam = url.searchParams.get('rankId')?.trim() || '';
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 100), 1), 250);
    const offset = Math.max(Number(url.searchParams.get('offset') || 0), 0);

    const ranks = await ctx.scope.listRanks();
    const rankMap = new Map<number, AdminRankItem>();
    for (const r of ranks) {
      rankMap.set(r.id, serializeRankRow(r));
    }

    const conditions: SQL[] = [eq(tenantMembers.tenantId, ctx.tenant.id)];
    const now = new Date();

    if (search) {
      const q = `%${search}%`;
      const strippedNum = Number(search.replace(/^#/, ''));
      const conds = [
        like(tenantMembers.username, q),
        like(tenantMembers.nickname, q),
        like(tenantMembers.decoratedNick, q),
      ];
      if (Number.isSafeInteger(strippedNum) && strippedNum > 0) {
        conds.push(eq(tenantMembers.memberNumber, strippedNum));
      }
      const cond = or(...conds);
      if (cond) conditions.push(cond);
    }

    if (type === 'registered') {
      conditions.push(eq(tenantMembers.isGuest, false));
    } else if (type === 'guests') {
      conditions.push(eq(tenantMembers.isGuest, true));
    } else if (type === 'vip') {
      conditions.push(eq(tenantMembers.isFeaturedVip, true));
    } else if (type === 'muted') {
      conditions.push(
        and(isNotNull(tenantMembers.isMutedUntil), gt(tenantMembers.isMutedUntil, now))!
      );
    } else if (type === 'watched') {
      conditions.push(eq(tenantMembers.isWatched, true));
    }

    if (status === 'active') {
      conditions.push(eq(tenantMembers.isActive, true));
    } else if (status === 'inactive') {
      conditions.push(eq(tenantMembers.isActive, false));
    }

    if (rankIdParam) {
      const rid = Number(rankIdParam);
      if (Number.isSafeInteger(rid) && rid > 0) {
        conditions.push(eq(tenantMembers.rankId, rid));
      }
    }

    const [rows, [countRow]] = await Promise.all([
      db
        .select()
        .from(tenantMembers)
        .where(and(...conditions))
        .orderBy(desc(tenantMembers.isFeaturedVip), desc(tenantMembers.likesCount), asc(tenantMembers.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`COUNT(*)` })
        .from(tenantMembers)
        .where(and(...conditions)),
    ]);

    const rankRows = await db
      .select()
      .from(tenantRanks)
      .where(eq(tenantRanks.tenantId, ctx.tenant.id))
      .orderBy(desc(tenantRanks.weight));

    return Response.json({
      members: rows.map((m) => sanitizeMemberRow(m, rankMap)),
      ranks: rankRows.map(serializeRankRow),
      total: Number(countRow?.total || 0),
      limit,
      offset,
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
