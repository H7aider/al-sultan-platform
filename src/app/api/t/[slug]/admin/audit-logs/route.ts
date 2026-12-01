import { and, desc, eq, like, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { auditLogs } from '@/db/schema';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import { adminErrorResponse } from '@/components/admin/admin-utils';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const url = new URL(req.url);
    const actionFilter = url.searchParams.get('action')?.trim() || '';
    const targetType = url.searchParams.get('targetType')?.trim() || '';
    const actorMemberIdRaw = url.searchParams.get('actorMemberId')?.trim() || '';
    const q = url.searchParams.get('q')?.trim() || '';
    const format = url.searchParams.get('format')?.trim().toLowerCase() || 'json';
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 100), 1), 500);
    const offset = Math.max(Number(url.searchParams.get('offset') || 0), 0);

    const conditions: SQL[] = [eq(auditLogs.tenantId, ctx.tenant.id)];
    if (actionFilter) {
      conditions.push(like(auditLogs.action, `${actionFilter}%`));
    }
    if (targetType) {
      conditions.push(eq(auditLogs.targetType, targetType));
    }
    if (actorMemberIdRaw) {
      const actorId = Number(actorMemberIdRaw);
      if (Number.isSafeInteger(actorId) && actorId > 0) {
        conditions.push(eq(auditLogs.actorMemberId, actorId));
      }
    }
    if (q) {
      const pattern = `%${q}%`;
      const cond = or(
        like(auditLogs.actorLabel, pattern),
        like(auditLogs.action, pattern),
        like(auditLogs.targetLabel, pattern),
        like(auditLogs.reason, pattern)
      );
      if (cond) conditions.push(cond);
    }

    const [rows, [countRow]] = await Promise.all([
      db
        .select()
        .from(auditLogs)
        .where(and(...conditions))
        .orderBy(desc(auditLogs.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`COUNT(*)` })
        .from(auditLogs)
        .where(and(...conditions)),
    ]);

    const items = rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    }));

    if (format === 'csv') {
      const escapeCsv = (val: unknown) => {
        const raw = val === null || val === undefined ? '' : String(val);
        const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const header = [
        'id',
        'createdAt',
        'actorLabel',
        'action',
        'targetType',
        'targetId',
        'targetLabel',
        'reason',
      ].join(',');
      const lines = items.map((item) =>
        [
          item.id,
          item.createdAt,
          item.actorLabel,
          item.action,
          item.targetType ?? '',
          item.targetId ?? '',
          item.targetLabel ?? '',
          item.reason ?? '',
        ]
          .map(escapeCsv)
          .join(',')
      );
      const csv = '\uFEFF' + [header, ...lines].join('\r\n');
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="audit-logs-${ctx.tenant.slug}.csv"`,
        },
      });
    }

    return Response.json({
      logs: items,
      total: Number(countRow?.total || 0),
      limit,
      offset,
      immutable: true,
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

function methodNotAllowed() {
  return Response.json(
    {
      error: 'سجل التدقيق غير قابل للتعديل أو الحذف لضمان النزاهة',
      code: 'METHOD_NOT_ALLOWED',
    },
    { status: 405, headers: { Allow: 'GET' } }
  );
}

export async function POST() {
  return methodNotAllowed();
}

export async function PUT() {
  return methodNotAllowed();
}

export async function PATCH() {
  return methodNotAllowed();
}

export async function DELETE() {
  return methodNotAllowed();
}
