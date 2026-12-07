'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, ImagePlus, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { getAvatarInitial } from '@/lib/avatar-initial';
import { buildMotivationalUnlockMessage } from '@/lib/unlock-guidance';
import { buildTenantFetchHeaders } from './fingerprint';
import { uploadTenantMediaClient } from './media-client';
import type { SerializableViewer, StoryDTO } from './types';

interface StoriesBarProps {
  slug: string;
  viewer: SerializableViewer;
  isClassic?: boolean;
}

const STORY_GRADIENTS = [
  { id: 'from-amber-600 to-rose-700', label: 'ذهبي ملكي' },
  { id: 'from-indigo-600 to-purple-800', label: 'بنفسجي ليلي' },
  { id: 'from-emerald-600 to-teal-800', label: 'زمردي' },
  { id: 'from-pink-600 to-fuchsia-800', label: 'وردي' },
  { id: 'from-sky-600 to-blue-900', label: 'أزرق سماوي' },
  { id: 'from-slate-800 to-zinc-950', label: 'أسود فاخر' },
] as const;

export function StoriesBar({ slug, viewer, isClassic = false }: StoriesBarProps) {
  const [stories, setStories] = useState<StoryDTO[]>([]);
  const [viewing, setViewing] = useState<StoryDTO | null>(null);
  const [creating, setCreating] = useState(false);
  const [caption, setCaption] = useState('');
  const [bgGradient, setBgGradient] = useState<string>(STORY_GRADIENTS[0].id);
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const canPostStory = hasPermission(
    {
      memberId: viewer.memberId,
      rankWeight: viewer.rankWeight,
      permissionsMask: viewer.permissionsMask,
      platformRole: viewer.platformRole,
    },
    'POST_STORY'
  );

  const viewerMemberId = viewer.memberId;

  const loadStoriesList = useCallback(async (): Promise<StoryDTO[] | null> => {
    if (!viewerMemberId) return null;
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/stories`, {
        headers: buildTenantFetchHeaders(),
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { stories?: StoryDTO[] };
      return data.stories ?? [];
    } catch {
      return null;
    }
  }, [slug, viewerMemberId]);

  const fetchStories = useCallback(async () => {
    const list = await loadStoriesList();
    if (list) setStories(list);
  }, [loadStoriesList]);

  useEffect(() => {
    let active = true;
    void loadStoriesList().then((list) => {
      if (active && list) setStories(list);
    });
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void loadStoriesList().then((list) => {
          if (active && list) setStories(list);
        });
      }
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [loadStoriesList]);

  async function openStory(story: StoryDTO) {
    setViewing(story);
    if (!story.viewedByMe) {
      void fetch(`/api/t/${encodeURIComponent(slug)}/stories`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ storyId: story.id }),
      })
        .then(() => fetchStories())
        .catch(() => {});
    }
  }

  async function handleUploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const up = await uploadTenantMediaClient(slug, 'wall', file);
      setMediaId(up.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل رفع الصورة');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateStory(e: React.FormEvent) {
    e.preventDefault();
    if (!caption.trim() && !mediaId) {
      setErrorMsg('اكتب نصاً أو أرفق صورة للقصة');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/stories`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          caption: caption.trim(),
          mediaId,
          bgGradient,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر نشر القصة');
        return;
      }
      setCaption('');
      setMediaId(null);
      setCreating(false);
      await fetchStories();
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteStory(storyId: number) {
    const res = await fetch(
      `/api/t/${encodeURIComponent(slug)}/stories?id=${storyId}`,
      {
        method: 'DELETE',
        headers: buildTenantFetchHeaders(),
      }
    );
    if (res.ok) {
      setViewing(null);
      await fetchStories();
    }
  }

  const [storyHint, setStoryHint] = useState<string | null>(null);

  return (
    <>
      <div
        data-testid="stories-bar"
        className={`shrink-0 flex items-center gap-2 overflow-x-auto no-scrollbar border-b px-2.5 py-1.5 ${
          isClassic
            ? 'border-slate-200 bg-slate-50 text-slate-900'
            : 'border-white/10 bg-slate-900 text-white'
        }`}
      >
        <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-500">
          <Sparkles className="h-3 w-3" />
          قصص 24س
        </span>

        <button
          type="button"
          data-testid="add-story-btn"
          onClick={() => {
            if (canPostStory) {
              setStoryHint(null);
              setCreating(true);
            } else {
              setStoryHint(
                buildMotivationalUnlockMessage({
                  feature: 'moments',
                  isGuest: viewer.isGuest,
                  currentLikes: viewer.likesCount,
                  missingPermission: true,
                })
              );
              window.setTimeout(() => setStoryHint(null), 5000);
            }
          }}
          className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border border-dashed px-2.5 py-1 text-[11px] font-bold transition ${
            isClassic
              ? 'border-amber-500 bg-amber-50 text-amber-900 hover:bg-amber-100'
              : 'border-amber-400/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>أضف قصتك</span>
        </button>

        {stories.length === 0 && (
          <span className="shrink-0 text-[10px] text-slate-400">
            كن أول من يشارك قصة يومية تختفي بعد 24 ساعة ✨
          </span>
        )}

        {stories.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => openStory(st)}
            className="shrink-0 flex items-center gap-1.5 rounded-full border p-0.5 pl-2.5 transition hover:scale-[1.02]"
            style={{
              borderColor: st.viewedByMe ? '#64748b55' : '#f59e0b',
              backgroundColor: isClassic ? '#ffffff' : 'rgba(15,23,42,0.8)',
            }}
          >
            {st.memberAvatarMediaId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/t/${slug}/media/${st.memberAvatarMediaId}`}
                alt={st.memberNick}
                className={`h-6 w-6 rounded-full object-cover ring-2 ${
                  st.viewedByMe ? 'ring-slate-500' : 'ring-amber-400'
                }`}
              />
            ) : (
              <div
                className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-extrabold text-white ring-2 ${
                  st.viewedByMe ? 'ring-slate-500' : 'ring-amber-400'
                }`}
                style={{ backgroundColor: st.memberRankColor }}
              >
                {getAvatarInitial(st.memberNick)}
              </div>
            )}
            <span className="max-w-[90px] truncate text-[11px] font-bold">
              {st.memberNick}
            </span>
          </button>
        ))}
      </div>

      {storyHint && (
        <div
          data-testid="story-unlock-hint"
          className="shrink-0 flex items-center justify-between gap-2 border-b border-amber-400/35 bg-amber-950/90 px-3 py-1.5 text-[11px] font-bold text-amber-100"
        >
          <span>{storyHint}</span>
          <button
            type="button"
            aria-label="إغلاق الرسالة"
            onClick={() => setStoryHint(null)}
            className="text-amber-300 hover:text-white shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Story Viewer Modal */}
      {viewing && (
        <div
          onClick={() => setViewing(null)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`relative flex w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-white/20 bg-gradient-to-br ${viewing.bgGradient} text-white shadow-2xl`}
          >
            <div className="flex items-center justify-between gap-2 bg-black/35 px-4 py-3 backdrop-blur">
              <div className="flex items-center gap-2 min-w-0">
                {viewing.memberAvatarMediaId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/t/${slug}/media/${viewing.memberAvatarMediaId}`}
                    alt={viewing.memberNick}
                    className="h-9 w-9 rounded-full object-cover border border-white/30"
                  />
                ) : (
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-sm font-extrabold">
                    {getAvatarInitial(viewing.memberNick)}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-extrabold">{viewing.memberNick}</p>
                  <p className="text-[10px] text-white/75">{viewing.memberRankNameAr}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {viewing.canDelete && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteStory(viewing.id)}
                    className="rounded-lg bg-rose-600/80 p-1.5 text-white hover:bg-rose-500"
                    title="حذف القصة"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewing(null)}
                  className="rounded-lg bg-white/15 p-1.5 text-white hover:bg-white/25"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex min-h-[280px] flex-col items-center justify-center gap-4 p-5 text-center">
              {viewing.mediaId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/t/${slug}/media/${viewing.mediaId}`}
                  alt="صورة القصة"
                  className="max-h-72 w-full rounded-2xl object-contain bg-black/25"
                />
              )}
              {viewing.caption && (
                <p className="whitespace-pre-wrap break-words text-base font-extrabold leading-relaxed drop-shadow">
                  {viewing.caption}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between bg-black/35 px-4 py-2 text-[11px] text-white/80">
              <span className="inline-flex items-center gap-1">
                <Eye className="h-3.5 w-3.5" />
                {viewing.viewsCount} مشاهدة
              </span>
              <span>تنتهي خلال 24 ساعة</span>
            </div>
          </div>
        </div>
      )}

      {/* Create Story Modal */}
      {creating && (
        <div
          onClick={() => setCreating(false)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateStory}
            className="w-full max-w-md rounded-3xl border border-white/15 bg-slate-900 p-5 text-white shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-amber-300">
                ✨ نشر ستوري / قصة جديدة (24 ساعة)
              </h3>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            <div
              className={`flex min-h-[140px] flex-col items-center justify-center rounded-2xl bg-gradient-to-br ${bgGradient} p-4 text-center`}
            >
              {mediaId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/t/${slug}/media/${mediaId}`}
                  alt="معاينة القصة"
                  className="mb-2 max-h-36 rounded-xl object-contain"
                />
              )}
              <textarea
                rows={3}
                maxLength={280}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="اكتب قصتك هنا..."
                className="w-full resize-none bg-transparent text-center text-sm font-bold text-white placeholder:text-white/60 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {STORY_GRADIENTS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setBgGradient(g.id)}
                  className={`rounded-lg bg-gradient-to-r ${g.id} px-2.5 py-1 text-[10px] font-bold text-white border ${
                    bgGradient === g.id ? 'border-white ring-2 ring-amber-400' : 'border-white/20'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
              >
                <ImagePlus className="h-4 w-4 text-amber-400" />
                <span>{uploading ? 'جاري الرفع...' : mediaId ? 'تغيير الصورة' : 'إرفاق صورة'}</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleUploadImage}
                className="hidden"
              />
              <button
                type="submit"
                disabled={saving || uploading}
                className="rounded-xl bg-amber-500 px-5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {saving ? 'جاري النشر...' : 'نشر الستوري'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
