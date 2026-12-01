import { and, desc, eq, isNotNull, isNull, type SQL } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { auditLogs, tenants } from '@/db/schema';
import { requirePlatformAuth } from '@/lib/auth';
import { handleApiError, jsonOk } from '../../_lib/http';
import { parsePositiveIntId } from '../../_lib/validation';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    await requirePlatformAuth(req, ['super_admin']);

    const url = new URL(req.url);
    const scopeParam = url.searchParams.get('scope')?.trim() ?? 'all';
    const tenantIdRaw = url.searchParams.get('tenantId')?.trim() ?? '';
    const limitRaw = Number(url.searchParams.get('limit') ?? 100);
    const limit =
      Number.isSafeInteger(limitRaw) && limitRaw >= 1 && limitRaw <= 250
        ? limitRaw
        : 100;

    const conditions: SQL[] = [];
    if (scopeParam === 'platform') {
      conditions.push(isNull(auditLogs.tenantId));
    } else if (scopeParam === 'tenants') {
      conditions.push(isNotNull(auditLogs.tenantId));
    }

    if (tenantIdRaw) {
      const parsedId = parsePositiveIntId(tenantIdRaw);
      if (parsedId) {
        conditions.push(eq(auditLogs.tenantId, parsedId));
      }
    }

    const rows = await db
      .select({
        id: auditLogs.id,
        tenantId: auditLogs.tenantId,
        actorPlatformUserId: auditLogs.actorPlatformUserId,
        actorMemberId: auditLogs.actorMemberId,
        actorLabel: auditLogs.actorLabel,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        targetLabel: auditLogs.targetLabel,
        reason: auditLogs.reason,
        metadataJson: auditLogs.metadataJson,
        createdAt: auditLogs.createdAt,
        tenantSlug: tenants.slug,
        tenantName: tenants.name,
      })
      .from(auditLogs)
      .leftJoin(tenants, eq(auditLogs.tenantId, tenants.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLogs.id))
      .limit(limit);

    return jsonOk({ ok: true, logs: rows });
  } catch (err) {
    return handleApiError(err);
  }
}
