import { isSafeRegexPattern, matchWordFilters, type WordFilterRule } from '@/lib/arabic';
import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
} from '@/components/admin/admin-utils';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const text = typeof body.text === 'string' ? body.text : '';
    if (!text.trim()) {
      throw new AdminValidationError(400, 'EMPTY_TEXT', 'يرجى إدخال نص لتجربة الفلتر');
    }

    const includeInactive = Boolean(body.includeInactive);
    const dbRules = await ctx.scope.listWordFilters(!includeInactive);

    const rules: WordFilterRule[] = dbRules.map((r) => ({
      id: r.id,
      pattern: r.pattern,
      normalizedPattern: r.normalizedPattern,
      matchType: r.matchType,
      action: r.action,
      replacement: r.replacement,
      muteDurationMinutes: r.muteDurationMinutes,
      isActive: includeInactive ? true : r.isActive,
    }));

    if (body.previewRule && typeof body.previewRule === 'object') {
      const pr = body.previewRule as Record<string, unknown>;
      const pat = typeof pr.pattern === 'string' ? pr.pattern.trim() : '';
      const mt = typeof pr.matchType === 'string' ? pr.matchType.trim().toLowerCase() : 'substring';
      const act = typeof pr.action === 'string' ? pr.action.trim().toLowerCase() : 'replace';
      if (pat) {
        if (mt === 'regex' && !isSafeRegexPattern(pat)) {
          throw new AdminValidationError(400, 'INVALID_REGEX', 'تعبير Regex غير صالح أو غير آمن للأداء');
        }
        if (
          (mt === 'exact' || mt === 'substring' || mt === 'regex') &&
          (act === 'replace' || act === 'block' || act === 'warn' || act === 'mute' || act === 'ban')
        ) {
          rules.push({
            id: -1,
            pattern: pat,
            matchType: mt,
            action: act,
            replacement: typeof pr.replacement === 'string' ? pr.replacement : '***',
            muteDurationMinutes:
              typeof pr.muteDurationMinutes === 'number' ? pr.muteDurationMinutes : 15,
            isActive: true,
          });
        }
      }
    }

    const result = matchWordFilters(text, rules);
    return Response.json({ result });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
