'use client';

import { useCallback, useEffect, useState } from 'react';
import { FlaskConical, Plus, ShieldBan, ToggleLeft, ToggleRight, Trash2 } from 'lucide-react';
import { adminFetch } from '../api-client';
import type { AdminWordFilterItem } from '../types';

const ACTION_LABELS: Record<AdminWordFilterItem['action'], string> = {
  replace: 'استبدال بـ ***',
  block: 'منع الإرسال',
  warn: 'تحذير تلقائي',
  mute: 'كتم تلقائي',
  ban: 'حظر تلقائي',
};

export function WordFiltersPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [filters, setFilters] = useState<AdminWordFilterItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [pattern, setPattern] = useState('');
  const [matchType, setMatchType] = useState<AdminWordFilterItem['matchType']>('substring');
  const [action, setAction] = useState<AdminWordFilterItem['action']>('replace');
  const [replacement, setReplacement] = useState('***');
  const [muteDurationMinutes, setMuteDurationMinutes] = useState(15);
  const [saving, setSaving] = useState(false);

  const [testText, setTestText] = useState('');
  const [testResult, setTestResult] = useState<{
    matched: boolean;
    blocked: boolean;
    highestAction: string | null;
    sanitizedText: string;
    matches: Array<{ pattern: string; action: string }>;
  } | null>(null);

  const fetchFilters = useCallback(async () => {
    const res = await adminFetch<{ filters: AdminWordFilterItem[] }>(
      `/api/t/${slug}/admin/word-filters`
    );
    return res.filters;
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setFilters(await fetchFilters());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل فلاتر الكلمات', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchFilters, onNotify]);

  useEffect(() => {
    let active = true;
    fetchFilters()
      .then((list) => {
        if (active) setFilters(list);
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل فلاتر الكلمات', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchFilters, onNotify]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/word-filters`, {
        method: 'POST',
        body: JSON.stringify({
          pattern,
          matchType,
          action,
          replacement,
          muteDurationMinutes: action === 'mute' ? Number(muteDurationMinutes) : null,
          isActive: true,
        }),
      });
      onNotify('تمت إضافة قاعدة الفلتر بنجاح', 'success');
      setPattern('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إضافة القاعدة', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (f: AdminWordFilterItem) => {
    try {
      await adminFetch(`/api/t/${slug}/admin/word-filters/${f.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !f.isActive }),
      });
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث القاعدة', 'error');
    }
  };

  const handleDelete = async (f: AdminWordFilterItem) => {
    if (!window.confirm(`حذف فلتر "${f.pattern}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/word-filters/${f.id}`, {
        method: 'DELETE',
      });
      onNotify('تم حذف قاعدة الفلتر', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف الفلتر', 'error');
    }
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testText.trim()) return;
    try {
      const res = await adminFetch<{
        result: {
          matched: boolean;
          blocked: boolean;
          highestAction: string | null;
          sanitizedText: string;
          matches: Array<{ pattern: string; action: string }>;
        };
      }>(`/api/t/${slug}/admin/word-filters/test`, {
        method: 'POST',
        body: JSON.stringify({ text: testText }),
      });
      setTestResult(res.result);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر اختبار النص', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white">حظر الكلمات والفلاتر التلقائية</h2>
        <p className="text-sm text-slate-400">
          توحيد تلقائي للنص العربي (التشكيل والتطويل والحروف المتصلة) وحماية RE2 للأنماط المتقدمة
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <h3 className="flex items-center gap-2 font-bold text-white">
          <Plus className="h-4 w-4 text-amber-400" />
          إضافة كلمة أو نمط محظور
        </h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-300">الكلمة أو النمط</label>
            <input
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              required
              placeholder="مثال: اعلان شات أو تعبير Regex آمن"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">نوع المطابقة</label>
            <select
              value={matchType}
              onChange={(e) => setMatchType(e.target.value as AdminWordFilterItem['matchType'])}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="substring">جزئية ذكية (substring)</option>
              <option value="exact">كلمة مطابقة (exact)</option>
              <option value="regex">تعبير قياسي آمن (regex)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">الإجراء التلقائي</label>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as AdminWordFilterItem['action'])}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="replace">استبدال (replace)</option>
              <option value="block">منع الإرسال (block)</option>
              <option value="warn">تحذير (warn)</option>
              <option value="mute">كتم تلقائي (mute)</option>
              <option value="ban">حظر تلقائي (ban)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {action === 'replace' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">النص البديل</label>
              <input
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          )}
          {action === 'mute' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">مدة الكتم (بالدقائق)</label>
              <input
                type="number"
                min={1}
                max={43200}
                value={muteDurationMinutes}
                onChange={(e) => setMuteDurationMinutes(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {saving ? 'جاري الإضافة...' : 'إضافة الفلتر'}
          </button>
        </div>
      </form>

      <form
        onSubmit={handleRunTest}
        className="space-y-3 rounded-2xl border border-indigo-500/30 bg-indigo-950/20 p-5"
      >
        <div className="flex items-center gap-2 font-bold text-indigo-300">
          <FlaskConical className="h-4 w-4" />
          مختبر الفلتر الحي (اختبار التحايل بالتشكيل والتطويل)
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            placeholder="اكتب جملة عربية لاختبار الفلاتر الحالية..."
            className="min-w-[240px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          <button
            type="submit"
            className="rounded-xl bg-indigo-500 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-400"
          >
            اختبار النص
          </button>
        </div>
        {testResult && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-xs space-y-1">
            <div>
              النتيجة:{' '}
              <span className={testResult.matched ? 'font-bold text-rose-400' : 'font-bold text-emerald-400'}>
                {testResult.matched
                  ? `تم الرصد (${testResult.highestAction}) ${testResult.blocked ? '— محجوب' : ''}`
                  : 'النص سليم ولم يطابق أي فلتر'}
              </span>
            </div>
            {testResult.matched && (
              <div className="text-slate-300">النص بعد المعالجة: {testResult.sanitizedText}</div>
            )}
          </div>
        )}
      </form>

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-start text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/70 text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3">النمط</th>
              <th className="px-4 py-3">المطابقة</th>
              <th className="px-4 py-3">الإجراء</th>
              <th className="px-4 py-3">الحالة</th>
              <th className="px-4 py-3">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                  جاري التحميل...
                </td>
              </tr>
            ) : filters.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                  لا توجد فلاتر مضافة بعد.
                </td>
              </tr>
            ) : (
              filters.map((f) => (
                <tr key={f.id} className="hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-bold text-white">
                    <div className="flex items-center gap-2">
                      <ShieldBan className="h-4 w-4 text-rose-400" />
                      <span>{f.pattern}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-300">{f.matchType}</td>
                  <td className="px-4 py-3 text-xs text-amber-300">
                    {ACTION_LABELS[f.action]}
                    {f.action === 'mute' && f.muteDurationMinutes
                      ? ` (${f.muteDurationMinutes} د)`
                      : ''}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span
                      className={`rounded px-2 py-0.5 ${
                        f.isActive
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {f.isActive ? 'مفعّل' : 'معطل'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggle(f)}
                        className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
                      >
                        {f.isActive ? (
                          <ToggleRight className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <ToggleLeft className="h-4 w-4 text-slate-500" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(f)}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
