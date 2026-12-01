'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Lock, Search } from 'lucide-react';
import { adminFetch, formatDateAr } from '../api-client';
import type { AdminAuditLogItem } from '../types';

export function AuditLogPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [logs, setLogs] = useState<AdminAuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const fetchLogs = useCallback(async () => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    if (actionFilter.trim()) qs.set('action', actionFilter.trim());
    qs.set('limit', '100');
    return adminFetch<{ logs: AdminAuditLogItem[]; total: number }>(
      `/api/t/${slug}/admin/audit-logs?${qs.toString()}`
    );
  }, [slug, q, actionFilter]);

  useEffect(() => {
    let active = true;
    fetchLogs()
      .then((res) => {
        if (active) {
          setLogs(res.logs);
          setTotal(res.total);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل سجل التدقيق', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchLogs, onNotify]);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-${slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-white">
            <Lock className="h-5 w-5 text-emerald-400" />
            سجل التدقيق غير القابل للتعديل ({total})
          </h2>
          <p className="text-sm text-slate-400">
            توثيق زمني كامل ومحصّن ضد الحذف أو التعديل لجميع الإجراءات الإدارية والرقابية
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/api/t/${slug}/admin/audit-logs?format=csv`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
            تصدير CSV
          </a>
          <button
            type="button"
            onClick={exportJson}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Download className="h-4 w-4 text-amber-400" />
            تصدير JSON
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 md:grid-cols-2">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="بحث بالمنفذ، الهدف، أو السبب..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 ps-10 pe-3 text-sm text-white"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
        >
          <option value="">جميع العمليات</option>
          <option value="admin.member">إدارة الأعضاء</option>
          <option value="admin.moderator">إدارة المراقبين</option>
          <option value="admin.rank">الرتب والصلاحيات</option>
          <option value="admin.banner">البنرات</option>
          <option value="admin.word_filter">فلاتر الكلمات</option>
          <option value="admin.ban">الحظر وفك الحظر</option>
          <option value="admin.room">إدارة الغرف</option>
          <option value="admin.theme">المظهر والهوية</option>
          <option value="admin.rules">صفحة القوانين</option>
          <option value="admin.staff_login">دخول الإدارة</option>
          <option value="admin.gift">الهدايا</option>
          <option value="admin.event">الفعاليات</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-start text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/70 text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3">الوقت</th>
              <th className="px-4 py-3">المنفذ</th>
              <th className="px-4 py-3">الإجراء</th>
              <th className="px-4 py-3">الهدف</th>
              <th className="px-4 py-3">السبب / التفاصيل</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 text-xs">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                  جاري تحميل سجل التدقيق...
                </td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                  لا توجد سجلات مطابقة.
                </td>
              </tr>
            ) : (
              logs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-800/40">
                  <td className="whitespace-nowrap px-4 py-3 text-slate-400">
                    {formatDateAr(log.createdAt)}
                  </td>
                  <td className="px-4 py-3 font-semibold text-amber-300">{log.actorLabel}</td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-slate-200">
                      {log.action}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-200">
                    {log.targetLabel || log.targetId || '—'}
                  </td>
                  <td className="max-w-xs truncate px-4 py-3 text-slate-400">
                    {log.reason || (log.metadataJson ? JSON.stringify(log.metadataJson) : '—')}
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
