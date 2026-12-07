'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crown,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  MessageSquare,
  Pin,
  Send,
  Smile,
  Trash2,
  Trophy,
  Video,
  X,
} from 'lucide-react';
import { buildTenantFetchHeaders } from '@/components/chat/fingerprint';
import { CountryFlag } from '@/components/chat/CountryFlag';
import { uploadTenantMediaClient } from '@/components/chat/media-client';
import { SmileyPickerPanel, SmileyText } from '@/components/chat/SmileyText';
import { getAvatarInitial } from '@/lib/avatar-initial';
import { getNickGradientClass } from '@/lib/name-gradients';
import type { SerializableViewer, SmileyDTO } from '@/components/chat/types';
import type { PodiumPeriod, WallPodiumLeaderDTO, WallPostDTO } from './types';

interface WallPanelProps {
  slug: string;
  viewer: SerializableViewer;
  primaryColor: string;
  variant?: 'page' | 'drawer';
  isClassic?: boolean;
  smileys?: SmileyDTO[];
  onClose?: () => void;
  onRefreshSync?: () => Promise<void> | void;
}

function formatRelMin(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 60) return `${diffMin}د`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}س`;
  return new Date(iso).toLocaleDateString('ar-EG', { month: 'short', day: 'numeric' });
}

function readableOnLight(color?: string | null): string {
  if (!color || !color.startsWith('#') || color.length !== 7) return '#111827';
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.72 ? '#1f2937' : color;
}

export function WallPanel({
  slug,
  viewer,
  primaryColor,
  variant = 'drawer',
  isClassic = false,
  smileys = [],
  onClose,
  onRefreshSync,
}: WallPanelProps) {
  const [posts, setPosts] = useState<WallPostDTO[]>([]);
  const [leaders, setLeaders] = useState<WallPodiumLeaderDTO[]>([]);
  const [period, setPeriod] = useState<PodiumPeriod>('week');
  const [showPodium, setShowPodium] = useState(variant === 'page');
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // Composer state
  const [content, setContent] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [showYoutubeInput, setShowYoutubeInput] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [uploadedMedia, setUploadedMedia] = useState<{
    id: string;
    url: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'error' | 'warn'; text: string } | null>(
    null
  );

  // Per-post UI toggles
  const [openCommentsPostId, setOpenCommentsPostId] = useState<number | null>(null);
  const [lightboxMediaId, setLightboxMediaId] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>({});
  const [commentBusyId, setCommentBusyId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFeedAndPodium = useCallback(
    async (selectedPeriod: PodiumPeriod) => {
      try {
        const [postsRes, podiumRes] = await Promise.all([
          fetch(`/api/t/${encodeURIComponent(slug)}/wall/posts?limit=100`, {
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
      setShowEmoji(false);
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
        `/api/t/${encodeURIComponent(slug)}/wall/posts?limit=25&beforeId=${nextCursor}`,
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
  const light = isClassic;

  return (
    <div
      data-testid="social-wall-panel"
      className={`flex h-full w-full flex-col overflow-hidden ${
        light ? 'bg-white text-slate-900' : 'bg-slate-900 text-slate-100'
      }`}
    >
      {/* Top Jet-Black Wall Bar (Screenshots 2 & 6 style) */}
      <header className="shrink-0 flex items-center justify-between gap-2 bg-[#111318] px-3.5 py-2.5 text-white">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-extrabold">الحائط</h2>
          <button
            type="button"
            onClick={() => setShowPodium((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
              showPodium
                ? 'bg-amber-500 text-slate-950'
                : 'bg-white/10 text-amber-300 hover:bg-white/20'
            }`}
          >
            <Trophy className="h-3.5 w-3.5" />
            <span>مبدع الحائط</span>
          </button>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-600 text-white hover:bg-rose-500"
            title="إغلاق الحائط"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </header>

      {/* Collapsible Podium */}
      {showPodium && (
        <section
          className={`shrink-0 border-b p-3 ${
            light
              ? 'border-slate-200 bg-amber-50/70'
              : 'border-white/10 bg-slate-950/70'
          }`}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span
              className={`text-xs font-extrabold ${
                light ? 'text-amber-700' : 'text-amber-300'
              }`}
            >
              🏆 منصة مبدع الحائط
            </span>
            <div className="flex items-center gap-1 text-[10px]">
              <button
                type="button"
                onClick={() => setPeriod('week')}
                className={`rounded-md px-2 py-0.5 font-bold ${
                  period === 'week'
                    ? 'bg-amber-500 text-slate-950'
                    : light
                      ? 'bg-slate-200 text-slate-700'
                      : 'bg-slate-800 text-slate-300'
                }`}
              >
                أسبوعي
              </button>
              <button
                type="button"
                onClick={() => setPeriod('month')}
                className={`rounded-md px-2 py-0.5 font-bold ${
                  period === 'month'
                    ? 'bg-amber-500 text-slate-950'
                    : light
                      ? 'bg-slate-200 text-slate-700'
                      : 'bg-slate-800 text-slate-300'
                }`}
              >
                شهري
              </button>
            </div>
          </div>

          {topThree.length === 0 ? (
            <p className="text-center text-[11px] text-slate-400">
              لا توجد مشاركات في هذه الفترة بعد
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {topThree.map((leader) => {
                const medal =
                  leader.rank === 1 ? '🥇' : leader.rank === 2 ? '🥈' : '🥉';
                return (
                  <div
                    key={leader.memberId}
                    className={`flex items-center gap-1.5 rounded-xl border p-1.5 min-w-0 ${
                      light
                        ? 'border-amber-200 bg-white'
                        : 'border-amber-500/30 bg-slate-900'
                    }`}
                  >
                    <span className="text-sm shrink-0">{medal}</span>
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-[11px] font-extrabold"
                        style={{
                          color: light
                            ? readableOnLight(leader.nickColor)
                            : leader.nickColor,
                        }}
                      >
                        {leader.decoratedNick}
                      </p>
                      <p className="truncate text-[9px] text-slate-400">
                        {leader.score} نقطة • ❤️ {leader.totalLikes}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Scrollable Dense Wall Feed (Screenshots 2 & 6 layout, prettier!) */}
      <div
        className={`flex-1 overflow-y-auto divide-y ${
          light ? 'divide-slate-200 bg-white' : 'divide-white/10 bg-slate-950/40'
        }`}
      >
        {loading ? (
          <div className="flex items-center justify-center py-10 text-xs text-slate-400 gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>جاري تحميل منشورات الحائط...</span>
          </div>
        ) : posts.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            لا توجد منشورات بعد — اكتب أول منشور على الحائط من الأسفل!
          </div>
        ) : (
          <>
            {posts.map((post) => {
              const commentsOpen =
                openCommentsPostId === post.id || post.comments.length > 0;
              return (
                <article
                  key={post.id}
                  data-testid={`wall-post-${post.id}`}
                  className={`px-3 py-2.5 transition ${
                    post.isPinned
                      ? light
                        ? 'bg-amber-50/70'
                        : 'bg-amber-500/10'
                      : light
                        ? 'bg-white hover:bg-slate-50/70'
                        : 'bg-slate-900/60 hover:bg-slate-900/90'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {/* Author Square Avatar */}
                    {post.author.avatarMediaId ? (
                      <img
                        src={`/api/t/${slug}/media/${post.author.avatarMediaId}`}
                        alt={post.author.nickname}
                        className="h-11 w-11 shrink-0 rounded-lg object-cover border border-black/15"
                      />
                    ) : (
                      <div
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold text-white"
                        style={{ backgroundColor: post.author.nickColor }}
                      >
                        {getAvatarInitial(post.author.nickname)}
                      </div>
                    )}

                    {/* Center Content */}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(post.author.activeNameGiftMediaId || post.author.activeNameGiftImageUrl) && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={
                              post.author.activeNameGiftMediaId
                                ? `/api/t/${slug}/media/${post.author.activeNameGiftMediaId}`
                                : post.author.activeNameGiftImageUrl || ''
                            }
                            alt={post.author.activeNameGiftName || 'هدية'}
                            className="h-6 w-6 shrink-0 object-contain drop-shadow-sm"
                          />
                        )}
                        <span
                          className={`truncate text-xs sm:text-sm font-extrabold ${getNickGradientClass(post.author.nickGradient)}`}
                          style={
                            post.author.nickGradient
                              ? undefined
                              : {
                                  color: light
                                    ? readableOnLight(post.author.nickColor)
                                    : post.author.nickColor,
                                }
                          }
                        >
                          {post.author.decoratedNick}
                        </span>
                        {post.author.country && (
                          <CountryFlag code={post.author.country} size={15} />
                        )}
                        {post.isPinned && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-500">
                            <Crown className="h-2.5 w-2.5" />
                            مثبت
                          </span>
                        )}
                      </div>

                      {post.content && (
                        <p
                          className={`mt-1 whitespace-pre-wrap break-words text-xs sm:text-sm leading-relaxed ${
                            light ? 'text-slate-800 font-medium' : 'text-slate-100'
                          }`}
                        >
                          <SmileyText text={post.content} smileys={smileys} sizeClass="h-6 w-6" />
                        </p>
                      )}

                      {post.mediaId && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setLightboxMediaId(post.mediaId)}
                            className="group relative overflow-hidden rounded-lg border border-black/15"
                          >
                            <img
                              src={`/api/t/${slug}/media/${post.mediaId}`}
                              alt="صورة منشور الحائط"
                              className="max-h-36 max-w-[200px] object-cover transition group-hover:scale-[1.02]"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => setLightboxMediaId(post.mediaId)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold ${
                              light
                                ? 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
                                : 'border-white/15 bg-slate-800 text-slate-200 hover:bg-slate-700'
                            }`}
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                            <span>عرض الصورة</span>
                          </button>
                        </div>
                      )}

                      {post.youtubeUrl && (
                        <a
                          href={post.youtubeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-bold text-rose-500 hover:bg-rose-500/20 break-all"
                        >
                          <Video className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{post.youtubeUrl}</span>
                        </a>
                      )}
                    </div>

                    {/* Left Side Action Column (Exact Banoota Red Like + Dark Comment pills) */}
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span suppressHydrationWarning className="text-[10px] text-slate-400">
                        {formatRelMin(post.createdAt)}
                      </span>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleToggleLike(post.id)}
                          aria-label={`إعجاب (${post.likesCount})`}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-extrabold text-white shadow-sm transition active:scale-95 ${
                            post.likedByMe
                              ? 'bg-rose-600 ring-1 ring-rose-300'
                              : 'bg-rose-500/90 hover:bg-rose-600'
                          }`}
                        >
                          <Heart
                            className={`h-3 w-3 ${
                              post.likedByMe ? 'fill-white' : 'fill-white/80'
                            }`}
                          />
                          <span>{post.likesCount}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setOpenCommentsPostId((cur) =>
                              cur === post.id ? null : post.id
                            )
                          }
                          aria-label={`التعليقات (${post.commentsCount})`}
                          className="inline-flex items-center gap-1 rounded-md bg-[#111318] px-2 py-1 text-[11px] font-extrabold text-white hover:bg-slate-800 shadow-sm"
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>{post.commentsCount}</span>
                        </button>
                      </div>

                      {(post.canPin || post.canDelete) && (
                        <div className="flex items-center gap-1 mt-0.5">
                          {post.canPin && (
                            <button
                              type="button"
                              onClick={() => handleTogglePin(post)}
                              className={`rounded p-1 ${
                                post.isPinned
                                  ? 'text-amber-500'
                                  : 'text-slate-400 hover:text-amber-500'
                              }`}
                              title={post.isPinned ? 'إلغاء التثبيت' : 'تثبيت'}
                            >
                              <Pin className="h-3 w-3" />
                            </button>
                          )}
                          {post.canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeletePost(post.id)}
                              className="rounded p-1 text-rose-500 hover:bg-rose-500/15"
                              title="حذف المنشور"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Expandable Comments & Reply Input */}
                  {commentsOpen && (
                    <div
                      className={`mt-2 mr-13 space-y-1.5 rounded-xl border p-2 ${
                        light
                          ? 'border-slate-200 bg-slate-50'
                          : 'border-white/10 bg-slate-950/70'
                      }`}
                    >
                      {post.comments.map((cmt) => (
                        <div
                          key={cmt.id}
                          className="flex items-start justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <span
                              className="font-bold ml-1"
                              style={{
                                color: light
                                  ? readableOnLight(cmt.author.nickColor)
                                  : cmt.author.nickColor,
                              }}
                            >
                              {cmt.author.decoratedNick}:
                            </span>
                            <span
                              className={`break-words ${
                                light ? 'text-slate-800' : 'text-slate-200'
                              }`}
                            >
                              <SmileyText text={cmt.content} smileys={smileys} sizeClass="h-5 w-5" />
                            </span>
                          </div>
                          {cmt.canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteComment(post.id, cmt.id)}
                              className="shrink-0 text-slate-400 hover:text-rose-500"
                              title="حذف التعليق"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      ))}

                      <form
                        onSubmit={(e) => handleAddComment(e, post.id)}
                        className="flex items-center gap-1.5 pt-1"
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
                          className={`flex-1 min-w-0 rounded-lg border px-2.5 py-1 text-xs focus:outline-none ${
                            light
                              ? 'border-slate-300 bg-white text-slate-900'
                              : 'border-white/10 bg-slate-900 text-white'
                          }`}
                        />
                        <button
                          type="submit"
                          disabled={commentBusyId === post.id}
                          className="shrink-0 rounded-lg bg-[#111318] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          تعليق
                        </button>
                      </form>
                    </div>
                  )}
                </article>
              );
            })}

            {nextCursor && (
              <div className="p-3">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                  className={`w-full rounded-xl border py-2 text-xs font-bold disabled:opacity-50 ${
                    light
                      ? 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'border-white/10 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {loadingMore ? 'جاري التحميل...' : 'عرض منشورات أقدم'}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky Bottom Composer (Screenshots 2 & 6 style) */}
      <div
        className={`shrink-0 border-t p-2 space-y-1.5 ${
          light
            ? 'border-slate-300 bg-slate-100'
            : 'border-white/10 bg-slate-900'
        }`}
      >
        {notice && (
          <div
            className={`rounded-lg border px-2.5 py-1 text-[11px] ${
              notice.type === 'error'
                ? 'border-rose-500/40 bg-rose-950/70 text-rose-200'
                : 'border-amber-500/40 bg-amber-950/70 text-amber-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        {uploadedMedia && (
          <div className="relative inline-block">
            <img
              src={uploadedMedia.url}
              alt="معاينة الصورة المرفقة"
              className="max-h-24 rounded-lg border border-black/15 object-cover"
            />
            <button
              type="button"
              onClick={() => setUploadedMedia(null)}
              className="absolute top-1 left-1 rounded-full bg-slate-950/85 p-0.5 text-rose-300 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {showYoutubeInput && (
          <input
            type="url"
            value={youtubeUrl}
            onChange={(e) => setYoutubeUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=..."
            className={`w-full rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none ${
              light
                ? 'border-slate-300 bg-white text-slate-900'
                : 'border-white/10 bg-slate-950 text-white'
            }`}
          />
        )}

        {showEmoji && (
          <SmileyPickerPanel
            smileys={smileys}
            isClassic={light}
            onInsert={(token) => setContent((prev) => `${prev}${token}`)}
          />
        )}

        <form onSubmit={handleCreatePost} className="flex items-center gap-1 sm:gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handleFileSelect}
            className="hidden"
          />
          <button
            type="button"
            aria-label="إرفاق صورة على الحائط"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg bg-[#111318] text-white hover:bg-slate-800 disabled:opacity-50"
            title="إرفاق صورة"
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            aria-label="السمايلات"
            onClick={() => setShowEmoji((v) => !v)}
            className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-100 text-amber-600 hover:bg-amber-200"
            title="إيموجي"
          >
            <Smile className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            aria-label="رابط يوتيوب"
            onClick={() => setShowYoutubeInput((v) => !v)}
            className={`flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border ${
              light
                ? 'border-slate-300 bg-white text-rose-600 hover:bg-rose-50'
                : 'border-white/10 bg-slate-950 text-rose-400 hover:bg-slate-800'
            }`}
            title="رابط يوتيوب"
          >
            <Video className="h-3.5 w-3.5" />
          </button>

          <input
            type="text"
            maxLength={2000}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="اكتب منشوراً على الحائط..."
            className={`flex-1 min-w-0 rounded-lg border px-2 py-2 text-xs focus:outline-none ${
              light
                ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400'
                : 'border-white/10 bg-slate-950 text-white placeholder:text-slate-500'
            }`}
          />

          <button
            type="submit"
            aria-label="إرسال منشور الحائط"
            disabled={submitting || uploading}
            className="inline-flex h-8 sm:h-9 shrink-0 items-center gap-1 rounded-lg px-2.5 sm:px-3 text-xs font-extrabold text-white shadow disabled:opacity-50"
            style={{ backgroundColor: light ? '#111318' : primaryColor || '#d97706' }}
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span className="hidden xs:inline sm:inline">إرسال</span>
          </button>
        </form>
      </div>

      {/* Image Lightbox */}
      {lightboxMediaId && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setLightboxMediaId(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxMediaId(null)}
            className="absolute top-4 left-4 rounded-full bg-slate-900 p-2 text-white hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={`/api/t/${slug}/media/${lightboxMediaId}`}
            alt="معاينة الصورة"
            className="max-h-[90vh] max-w-[92vw] rounded-2xl object-contain"
          />
        </div>
      )}
    </div>
  );
}
