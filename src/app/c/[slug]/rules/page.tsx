import Link from 'next/link';
import { ArrowRight, BookOpen, ShieldCheck } from 'lucide-react';
import {
  loadTenantForLayout,
  toTenantPublicInfo,
} from '@/components/chat/server/tenant-server';

export const dynamic = 'force-dynamic';

interface RuleSection {
  title: string;
  items: string[];
}

const KEY_LABELS: Record<string, string> = {
  general: 'القوانين العامة',
  moderators: 'قوانين المراقبين والإدارة',
  warnings: 'سياسة التنبيهات',
  violations: 'المخالفات والجزاءات',
  supers: 'قوانين السوابر',
};

function parseRulesSections(raw: Record<string, unknown> | null | undefined): RuleSection[] {
  if (!raw || typeof raw !== 'object') {
    return [
      {
        title: 'القوانين العامة للشات',
        items: [
          'احترام جميع الأعضاء والزوار والالتزام بأدب الحوار.',
          'يُمنع نشر الروابط الإعلانية أو الترويج لشاتات أخرى.',
          'الالتزام بتعليمات المراقبين والإدارة داخل الغرف.',
        ],
      },
    ];
  }

  if (Array.isArray(raw.sections)) {
    const parsed = raw.sections
      .filter(
        (s): s is { title?: unknown; items?: unknown } =>
          Boolean(s) && typeof s === 'object'
      )
      .map((s) => ({
        title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : 'قسم القوانين',
        items: Array.isArray(s.items)
          ? s.items.filter((i): i is string => typeof i === 'string' && i.trim().length > 0)
          : [],
      }))
      .filter((s) => s.items.length > 0);
    if (parsed.length > 0) return parsed;
  }

  const structured: RuleSection[] = [];
  for (const key of ['general', 'moderators', 'warnings', 'violations', 'supers']) {
    const val = raw[key];
    if (Array.isArray(val)) {
      const items = val.filter(
        (i): i is string => typeof i === 'string' && i.trim().length > 0
      );
      if (items.length > 0) {
        structured.push({ title: KEY_LABELS[key] ?? key, items });
      }
    } else if (typeof val === 'string' && val.trim().length > 0) {
      const items = val
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (items.length > 0) {
        structured.push({ title: KEY_LABELS[key] ?? key, items });
      }
    }
  }

  if (structured.length > 0) return structured;

  return [
    {
      title: 'القوانين العامة للشات',
      items: ['احترام جميع الأعضاء والزوار والالتزام بأدب الحوار.'],
    },
  ];
}

export default async function TenantRulesPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { tenant, settings } = await loadTenantForLayout(slug);

  if (!tenant || tenant.status !== 'active') {
    return null;
  }

  const info = toTenantPublicInfo(tenant, settings);
  const sections = parseRulesSections(settings?.rulesJson);

  return (
    <main className="min-h-screen px-4 py-8 md:py-12 max-w-4xl mx-auto">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-slate-900/75 p-5 backdrop-blur">
        <div className="flex items-center gap-3">
          {info.logoMediaId ? (
            <img
              src={`/api/t/${info.slug}/media/${info.logoMediaId}`}
              alt={info.settings.chatTitle}
              className="h-12 w-12 rounded-xl object-cover border border-white/15"
            />
          ) : (
            <div
              className="flex h-12 w-12 items-center justify-center rounded-xl text-white shadow-lg"
              style={{ backgroundColor: info.settings.primaryColor }}
            >
              <BookOpen className="h-6 w-6" />
            </div>
          )}
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-white">
              قوانين {info.settings.chatTitle}
            </h1>
            <p className="text-xs text-slate-400">
              الالتزام بهذه البنود يضمن بيئة محترمة وممتعة لجميع الأعضاء والزوار
            </p>
          </div>
        </div>

        <Link
          href={`/c/${info.slug}`}
          className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90"
          style={{ backgroundColor: info.settings.primaryColor }}
        >
          <ArrowRight className="h-4 w-4" />
          العودة إلى الشات
        </Link>
      </div>

      <div className="grid gap-5">
        {sections.map((section, idx) => (
          <section
            key={`${section.title}-${idx}`}
            className="rounded-2xl border border-white/10 bg-slate-900/70 p-6 shadow-xl backdrop-blur"
          >
            <div className="mb-4 flex items-center gap-2.5 border-b border-white/10 pb-3">
              <ShieldCheck
                className="h-5 w-5 shrink-0"
                style={{ color: info.settings.primaryColor }}
              />
              <h2 className="text-lg font-bold text-white">{section.title}</h2>
            </div>
            <ul className="space-y-2.5">
              {section.items.map((item, itemIdx) => (
                <li
                  key={itemIdx}
                  className="flex items-start gap-3 text-sm text-slate-200 leading-relaxed"
                >
                  <span
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: info.settings.accentColor }}
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div className="mt-8 text-center">
        <Link
          href={`/c/${info.slug}`}
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-slate-900/80 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition"
        >
          <ArrowRight className="h-4 w-4" />
          العودة إلى صفحة الدخول للشات
        </Link>
      </div>
    </main>
  );
}
