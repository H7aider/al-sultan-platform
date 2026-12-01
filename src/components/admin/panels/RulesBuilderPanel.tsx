'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, ExternalLink, Plus, Save, Trash2 } from 'lucide-react';
import { adminFetch } from '../api-client';
import type { RulesSection, TenantRulesDocument } from '../types';

const PRESET_TEMPLATES: RulesSection[] = [
  {
    title: 'القوانين العامة للأعضاء والزوار',
    items: [
      'الالتزام بالاحترام المتبادل وتجنب الإساءة أو التطاول.',
      'يُمنع نشر الروابط الخارجية أو الترويج لشاتات أخرى.',
    ],
  },
  {
    title: 'قوانين المراقبين',
    items: [
      'التدرج في العقوبات من التنبيه فالكتم قبل الطرد.',
      'عدم إساءة استخدام الصلاحيات لأغراض شخصية.',
    ],
  },
  {
    title: 'قوانين السوابر',
    items: [
      'الإشراف على تطبيق القوانين ومتابعة بلاغات المراقبين.',
      'مراجعة سجل المخالفات قبل تنفيذ الحظر الدائم.',
    ],
  },
  {
    title: 'آلية المخالفات',
    items: [
      'المخالفة الأولى: تنبيه إداري رسمي.',
      'المخالفة الثانية: كتم كتابي مؤقت.',
      'المخالفة الثالثة: طرد أو حظر من الشات.',
    ],
  },
];

export function RulesBuilderPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [intro, setIntro] = useState('');
  const [updatedNote, setUpdatedNote] = useState('');
  const [sections, setSections] = useState<RulesSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchRules = useCallback(async () => {
    const res = await adminFetch<{ rules: TenantRulesDocument }>(
      `/api/t/${slug}/admin/rules`
    );
    return res.rules;
  }, [slug]);

  useEffect(() => {
    let active = true;
    fetchRules()
      .then((rules) => {
        if (active) {
          setIntro(rules.intro || '');
          setUpdatedNote(rules.updatedNote || '');
          setSections(rules.sections || []);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل صفحة القوانين', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchRules, onNotify]);

  const addSection = (template?: RulesSection) => {
    setSections((prev) => [
      ...prev,
      template
        ? { title: template.title, items: [...template.items] }
        : { title: 'قسم قوانين جديد', items: ['بند جديد'] },
    ]);
  };

  const moveSection = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= sections.length) return;
    setSections((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await adminFetch<{ rules: TenantRulesDocument }>(
        `/api/t/${slug}/admin/rules`,
        {
          method: 'PUT',
          body: JSON.stringify({ intro, updatedNote, sections }),
        }
      );
      setSections(res.rules.sections);
      onNotify('تم حفظ ونشر صفحة القوانين بنجاح', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ القوانين', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
        جاري تحميل منشئ القوانين...
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">منشئ صفحة القوانين</h2>
          <p className="text-sm text-slate-400">
            تخصيص أقسام وبنود صفحة القوانين العامة الظاهرة للأعضاء والزوار
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/c/${slug}/rules`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            معاينة /c/{slug}/rules
          </a>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'جاري الحفظ...' : 'حفظ القوانين'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">مقدمة ترحيبية</label>
          <input
            value={intro}
            onChange={(e) => setIntro(e.target.value)}
            placeholder="أهلاً بكم — الالتزام بهذه القوانين يحفظ رقي الشات"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">ملاحظة آخر تحديث</label>
          <input
            value={updatedNote}
            onChange={(e) => setUpdatedNote(e.target.value)}
            placeholder="مثال: آخر تحديث بواسطة الإدارة 2026"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-400">قوالب سريعة:</span>
        {PRESET_TEMPLATES.map((tpl) => (
          <button
            key={tpl.title}
            type="button"
            onClick={() => addSection(tpl)}
            className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            + {tpl.title}
          </button>
        ))}
        <button
          type="button"
          onClick={() => addSection()}
          className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/20"
        >
          <Plus className="h-3.5 w-3.5" />
          قسم فارغ
        </button>
      </div>

      <div className="space-y-4">
        {sections.map((sec, sIdx) => (
          <div
            key={`${sIdx}-${sec.title}`}
            className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <BookOpen className="h-4 w-4 text-amber-400" />
              <input
                value={sec.title}
                onChange={(e) => {
                  const val = e.target.value;
                  setSections((prev) =>
                    prev.map((item, i) => (i === sIdx ? { ...item, title: val } : item))
                  );
                }}
                required
                placeholder="عنوان القسم"
                className="min-w-[200px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-bold text-white"
              />
              <button
                type="button"
                onClick={() => moveSection(sIdx, -1)}
                disabled={sIdx === 0}
                className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 disabled:opacity-40"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => moveSection(sIdx, 1)}
                disabled={sIdx === sections.length - 1}
                className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 disabled:opacity-40"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setSections((prev) => prev.filter((_, i) => i !== sIdx))
                }
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-2 ps-4">
              {sec.items.map((itemText, iIdx) => (
                <div key={iIdx} className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-500">{iIdx + 1}.</span>
                  <input
                    value={itemText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSections((prev) =>
                        prev.map((s, si) =>
                          si === sIdx
                            ? {
                                ...s,
                                items: s.items.map((it, ii) => (ii === iIdx ? val : it)),
                              }
                            : s
                        )
                      );
                    }}
                    className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-sm text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setSections((prev) =>
                        prev.map((s, si) =>
                          si === sIdx
                            ? { ...s, items: s.items.filter((_, ii) => ii !== iIdx) }
                            : s
                        )
                      )
                    }
                    className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-950/60"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setSections((prev) =>
                    prev.map((s, si) =>
                      si === sIdx ? { ...s, items: [...s.items, ''] } : s
                    )
                  )
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                <Plus className="h-3.5 w-3.5" />
                إضافة بند جديد
              </button>
            </div>
          </div>
        ))}
      </div>
    </form>
  );
}
