'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crown,
  Heart,
  ImagePlus,
  Loader2,
  MessageSquare,
  Pin,
  Send,
  Sparkles,
  Trash2,
  Trophy,
  Video,
  X,
} from 'lucide-react';
import { buildTenantFetchHeaders } from '@/components/chat/fingerprint';
import { uploadTenantMediaClient } from '@/components/chat/media-client';
import type { SerializableViewer } from '@/components/chat/types';
import type { PodiumPeriod, WallPodiumLeaderDTO, WallPostDTO } from './types';

interface WallPanelProps {
  slug: string;
  viewer: SerializableViewer;
  primaryColor: string;
  onRefreshSync?: () => Promise<void> | void;
}

export function WallPanel({
  slug,
  viewer,
  primaryColor,
  onRefreshSync,
}: WallPanelProps) {
  const [posts, setPosts] = useState<WallPostDTO[]>([]);
  const [leaders, setLeaders] = useState<WallPodiumLeaderDTO[]>([]);
  const [period, setPeriod] = useState<PodiumPeriod>('week');
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // Composer state
  const [content, setContent] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [showYoutubeInput, setShowYoutubeInput] = useState(false);
  const [uploadedMedia, setUploadedMedia] = useState<{
    id: string;
    url: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'error' | 'warn'; text: string } | null>(
    null
  );

  // Comment drafts per post
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>({});
  const [commentBusyId, setCommentBusyId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFeedAndPodium = useCallback(
    async (selectedPeriod: PodiumPeriod) => {
      try {
        const [postsRes, podiumRes] = await Promise.all([
          fetch(`/api/t/${encodeURIComponent(slug)}/wall/posts?limit=20`, {
            headers: buildTenantFetchHeaders(),
            cache: 'no-store',
          }),
          fetch(
            `/api/t/${encodeURIComponent(slug)}/wall/podium?period=${selectedPeriod}`,
            {
              headers: buildTenantFetchHeaders(),
              cache: 'no-store',
            }
          ),
        ]);

        if (postsRes.ok) {
          const pData = (await postsRes.json()) as {
            posts: WallPostDTO[];
            nextCursor: number | null;
          };
          setPosts(pData.posts ?? []);
          setNextCursor(pData.nextCursor ?? null);
        }

        if (podiumRes.ok) {
          const podData = (await podiumRes.json()) as {
            leaders: WallPodiumLeaderDTO[];
          };
          setLeaders(podData.leaders ?? []);
        }
      } finally {
        setLoading(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    void loadFeedAndPodium(period);
  }, [loadFeedAndPodium, period]);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    setUploading(true);
    try {
      const uploaded = await uploadTenantMediaClient(slug, 'wall', file);
      setUploadedMedia({ id: uploaded.id, url: uploaded.url });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر رفع الصورة',
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleCreatePost(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || uploading) return;
    setNotice(null);

    const trimmed = content.trim();
    const ytTrimmed = youtubeUrl.trim();
    if (!trimmed && !uploadedMedia && !ytTrimmed) {
      setNotice({
        type: 'error',
        text: 'اكتب نصاً أو أرفق صورة أو رابط يوتيوب قبل النشر',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/wall/posts`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          content: trimmed,
          mediaId: uploadedMedia?.id ?? null,
          youtubeUrl: ytTrimmed || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        post?: WallPostDTO;
        warning?: string | null;
      };
      if (!res.ok || !data.post) {
        setNotice({
          type: 'error',
          text: data.error || 'تعذر نشر المشاركة على الحائط',
        });
        return;
      }

      setContent('');
      setYoutubeUrl('');
      setShowYoutubeInput(false);
      setUploadedMedia(null);
      if (data.warning) {
        setNotice({ type: 'warn', text: data.warning });
      }
      await loadFeedAndPodium(period);
      if (onRefreshSync) void onRefreshSync();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/wall/posts?limit=20&beforeId=${nextCursor}`,
        { headers: buildTenantFetchHeaders(), cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          posts: WallPostDTO[];
          nextCursor: number | null;
        };
        setPosts((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...(data.posts ?? []).filter((p) => !seen.has(p.id))];
        });
        setNextCursor(data.nextCursor ?? null);
      }
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleToggleLike(postId: number) {
    const res = await fetch(
      `/api/t/${encodeURIComponent(slug)}/wall/posts/${postId}/like`,
      {
        method: 'POST',
        headers: buildTenantFetchHeaders(),
      }
    );
    if (!res.ok) return;
    const data = (await res.json()) as { liked: boolean; likesCount: number };
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? { ...p, likedByMe: data.liked, likesCount: data.likesCount }
          : p
      )
    );
    void loadFeedAndPodium(period);
  }

  async function handleDeletePost(postId: number) {
    const res = await fetch(
      `/api/t/${encodeURIComponent(slug)}/wall/posts/${postId}`,
      {
        method: 'DELETE',
        headers: buildTenantFetchHeaders(),
      }
    );
    if (res.ok) {
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      void loadFeedAndPodium(period);
    }
  }

  async function handleTogglePin(post: WallPostDTO) {
    const res = await fetch(
      `/api/t/${encodeURIComponent(slug)}/wall/posts/${post.id}`,
      {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ isPinned: !post.isPinned }),
      }
    );
    if (res.ok) {
      await loadFeedAndPodium(period);
    }
  }

  async function handleAddComment(e: React.FormEvent, postId: number) {
    e.preventDefault();
    const draft = (commentDrafts[postId] ?? '').trim();
    if (!draft || commentBusyId === postId) return;

    setNotice(null);
    setCommentBusyId(postId);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/wall/posts/${postId}/comments`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ content: draft }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        comment?: WallPostDTO['comments'][number];
        commentsCount?: number;
        warning?: string | null;
      };
      if (!res.ok || !data.comment) {
        setNotice({
          type: 'error',
          text: data.error || 'تعذر إضافة التعليق',
        });
        return;
      }

      setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                commentsCount: data.commentsCount ?? p.commentsCount + 1,
                comments: [...p.comments, data.comment!],
              }
            : p
        )
      );
      if (data.warning) {
        setNotice({ type: 'warn', text: data.warning });
      }
    } finally {
      setCommentBusyId(null);
    }
  }

  async function handleDeleteComment(postId: number, commentId: number) {
    const res = await fetch(
      `/api/t/${encodeURIComponent(slug)}/wall/posts/${postId}/comments/${commentId}`,
      {
        method: 'DELETE',
        headers: buildTenantFetchHeaders(),
      }
    );
    if (res.ok) {
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                commentsCount: Math.max(0, p.commentsCount - 1),
                comments: p.comments.filter((c) => c.id !== commentId),
              }
            : p
        )
      );
    }
  }

  const topThree = leaders.slice(0, 3);

  return (
    <div
      data-testid="social-wall-panel"
      className="mx-auto w-full max-w-3xl space-y-5 text-slate-100 overflow-x-hidden"
    >
      {/* مبدع الحائط Podium */}
      <section className="rounded-2xl border border-amber-500/25 bg-slate-900/85 p-4 shadow-lg">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              <Trophy className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold text-amber-300 truncate">
                منصة مبدع الحائط
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                الأكثر تفاعلاً ونشراً في حائط الشات
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-slate-950/80 p-1 text-[11px]">
            <button
              type="button"
              onClick={() => setPeriod('week')}
              className={`rounded-lg px-2.5 py-1 font-bold transition ${
                period === 'week'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              أسبوعي
            </button>
            <button
              type="button"
              onClick={() => setPeriod('month')}
              className={`rounded-lg px-2.5 py-1 font-bold transition ${
                period === 'month'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              شهري
            </button>
          </div>
        </div>

        {topThree.length === 0 ? (
          <p className="rounded-xl border border-white/5 bg-slate-950/60 px-3 py-3 text-center text-xs text-slate-400">
            لا توجد مشاركات في هذه الفترة بعد — كن أول مبدع على الحائط!
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {topThree.map((leader) => {
              const tierStyle =
                leader.tier === 'gold'
                  ? 'border-amber-400/60 bg-gradient-to-br from-amber-500/20 to-slate-950 text-amber-200'
                  : leader.tier === 'silver'
                    ? 'border-slate-300/40 bg-gradient-to-br from-slate-400/15 to-slate-950 text-slate-200'
                    : 'border-orange-400/40 bg-gradient-to-br from-orange-500/15 to-slate-950 text-orange-200';
              const medal =
                leader.rank === 1 ? '🥇' : leader.rank === 2 ? '🥈' : '🥉';

              return (
                <div
                  key={leader.memberId}
                  className={`flex items-center gap-2.5 rounded-xl border p-2.5 min-w-0 ${tierStyle}`}
                >
                  <div className="relative shrink-0">
                    {leader.avatarMediaId ? (
                      <img
                        src={`/api/t/${slug}/media/${leader.avatarMediaId}`}
                        alt={leader.nickname}
                        className="h-10 w-10 rounded-xl object-cover border border-white/15"
                      />
                    ) : (
                      <div
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-sm font-extrabold text-white"
                        style={{ backgroundColor: leader.nickColor }}
                      >
                        {leader.nickname.slice(0, 1)}
                      </div>
                    )}
                    <span className="absolute -top-1.5 -right-1.5 text-sm">
                      {medal}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="truncate text-xs font-extrabold"
                      style={{ color: leader.nickColor }}
                    >
                      {leader.decoratedNick}
                    </p>
                    <p className="text-[10px] text-slate-300 truncate">
                      {leader.score} نقطة • ❤️ {leader.totalLikes} • 📝{' '}
                      {leader.postsCount}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Post Composer */}
      <section className="rounded-2xl border border-white/10 bg-slate-900/85 p-4 shadow-lg">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-400 shrink-0" />
          <h3 className="text-sm font-bold text-white">الحائط الاجتماعي</h3>
          <span className="text-[11px] text-slate-400">
            شارك لحظاتك وصورك مع أعضاء الشات
          </span>
        </div>

        <form onSubmit={handleCreatePost} className="space-y-3">
          <textarea
            rows={3}
            maxLength={2000}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={`بم تفكر اليوم يا ${viewer.nickname}؟`}
            className="w-full rounded-xl border border-white/10 bg-slate-950/90 px-3 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400/60 focus:outline-none"
          />

          {showYoutubeInput && (
            <div className="flex items-center gap-2">
              <Video className="h-4 w-4 shrink-0 text-rose-400" />
              <input
                type="url"
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none"
              />
            </div>
          )}

          {uploadedMedia && (
            <div className="relative inline-block">
              <img
                src={uploadedMedia.url}
                alt="معاينة الصورة المرفقة"
                className="max-h-40 rounded-xl border border-white/15 object-cover"
              />
              <button
                type="button"
                onClick={() => setUploadedMedia(null)}
                className="absolute top-1.5 left-1.5 rounded-full bg-slate-950/85 p-1 text-rose-300 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {notice && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs ${
                notice.type === 'error'
                  ? 'border-rose-500/40 bg-rose-950/60 text-rose-200'
                  : 'border-amber-500/40 bg-amber-950/60 text-amber-200'
              }`}
            >
              {notice.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleFileSelect}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-amber-400/50 disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span>{uploading ? 'جاري الرفع...' : 'إرفاق صورة'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowYoutubeInput((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-rose-400/50"
              >
                <Video className="h-3.5 w-3.5 text-rose-400" />
                <span>رابط يوتيوب</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting || uploading}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold text-white shadow transition hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: primaryColor || '#d97706' }}
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>نشر على الحائط</span>
            </button>
          </div>
        </form>
      </section>

      {/* Feed */}
      {loading ? (
        <div className="flex items-center justify-center py-10 text-xs text-slate-400 gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>جاري تحميل منشورات الحائط...</span>
        </div>
      ) : posts.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-8 text-center text-xs text-slate-400">
          لا توجد منشورات بعد. اكتب أول منشور على الحائط!
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map((post) => (
            <article
              key={post.id}
              data-testid={`wall-post-${post.id}`}
              className={`rounded-2xl border bg-slate-900/85 p-4 space-y-3 shadow ${
                post.isPinned ? 'border-amber-400/50' : 'border-white/10'
              }`}
            >
              {/* Post Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {post.author.avatarMediaId ? (
                    <img
                      src={`/api/t/${slug}/media/${post.author.avatarMediaId}`}
                      alt={post.author.nickname}
                      className="h-10 w-10 shrink-0 rounded-xl object-cover border border-white/15"
                    />
                  ) : (
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white"
                      style={{ backgroundColor: post.author.nickColor }}
                    >
                      {post.author.nickname.slice(0, 1)}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="truncate text-xs font-extrabold"
                        style={{ color: post.author.nickColor }}
                      >
                        {post.author.decoratedNick}
                      </span>
                      <span
                        className="rounded-full border px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          color: post.author.rankColor,
                          borderColor: `${post.author.rankColor}55`,
                          backgroundColor: `${post.author.rankColor}15`,
                        }}
                      >
                        {post.author.rankNameAr}
                      </span>
                      {post.isPinned && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          <Crown className="h-2.5 w-2.5" />
                          مثبت
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {new Date(post.createdAt).toLocaleString('ar-EG', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {post.canPin && (
                    <button
                      type="button"
                      onClick={() => handleTogglePin(post)}
                      className={`rounded-lg p-1.5 text-xs transition ${
                        post.isPinned
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'text-slate-400 hover:bg-white/10 hover:text-white'
                      }`}
                      title={post.isPinned ? 'إلغاء التثبيت' : 'تثبيت المنشور'}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {post.canDelete && (
                    <button
                      type="button"
                      onClick={() => handleDeletePost(post.id)}
                      className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/20 transition"
                      title="حذف المنشور"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Post Body */}
              {post.content && (
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-100">
                  {post.content}
                </p>
              )}

              {post.mediaId && (
                <div className="overflow-hidden rounded-xl border border-white/10 bg-slate-950/60">
                  <img
                    src={`/api/t/${slug}/media/${post.mediaId}`}
                    alt="صورة منشور الحائط"
                    className="max-h-96 w-full object-contain"
                  />
                </div>
              )}

              {post.youtubeUrl && (
                <a
                  href={post.youtubeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-500/20 break-all"
                >
                  <Video className="h-4 w-4 shrink-0" />
                  <span className="truncate">{post.youtubeUrl}</span>
                </a>
              )}

              {/* Actions */}
              <div className="flex items-center gap-3 border-t border-white/10 pt-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => handleToggleLike(post.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-bold transition ${
                    post.likedByMe
                      ? 'border-rose-500/50 bg-rose-500/20 text-rose-300'
                      : 'border-white/10 bg-slate-950/70 text-slate-300 hover:border-rose-400/40'
                  }`}
                >
                  <Heart
                    className={`h-3.5 w-3.5 ${post.likedByMe ? 'fill-rose-400 text-rose-400' : ''}`}
                  />
                  <span>إعجاب ({post.likesCount})</span>
                </button>

                <span className="inline-flex items-center gap-1.5 text-slate-400">
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>التعليقات ({post.commentsCount})</span>
                </span>
              </div>

              {/* Comments List (always visible when comments exist) */}
              {post.comments.length > 0 && (
                <div className="space-y-2 rounded-xl border border-white/5 bg-slate-950/65 p-3">
                  {post.comments.map((cmt) => (
                    <div
                      key={cmt.id}
                      className="flex items-start justify-between gap-2 text-xs border-b border-white/5 pb-2 last:border-b-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <span
                          className="font-bold ml-1.5"
                          style={{ color: cmt.author.nickColor }}
                        >
                          {cmt.author.decoratedNick}:
                        </span>
                        <span className="break-words text-slate-200">
                          {cmt.content}
                        </span>
                      </div>
                      {cmt.canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(post.id, cmt.id)}
                          className="shrink-0 text-slate-500 hover:text-rose-400"
                          title="حذف التعليق"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Add Comment Form */}
              <form
                onSubmit={(e) => handleAddComment(e, post.id)}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  maxLength={1000}
                  value={commentDrafts[post.id] ?? ''}
                  onChange={(e) =>
                    setCommentDrafts((prev) => ({
                      ...prev,
                      [post.id]: e.target.value,
                    }))
                  }
                  placeholder="أضف تعليقاً..."
                  className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-950/90 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400/50 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={commentBusyId === post.id}
                  className="shrink-0 rounded-xl border border-white/10 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
                >
                  تعليق
                </button>
              </form>
            </article>
          ))}

          {nextCursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={handleLoadMore}
              className="w-full rounded-xl border border-white/10 bg-slate-900/80 py-2.5 text-xs font-bold text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              {loadingMore ? 'جاري التحميل...' : 'عرض منشورات أقدم'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
