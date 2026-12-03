import { isSafeRegexPattern } from '@/lib/arabic';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
} from '@/components/admin/admin-utils';

const ALLOWED_MATCH_TYPES = new Set(['exact', 'substring', 'regex']);
const ALLOWED_ACTIONS = new Set(['replace', 'block', 'warn', 'mute', 'ban']);

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const rules = await ctx.scope.listWordFilters(false);

    return Response.json({
      filters: rules.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const pattern = typeof body.pattern === 'string' ? body.pattern.trim() : '';
    if (pattern.length === 0 || pattern.length > 191) {
      throw new AdminValidationError(
        400,
        'INVALID_PATTERN',
        'يرجى إدخال الكلمة أو النمط المراد حظره (1 إلى 191 حرفاً)'
      );
    }

    const matchType =
      typeof body.matchType === 'string' ? body.matchType.trim().toLowerCase() : 'substring';
    if (!ALLOWED_MATCH_TYPES.has(matchType)) {
      throw new AdminValidationError(
        400,
        'INVALID_MATCH_TYPE',
        'نوع المطابقة يجب أن يكون exact أو substring أو regex'
      );
    }

    if (matchType === 'regex' && !isSafeRegexPattern(pattern)) {
      throw new AdminValidationError(
        400,
        'INVALID_REGEX',
        'تعبير Regex غير صالح أو غير آمن للأداء (تجنب التكرار المتداخل والمرجع الخلفي)'
      );
    }

    const action =
      typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'replace';
    if (!ALLOWED_ACTIONS.has(action)) {
      throw new AdminValidationError(
        400,
        'INVALID_ACTION',
        'الإجراء غير مدعوم (المتاح: replace, block, warn, mute, ban)'
      );
    }

    const replacement =
      typeof body.replacement === 'string' && body.replacement.trim().length > 0
        ? body.replacement.trim().slice(0, 64)
        : '***';

    let muteDurationMinutes: number | null = null;
    if (action === 'mute') {
      const mins =
        body.muteDurationMinutes !== undefined && body.muteDurationMinutes !== null
          ? Number(body.muteDurationMinutes)
          : 15;
      if (!Number.isSafeInteger(mins) || mins < 1 || mins > 43200) {
        throw new AdminValidationError(
          400,
          'INVALID_MUTE_DURATION',
          'مدة الكتم التلقائي بالدقائق يجب أن تكون بين 1 و 43200'
        );
      }
      muteDurationMinutes = mins;
    }

    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;

    const created = await ctx.scope.upsertWordFilter({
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
      action: 'admin.word_filter.create',
      targetType: 'word_filter',
      targetId: String(created.id),
      targetLabel: created.pattern,
      metadataJson: { matchType, action, isActive },
    });

    return Response.json(
      {
        filter: {
          ...created,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return adminErrorResponse(err);
  }
}
