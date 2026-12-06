'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Heart,
  Image as ImageIcon,
  MessageSquare,
  Pin,
  PinOff,
  PlayCircle,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { WallSettingsConfig } from '@/lib/wall-settings';
import { DEFAULT_WALL_SETTINGS } from '@/lib/wall-settings';
import { adminFetch } from '../api-client';

interface AdminWallPostItem {
  id: number;
  authorMemberId: number;
  authorNick: string;
  authorAvatarMediaId: string | null;
  authorIsGuest: boolean;
  content: string;
  mediaId: string | null;
  youtubeUrl: string | null;
  likesCount: number;
  commentsCount: number;
  isPinned: boolean;
  createdAt: string;
}

interface AdminArchivedWallPostItem {
  id: number;
  originalPostId: number;
  authorMemberId: number;
  authorNick: string;
  content: string;
  mediaId: string | null;
  youtubeUrl: string | null;
  likesCount: number;
  commentsCount: number;
  originalCreatedAt: string;
  archivedAt: string;
  expiresAt: string;
}

interface WallAdminResponse {
  wallSettings: WallSettingsConfig;
  activePosts: AdminWallPostItem[];
  archivedPosts: AdminArchivedWallPostItem[];
}

export function WallManagerPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [subTab, setSubTab] = useState<'settings' | 'active' | 'archive'>('settings');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [settings, setSettings] = useState<WallSettingsConfig>(DEFAULT_WALL_SETTINGS);
  const [activePosts, setActivePosts] = useState<AdminWallPostItem[]>([]);
  const [archivedPosts, setArchivedPosts] = useState<AdminArchivedWallPostItem[]>([]);

  const fetchAll = useCallback(async () => {
    return adminFetch<WallAdminResponse>(`/api/t/${slug}/admin/wall`);
  }, [slug]);

  const reload = useCallback(async () => {
    try {
      const data = await fetchAll();
      setSettings(data.wallSettings);
      setActivePosts(data.activePosts);
      setArchivedPosts(data.archivedPosts);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل بيانات مدير الجدار', 'error');
    }
  }, [fetchAll, onNotify]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        setSettings(data.wallSettings);
        setActivePosts(data.activePosts);
        setArchivedPosts(data.archivedPosts);
      })
      .catch((err) => {
        if (active) {
          onNotify(
            err instanceof Error ? err.message : 'تعذر تحميل بيانات مدير الجدار',
            'error'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAll, onNotify]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await adminFetch<{ ok: boolean; wallSettings: WallSettingsConfig }>(
        `/api/t/${slug}/admin/wall`,
        {
          method: 'PATCH',
          body: JSON.stringify(settings),
        }
      );
      setSettings(res.wallSettings);
      onNotify('تم حفظ إعدادات الجدار بنجاح ✅', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function runAction(
    actionKey: string,
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    setBusyAction(actionKey);
    try {
      await adminFetch(`/api/t/${slug}/admin/wall`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onNotify(successMsg, 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تنفيذ العملية', 'error');
    } finally {
      setBusyAction(null);
    }
  }

  const normalizedQuery = search.trim().toLowerCase();
  const filteredActive = activePosts.filter((p) => {
    if (!normalizedQuery) return true;
    return (
      p.authorNick.toLowerCase().includes(normalizedQuery) ||
      p.content.toLowerCase().includes(normalizedQuery)
    );
  });

  if (loading) {
    return (
      <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-8 text-center text-sm text-slate-400">
        جاري تحميل مدير الجدار...
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="admin-wall-manager-panel">
      {/* Header & Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/80 p-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
            <Sparkles className="h-5 w-5 text-amber-400" />
            <span>مدير الجدار (الحائط)</span>
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            تحكم كامل في السعة النشطة للجدار (حتى 500 منشور بدون إظهار عداد للزوار)، التثبيت، الحذف، والملفات المؤقتة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('settings')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === 'settings'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>الإعدادات والضبط</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('active')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === 'active'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>المنشورات النشطة ({activePosts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('archive')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === 'archive'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Archive className="h-3.5 w-3.5" />
            <span>الملفات المؤقتة ({archivedPosts.length})</span>
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Settings */}
      {subTab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/75 p-5"
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3.5">
              <span className="text-xs font-bold text-amber-300">
                الحد الأقصى للمنشورات النشطة (20 - 500)
              </span>
              <input
                type="number"
                min={20}
                max={500}
                value={settings.maxActivePosts}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    maxActivePosts: Math.max(20, Math.min(500, Number(e.target.value) || 100)),
                  }))
                }
                className="mt-2 w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-400"
              />
              <span className="mt-1.5 block text-[11px] text-slate-400">
                ما يزيد عن هذا العدد ينتقل تلقائياً إلى الملفات المؤقتة دون إظهار أي عداد للزوار.
              </span>
            </label>

            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3.5">
              <span className="text-xs font-bold text-slate-200">
                الحد الأدنى للايكات للنشر على الجدار
              </span>
              <input
                type="number"
                min={0}
                max={100000}
                value={settings.minLikesToPost}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    minLikesToPost: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="mt-2 w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-400"
              />
              <span className="mt-1.5 block text-[11px] text-slate-400">
                ضع 0 للسماح للجميع، أو رقماً محدداً (المشرفون مستثنون).
              </span>
            </label>

            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3.5">
              <span className="text-xs font-bold text-slate-200">
                فاصل الانتظار بين المنشورات (بالثواني)
              </span>
              <input
                type="number"
                min={0}
                max={3600}
                value={settings.cooldownSeconds}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    cooldownSeconds: Math.max(0, Math.min(3600, Number(e.target.value) || 0)),
                  }))
                }
                className="mt-2 w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm font-bold text-white outline-none focus:border-amber-400"
              />
              <span className="mt-1.5 block text-[11px] text-slate-400">
                وضع التهدئة (Slow Mode) لمنع إغراق الجدار؛ 0 يعني بدون انتظار.
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-3">
              <div>
                <div className="text-xs font-bold text-white">تفعيل النشر في الجدار</div>
                <div className="text-[11px] text-slate-400">إيقاف مؤقت للمنشورات الجديدة</div>
              </div>
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(e) =>
                  setSettings((prev) => ({ ...prev, enabled: e.target.checked }))
                }
                className="h-4 w-4 accent-amber-500"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-3">
              <div>
                <div className="text-xs font-bold text-white">السماح للزوار بالنشر</div>
                <div className="text-[11px] text-slate-400">أو حصر النشر على المسجلين</div>
              </div>
              <input
                type="checkbox"
                checked={settings.allowGuests}
                onChange={(e) =>
                  setSettings((prev) => ({ ...prev, allowGuests: e.target.checked }))
                }
                className="h-4 w-4 accent-amber-500"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-3">
              <div>
                <div className="text-xs font-bold text-white">السماح برفع الصور</div>
                <div className="text-[11px] text-slate-400">إرفاق صور في منشورات الجدار</div>
              </div>
              <input
                type="checkbox"
                checked={settings.allowImages}
                onChange={(e) =>
                  setSettings((prev) => ({ ...prev, allowImages: e.target.checked }))
                }
                className="h-4 w-4 accent-amber-500"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-3">
              <div>
                <div className="text-xs font-bold text-white">السماح بروابط يوتيوب</div>
                <div className="text-[11px] text-slate-400">تضمين مقاطع الفيديو في الجدار</div>
              </div>
              <input
                type="checkbox"
                checked={settings.allowYoutube}
                onChange={(e) =>
                  setSettings((prev) => ({ ...prev, allowYoutube: e.target.checked }))
                }
                className="h-4 w-4 accent-amber-500"
              />
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ إعدادات الجدار'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Sub-tab 2: Active Posts */}
      {subTab === 'active' && (
        <div className="space-y-3 rounded-2xl border border-white/10 bg-slate-900/75 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث باسم الكاتب أو نص المنشور..."
                className="w-full rounded-xl border border-white/10 bg-slate-950/80 py-2 pr-9 pl-3 text-xs text-white outline-none focus:border-amber-400"
              />
            </div>

            {activePosts.length > 0 && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  if (
                    window.confirm(
                      `هل أنت متأكد من مسح جميع منشورات الجدار النشطة (${activePosts.length} منشور)؟`
                    )
                  ) {
                    void runAction(
                      'clear_wall',
                      { action: 'clear_wall' },
                      'تم مسح جميع منشورات الجدار النشطة'
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>تنظيف الجدار بالكامل</span>
              </button>
            )}
          </div>

          {filteredActive.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
              لا توجد منشورات نشطة مطابقة حالياً.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
              {filteredActive.map((p) => (
                <div
                  key={p.id}
                  className={`flex flex-col gap-2 rounded-xl border p-3.5 sm:flex-row sm:items-start sm:justify-between ${
                    p.isPinned
                      ? 'border-amber-400/50 bg-amber-500/10'
                      : 'border-white/10 bg-slate-950/60'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-extrabold text-white">{p.authorNick}</span>
                      {p.isPinned && (
                        <span className="rounded-md bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          مثبّت
                        </span>
                      )}
                      {p.mediaId && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                          <ImageIcon className="h-3 w-3" /> صورة
                        </span>
                      )}
                      {p.youtubeUrl && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">
                          <PlayCircle className="h-3 w-3" /> يوتيوب
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                        <Heart className="h-3 w-3 text-rose-400" /> {p.likesCount}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {new Date(p.createdAt).toLocaleString('ar-SA')}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap break-words">
                      {p.content || '(منشور وسائط بدون نص)'}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(
                          `pin-${p.id}`,
                          { action: p.isPinned ? 'unpin' : 'pin', postId: p.id },
                          p.isPinned ? 'تم إلغاء تثبيت المنشور' : 'تم تثبيت المنشور أعلى الجدار'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {p.isPinned ? (
                        <>
                          <PinOff className="h-3.5 w-3.5" />
                          <span>إلغاء التثبيت</span>
                        </>
                      ) : (
                        <>
                          <Pin className="h-3.5 w-3.5" />
                          <span>تثبيت</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(
                          `del-${p.id}`,
                          { action: 'delete_post', postId: p.id },
                          'تم حذف المنشور بنجاح'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-bold text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>حذف</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 3: Temporary Archive */}
      {subTab === 'archive' && (
        <div className="space-y-3 rounded-2xl border border-white/10 bg-slate-900/75 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-300">
              المنشورات الفائضة التي تجاوزت الحد النشط تُحفظ هنا مؤقتاً (لمدة 7 أيام) ويمكنك استعادتها للجدار أو تفريغها.
            </p>
            {archivedPosts.length > 0 && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  if (window.confirm('هل تريد تفريغ جميع الملفات المؤقتة للجدار نهائياً؟')) {
                    void runAction(
                      'purge_archive',
                      { action: 'purge_archive' },
                      'تم تفريغ الملفات المؤقتة للجدار'
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>تفريغ الملفات المؤقتة</span>
              </button>
            )}
          </div>

          {archivedPosts.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
              لا توجد منشورات مؤرشفة في الملفات المؤقتة حالياً.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
              {archivedPosts.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-col gap-2 rounded-xl border border-white/10 bg-slate-950/60 p-3.5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-extrabold text-white">{a.authorNick}</span>
                      <span className="text-[11px] text-slate-400">
                        أُرشف: {new Date(a.archivedAt).toLocaleString('ar-SA')}
                      </span>
                      <span className="text-[11px] text-amber-300">
                        ينتهي: {new Date(a.expiresAt).toLocaleDateString('ar-SA')}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-300 whitespace-pre-wrap break-words">
                      {a.content || '(منشور وسائط بدون نص)'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        `restore-${a.id}`,
                        { action: 'restore_archive', archiveId: a.id },
                        'تمت استعادة المنشور إلى الجدار النشط ✅'
                      )
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>استعادة للجدار</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
