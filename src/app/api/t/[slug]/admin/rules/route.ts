import { requireTenantAdminAuth } from '@/components/admin/admin-auth';
import {
  adminErrorResponse,
  AdminValidationError,
  parseJsonBody,
  stripHtmlTags,
} from '@/components/admin/admin-utils';
import type { RulesSection, TenantRulesDocument } from '@/components/admin/types';

function normalizeRulesDocument(raw: unknown): TenantRulesDocument {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const intro = typeof obj.intro === 'string' ? obj.intro : '';
  const updatedNote = typeof obj.updatedNote === 'string' ? obj.updatedNote : '';
  const rawSections = Array.isArray(obj.sections) ? obj.sections : [];

  const sections: RulesSection[] = [];
  for (const s of rawSections) {
    if (!s || typeof s !== 'object') continue;
    const rec = s as Record<string, unknown>;
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const items = Array.isArray(rec.items)
      ? rec.items
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
      : [];
    if (title) {
      sections.push({
        id: typeof rec.id === 'string' ? rec.id : undefined,
        title,
        items,
      });
    }
  }

  return { intro, updatedNote, sections };
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug);
    const settings = await ctx.scope.getSettings();
    const rules = normalizeRulesDocument(settings?.rulesJson);

    return Response.json({ rules });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

async function handleSaveRules(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const ctx = await requireTenantAdminAuth(req, slug, { ownerOnly: true });
    const body = await parseJsonBody<Record<string, unknown>>(req);

    const intro =
      typeof body.intro === 'string' ? stripHtmlTags(body.intro).slice(0, 600) : '';
    const updatedNote =
      typeof body.updatedNote === 'string'
        ? stripHtmlTags(body.updatedNote).slice(0, 200)
        : '';

    if (!Array.isArray(body.sections)) {
      throw new AdminValidationError(400, 'INVALID_SECTIONS', 'يجب إرسال مصفوفة أقسام القوانين');
    }
    if (body.sections.length > 20) {
      throw new AdminValidationError(400, 'TOO_MANY_SECTIONS', 'الحد الأقصى لأقسام القوانين هو 20 قسماً');
    }

    const sections: RulesSection[] = [];
    for (let i = 0; i < body.sections.length; i++) {
      const sec = body.sections[i];
      if (!sec || typeof sec !== 'object') {
        throw new AdminValidationError(400, 'INVALID_SECTION', 'بيانات قسم القوانين غير صالحة');
      }
      const rec = sec as Record<string, unknown>;
      const title = typeof rec.title === 'string' ? stripHtmlTags(rec.title).slice(0, 120) : '';
      if (!title) {
        throw new AdminValidationError(
          400,
          'EMPTY_SECTION_TITLE',
          `عنوان القسم رقم ${i + 1} لا يمكن أن يكون فارغاً`
        );
      }

      const rawItems = Array.isArray(rec.items) ? rec.items : [];
      if (rawItems.length > 50) {
        throw new AdminValidationError(400, 'TOO_MANY_ITEMS', 'الحد الأقصى لبنود القسم الواحد 50 بنداً');
      }

      const items = rawItems
        .map((item) => (typeof item === 'string' ? stripHtmlTags(item).slice(0, 500) : ''))
        .filter((item) => item.length > 0);

      sections.push({
        id:
          typeof rec.id === 'string' && rec.id.trim().length > 0
            ? stripHtmlTags(rec.id).slice(0, 40)
            : `sec_${i + 1}`,
        title,
        items,
      });
    }

    const rulesJson: Record<string, unknown> = {
      intro,
      updatedNote,
      sections,
    };

    await ctx.scope.updateSettings({ rulesJson });

    await ctx.scope.writeAuditLog({
      actorPlatformUserId: ctx.actorPlatformUserId,
      actorMemberId: ctx.actorMemberId,
      actorLabel: ctx.actorLabel,
      action: 'admin.rules.update',
      targetType: 'settings',
      targetId: String(ctx.tenant.id),
      targetLabel: 'صفحة القوانين',
      metadataJson: { sectionsCount: sections.length },
    });

    return Response.json({
      rules: { intro, updatedNote, sections },
    });
  } catch (err) {
    return adminErrorResponse(err);
  }
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  return handleSaveRules(req, context);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  return handleSaveRules(req, context);
}
