'use client';

import { useCallback, useEffect, useState } from 'react';
import { Award, CheckSquare, Plus, Square, Trash2 } from 'lucide-react';
import type { PermissionKey } from '@/lib/permissions';
import { adminFetch } from '../api-client';
import { PERMISSION_META, type AdminRankItem } from '../types';

export function RanksPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [ranks, setRanks] = useState<AdminRankItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AdminRankItem | null>(null);

  const [keyName, setKeyName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [weight, setWeight] = useState(40);
  const [color, setColor] = useState('#38bdf8');
  const [badgeIcon, setBadgeIcon] = useState('award');
  const [selectedPerms, setSelectedPerms] = useState<Set<PermissionKey>>(new Set());
  const [saving, setSaving] = useState(false);

  const fetchRanks = useCallback(async () => {
    const res = await adminFetch<{ ranks: AdminRankItem[] }>(`/api/t/${slug}/admin/ranks`);
    return res.ranks;
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRanks(await fetchRanks());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل الرتب', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchRanks, onNotify]);

  useEffect(() => {
    let active = true;
    fetchRanks()
      .then((list) => {
        if (active) setRanks(list);
      })
      .catch((err) => {
        if (active) onNotify(err instanceof Error ? err.message : 'تعذر تحميل الرتب', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchRanks, onNotify]);

  const startNew = () => {
    setEditing(null);
    setKeyName('');
    setNameAr('');
    setWeight(40);
    setColor('#38bdf8');
    setBadgeIcon('award');
    setSelectedPerms(new Set());
  };

  const startEdit = (rank: AdminRankItem) => {
    setEditing(rank);
    setKeyName(rank.keyName);
    setNameAr(rank.nameAr);
    setWeight(rank.weight);
    setColor(rank.color);
    setBadgeIcon(rank.badgeIcon);
    setSelectedPerms(new Set(rank.permissionsJson));
  };

  const togglePerm = (key: PermissionKey) => {
    setSelectedPerms((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const permissions = Array.from(selectedPerms);
      if (editing) {
        await adminFetch(`/api/t/${slug}/admin/ranks/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            nameAr,
            weight: editing.keyName === 'owner' ? 100 : Number(weight),
            color,
            badgeIcon,
            permissions,
          }),
        });
        onNotify(`تم تحديث رتبة "${nameAr}"`, 'success');
      } else {
        await adminFetch(`/api/t/${slug}/admin/ranks`, {
          method: 'POST',
          body: JSON.stringify({
            keyName,
            nameAr,
            weight: Number(weight),
            color,
            badgeIcon,
            permissions,
          }),
        });
        onNotify(`تم إنشاء رتبة "${nameAr}" بنجاح`, 'success');
      }
      startNew();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ الرتبة', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rank: AdminRankItem) => {
    if (!window.confirm(`هل تريد حذف الرتبة "${rank.nameAr}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/ranks/${rank.id}`, { method: 'DELETE' });
      onNotify(`تم حذف الرتبة "${rank.nameAr}"`, 'success');
      if (editing?.id === rank.id) startNew();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف الرتبة', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">إدارة الدرجات والرتب (25 صلاحية)</h2>
          <p className="text-sm text-slate-400">
            إنشاء رتب مخصصة وتحديد أوزانها ومصفوفة الصلاحيات الكاملة (من 0 إلى 24 بت)
          </p>
        </div>
        <button
          type="button"
          onClick={startNew}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400"
        >
          <Plus className="h-4 w-4" />
          رتبة جديدة
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {loading ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center text-sm text-slate-400">
              جاري التحميل...
            </div>
          ) : (
            ranks.map((r) => (
              <div
                key={r.id}
                className={`rounded-2xl border p-4 transition ${
                  editing?.id === r.id
                    ? 'border-amber-500/70 bg-slate-900'
                    : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-xl border"
                      style={{
                        borderColor: `${r.color}55`,
                        backgroundColor: `${r.color}22`,
                        color: r.color,
                      }}
                    >
                      <Award className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="font-bold text-white">{r.nameAr}</div>
                      <div className="text-xs text-slate-400">
                        {r.keyName} • الوزن: {r.weight} • الصلاحيات: {r.permissionsJson.length}/25
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEdit(r)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      تعديل
                    </button>
                    {!r.isSystem && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(r)}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-bold text-white">
              {editing ? `تعديل رتبة: ${editing.nameAr}` : 'إنشاء رتبة مخصصة جديدة'}
            </h3>
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSelectedPerms(new Set(PERMISSION_META.map((p) => p.key)))}
                className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
              >
                تحديد الكل
              </button>
              <button
                type="button"
                onClick={() => setSelectedPerms(new Set())}
                className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
              >
                إلغاء الكل
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                المعرف الإنجليزي (keyName)
              </label>
              <input
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                disabled={Boolean(editing)}
                required
                pattern="^[a-z][a-z0-9_]{1,48}$"
                placeholder="مثال: senior_mod"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white disabled:opacity-50"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                الاسم العربي للرتبة
              </label>
              <input
                value={nameAr}
                onChange={(e) => setNameAr(e.target.value)}
                required
                placeholder="مثال: مراقب متقدم"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                وزن الرتبة (0 إلى 99)
              </label>
              <input
                type="number"
                min={0}
                max={editing?.keyName === 'owner' ? 100 : 99}
                disabled={editing?.keyName === 'owner'}
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white disabled:opacity-50"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                لون الشارة (Hex)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded-lg border border-slate-700 bg-slate-950"
                />
                <input
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                />
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-amber-300">
              مصفوفة الصلاحيات ({selectedPerms.size} / 25 محددة)
            </div>
            <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-2">
              {PERMISSION_META.map((perm) => {
                const checked = selectedPerms.has(perm.key);
                return (
                  <button
                    key={perm.key}
                    type="button"
                    onClick={() => togglePerm(perm.key)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-start text-xs transition ${
                      checked
                        ? 'border-amber-500/50 bg-amber-500/10 text-white'
                        : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div>
                      <div className="font-semibold">{perm.labelAr}</div>
                      <div className="text-[10px] text-slate-500">
                        {perm.categoryAr} • Bit {perm.bit}
                      </div>
                    </div>
                    {checked ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-slate-600" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            {editing && (
              <button
                type="button"
                onClick={startNew}
                className="rounded-xl border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
              >
                إلغاء التعديل
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-amber-500 px-6 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {saving ? 'جاري الحفظ...' : editing ? 'تحديث الرتبة' : 'إنشاء الرتبة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
