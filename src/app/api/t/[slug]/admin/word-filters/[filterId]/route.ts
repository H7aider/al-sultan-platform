import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { wordFilters } from '@/db/schema';
import { isSafeRegexPattern } from '@/lib/arabic';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  parsePositiveId,
} from '@/components/admin/admin-utils';

const ALLOWED_MATCH_TYPES = new Set(['exact', 'substring', 'regex']);
const ALLOWED_ACTIONS = new Set(['replace', 'block', 'warn', 'mute', 'ban']);

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; filterId: string }> }
) {
  try {
    const { slug, filterId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const id = parsePositiveId(filterId, 'معرف الفلتر');

    const [row] = await db
      .select()
      .from(wordFilters)
      .where(and(eq(wordFilters.tenantId, ctx.tenant.id), eq(wordFilters.id, id)))
      .limit(1);

    if (!row) {
      throw new AdminValidationError(404, 'FILTER_NOT_FOUND', 'قاعدة الفلتر غير موجودة');
    }

    return Response.json({
      filter: { ...row, createdAt: row.createdAt.toISOString() },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; filterId: string }> }
) {
  try {
    const { slug, filterId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const id = parsePositiveId(filterId, 'معرف الفلتر');

    const [existing] = await db
      .select()
      .from(wordFilters)
      .where(and(eq(wordFilters.tenantId, ctx.tenant.id), eq(wordFilters.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'FILTER_NOT_FOUND', 'قاعدة الفلتر غير موجودة');
    }

    const body = await parseJsonBody<Record<string, unknown>>(req);
    const pattern =
      body.pattern !== undefined ? String(body.pattern).trim() : existing.pattern;
    if (pattern.length === 0 || pattern.length > 191) {
      throw new AdminValidationError(400, 'INVALID_PATTERN', 'الكلمة أو النمط غير صالح');
    }

    const matchType =
      body.matchType !== undefined
        ? String(body.matchType).trim().toLowerCase()
        : existing.matchType;
    if (!ALLOWED_MATCH_TYPES.has(matchType)) {
      throw new AdminValidationError(400, 'INVALID_MATCH_TYPE', 'نوع المطابقة غير مدعوم');
    }

    if (matchType === 'regex' && !isSafeRegexPattern(pattern)) {
      throw new AdminValidationError(
        400,
        'INVALID_REGEX',
        'تعبير Regex غير صالح أو غير آمن للأداء'
      );
    }

    const action =
      body.action !== undefined
        ? String(body.action).trim().toLowerCase()
        : existing.action;
    if (!ALLOWED_ACTIONS.has(action)) {
      throw new AdminValidationError(
        400,
        'INVALID_ACTION',
        'الإجراء غير مدعوم (المتاح: replace, block, warn, mute, ban)'
      );
    }

    const replacement =
      body.replacement !== undefined
        ? String(body.replacement).trim().slice(0, 64) || '***'
        : existing.replacement;

    let muteDurationMinutes = existing.muteDurationMinutes;
    if (action === 'mute') {
      const mins =
        body.muteDurationMinutes !== undefined && body.muteDurationMinutes !== null
          ? Number(body.muteDurationMinutes)
          : existing.muteDurationMinutes ?? 15;
      if (!Number.isSafeInteger(mins) || mins < 1 || mins > 43200) {
        throw new AdminValidationError(400, 'INVALID_MUTE_DURATION', 'مدة الكتم غير صالحة');
      }
      muteDurationMinutes = mins;
    } else if (body.action !== undefined) {
      muteDurationMinutes = null;
    }

    const isActive =
      typeof body.isActive === 'boolean' ? body.isActive : existing.isActive;

    const updated = await ctx.scope.upsertWordFilter({
      id: existing.id,
      pattern,
      matchType: matchType as 'exact' | 'substring' | 'regex',
      action: action as 'replace' | 'block' | 'warn' | 'mute' | 'ban',
      replacement,
      muteDurationMinutes,
      isActive,
    });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.word_filter.update',
      targetType: 'word_filter',
      targetId: String(id),
      targetLabel: updated.pattern,
      metadataJson: { matchType, action, isActive },
    });

    return Response.json({
      filter: { ...updated, createdAt: updated.createdAt.toISOString() },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; filterId: string }> }
) {
  try {
    const { slug, filterId } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const id = parsePositiveId(filterId, 'معرف الفلتر');

    const [existing] = await db
      .select()
      .from(wordFilters)
      .where(and(eq(wordFilters.tenantId, ctx.tenant.id), eq(wordFilters.id, id)))
      .limit(1);

    if (!existing) {
      throw new AdminValidationError(404, 'FILTER_NOT_FOUND', 'قاعدة الفلتر غير موجودة');
    }

    await ctx.scope.deleteWordFilter(id);
    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.word_filter.delete',
      targetType: 'word_filter',
      targetId: String(id),
      targetLabel: existing.pattern,
    });

    return Response.json({ deleted: true, id });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
