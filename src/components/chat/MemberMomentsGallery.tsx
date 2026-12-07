'use client';

import React, { useRef, useState } from 'react';
import {
  Ban,
  Camera,
  Film,
  Heart,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageCircle,
  Play,
  Send,
  ShieldOff,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getAvatarInitial } from '@/lib/avatar-initial';
import { buildTenantFetchHeaders } from './fingerprint';
import { uploadTenantMediaClient } from './media-client';
import type {
  BlockedMomentViewerDTO,
  MemberGalleryItemDTO,
  MemberMomentCommentDTO,
  MemberMomentDTO,
} from './types';

function formatMomentTime(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return 'الآن';
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `منذ ${diffHr} س`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `منذ ${diffDay} ي`;
  return new Date(iso).toLocaleDateString('ar-SA', { month: 'short', day: 'numeric' });
}

interface MemberMomentsTabProps {
  slug: string;
  targetMemberId: number;
  isSelf: boolean;
  loading: boolean;
  isBlockedViewer: boolean;
  moments: MemberMomentDTO[];
  blockedUsers: BlockedMomentViewerDTO[];
  canPost: boolean;
  lockReason: string | null;
  onMomentsChanged: () => Promise<void>;
}

export function MemberMomentsTab({
  slug,
  targetMemberId,
  isSelf,
  loading,
  isBlockedViewer,
  moments,
  blockedUsers,
  canPost,
  lockReason,
  onMomentsChanged,
}: MemberMomentsTabProps) {
  const [caption, setCaption] = useState('');
  const [uploadedMedia, setUploadedMedia] = useState<{
    id: string;
    url: string;
    mediaType: 'image' | 'video';
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [openCommentsIds, setOpenCommentsIds] = useState<Record<number, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>({});
  const [busyCommentMomentId, setBusyCommentMomentId] = useState<number | null>(null);
  const [showBlockedList, setShowBlockedList] = useState(false);
  const [blockBusyId, setBlockBusyId] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);
    setUploading(true);
    try {
      const uploaded = await uploadTenantMediaClient(slug, 'moment', file);
      setUploadedMedia({
        id: uploaded.id,
        url: uploaded.url,
        mediaType: uploaded.mimeType.startsWith('video/') ? 'video' : 'image',
      });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر رفع الملف');
    } finally {
      setUploading(false);
    }
  }

  async function handlePublishMoment(e: React.FormEvent) {
    e.preventDefault();
    if (!caption.trim() && !uploadedMedia) {
      setNotice('أضف صورة أو فيديو أو نصاً لمشاركة لحظتك ✨');
      return;
    }
    setNotice(null);
    setPosting(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${targetMemberId}/moments`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            caption: caption.trim() || null,
            mediaId: uploadedMedia?.id ?? null,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setNotice(data.error || 'تعذر نشر اللحظة');
        return;
      }
      setCaption('');
      setUploadedMedia(null);
      setNotice('✨ تم نشر لحظتك بنجاح!');
      await onMomentsChanged();
    } catch {
      setNotice('تعذر الاتصال بالخادم');
    } finally {
      setPosting(false);
    }
  }

  async function handleToggleLike(momentId: number) {
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${targetMemberId}/moments/${momentId}/like`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders(),
        }
      );
      if (res.ok) {
        await onMomentsChanged();
      }
    } catch {
      // ignore
    }
  }

  async function handleDeleteMoment(momentId: number) {
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${targetMemberId}/moments/${momentId}`,
        {
          method: 'DELETE',
          headers: buildTenantFetchHeaders(),
        }
      );
      if (res.ok) {
        await onMomentsChanged();
      }
    } catch {
      // ignore
    }
  }

  async function handleAddComment(e: React.FormEvent, momentId: number) {
    e.preventDefault();
    const content = (commentDrafts[momentId] ?? '').trim();
    if (!content || busyCommentMomentId === momentId) return;
    setBusyCommentMomentId(momentId);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${targetMemberId}/moments/${momentId}/comments`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ content }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setNotice(data.error || 'تعذر إرسال التعليق');
        return;
      }
      setCommentDrafts((prev) => ({ ...prev, [momentId]: '' }));
      setOpenCommentsIds((prev) => ({ ...prev, [momentId]: true }));
      await onMomentsChanged();
    } finally {
      setBusyCommentMomentId(null);
    }
  }

  async function handleDeleteComment(momentId: number, commentId: number) {
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${targetMemberId}/moments/${momentId}/comments/${commentId}`,
        {
          method: 'DELETE',
          headers: buildTenantFetchHeaders(),
        }
      );
      if (res.ok) {
        await onMomentsChanged();
      }
    } catch {
      // ignore
    }
  }

  async function handleToggleBlockViewer(memberIdToToggle: number, block: boolean) {
    setBlockBusyId(memberIdToToggle);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${targetMemberId}/moments/block`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ targetMemberId: memberIdToToggle, block }),
        }
      );
      if (res.ok) {
        setNotice(
          block
            ? '🚫 تم حظر هذا العضو من مشاهدة لحظاتك ومعرضك'
            : '✅ تم فك الحظر — يمكن للعضو مشاهدة لحظاتك مجدداً'
        );
        await onMomentsChanged();
      }
    } finally {
      setBlockBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-xs text-slate-400 gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
        <span>جاري تحميل اللحظات...</span>
      </div>
    );
  }

  if (isBlockedViewer) {
    return (
      <div
        data-testid="moments-blocked-notice"
        className="rounded-2xl border border-rose-500/30 bg-rose-950/35 p-6 text-center space-y-2"
      >
        <Lock className="mx-auto h-7 w-7 text-rose-400" />
        <p className="text-xs font-extrabold text-rose-200">
          قام هذا العضو بتقييد الوصول إلى لحظاته
        </p>
        <p className="text-[11px] text-slate-400">
          لا يمكنك مشاهدة أو التفاعل مع لحظات هذا الملف الشخصي حالياً.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="profile-moments-panel">
      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-950/60 px-3 py-2 text-[11px] font-bold text-amber-200">
          <span>{notice}</span>
          <button
            type="button"
            aria-label="إغلاق الرسالة"
            onClick={() => setNotice(null)}
            className="text-amber-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Self Moments Composer & Privacy Blocked List */}
      {isSelf && (
        <div className="space-y-2">
          {canPost ? (
            <form
              onSubmit={handlePublishMoment}
              data-testid="moment-composer-form"
              className="rounded-2xl border border-amber-400/30 bg-slate-950/75 p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  شارك لحظة جديدة (صورة أو فيديو قصير مع كتابة)
                </span>
                {blockedUsers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowBlockedList((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300 hover:bg-rose-500/25"
                  >
                    <ShieldOff className="h-3 w-3" />
                    <span>المحظورون ({blockedUsers.length})</span>
                  </button>
                )}
              </div>

              <textarea
                rows={2}
                maxLength={1000}
                data-testid="moment-caption-input"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="وثّق لحظتك بكلمات جميلة..."
                className="w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />

              {uploadedMedia && (
                <div className="relative inline-block overflow-hidden rounded-xl border border-white/15 bg-black">
                  {uploadedMedia.mediaType === 'video' ? (
                    <video
                      src={uploadedMedia.url}
                      controls
                      playsInline
                      className="max-h-40 rounded-xl"
                    />
                  ) : (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={uploadedMedia.url}
                      alt="معاينة اللحظة"
                      className="max-h-40 rounded-xl object-contain"
                    />
                  )}
                  <button
                    type="button"
                    aria-label="إزالة الملف المرفق"
                    onClick={() => setUploadedMedia(null)}
                    className="absolute top-1.5 left-1.5 rounded-full bg-black/75 p-1 text-rose-300 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <input
                    ref={fileRef}
                    type="file"
                    data-testid="moment-media-input"
                    accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                  >
                    {uploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                    ) : (
                      <Camera className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    <span>صورة / فيديو قصير</span>
                  </button>
                  <span className="text-[10px] text-slate-500">حتى 4MB للفيديو</span>
                </div>

                <button
                  type="submit"
                  data-testid="moment-publish-btn"
                  disabled={posting || uploading || (!caption.trim() && !uploadedMedia)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {posting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>نشر اللحظة</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="rounded-2xl border border-amber-500/35 bg-amber-950/40 p-3.5 text-xs font-semibold text-amber-200 flex items-start gap-2">
              <Lock className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
              <span>{lockReason || 'مشاركة اللحظات متاحة للأعضاء المسجّلين'}</span>
            </div>
          )}

          {/* Blocked Members Privacy Manager */}
          {showBlockedList && blockedUsers.length > 0 && (
            <div
              data-testid="moments-blocked-list"
              className="rounded-2xl border border-rose-500/30 bg-slate-950/85 p-3 space-y-2"
            >
              <div className="flex items-center justify-between text-xs font-extrabold text-rose-300">
                <span>الأعضاء المحظورون من مشاهدة لحظاتك ومعرضك</span>
                <button
                  type="button"
                  aria-label="إغلاق قائمة المحظورين"
                  onClick={() => setShowBlockedList(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {blockedUsers.map((bu) => (
                  <div
                    key={bu.memberId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate font-bold text-slate-200">{bu.nickname}</span>
                    <button
                      type="button"
                      disabled={blockBusyId === bu.memberId}
                      onClick={() => void handleToggleBlockViewer(bu.memberId, false)}
                      className="shrink-0 rounded-lg bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/30"
                    >
                      فك الحظر
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Moments Timeline */}
      {moments.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-slate-950/50 py-8 px-4 text-center space-y-1.5">
          <Sparkles className="mx-auto h-7 w-7 text-slate-500 opacity-60" />
          <p className="text-xs font-bold text-slate-300">
            {isSelf ? 'لم تشارك أي لحظة بعد!' : 'لا توجد لحظات منشورة في هذا الملف حتى الآن'}
          </p>
          {isSelf && canPost && (
            <p className="text-[11px] text-slate-500">
              أضف صورتك أو مقطعك القصير الأول أعلاه ليزيّن ملفك الشخصي ومعرضك ✨
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {moments.map((m) => {
            const commentsOpen = Boolean(openCommentsIds[m.id] || m.comments.length > 0);
            return (
              <article
                key={m.id}
                data-testid={`moment-card-${m.id}`}
                className="rounded-2xl border border-white/10 bg-slate-950/75 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                  <span suppressHydrationWarning>{formatMomentTime(m.createdAt)}</span>
                  {m.canDelete && (
                    <button
                      type="button"
                      data-testid={`delete-moment-btn-${m.id}`}
                      aria-label="حذف اللحظة"
                      onClick={() => void handleDeleteMoment(m.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-rose-400 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>حذف</span>
                    </button>
                  )}
                </div>

                {m.caption && (
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-100">
                    {m.caption}
                  </p>
                )}

                {m.mediaId && (
                  <div className="overflow-hidden rounded-xl border border-white/10 bg-black">
                    {m.mediaType === 'video' ? (
                      <video
                        src={`/api/t/${encodeURIComponent(slug)}/media/${m.mediaId}`}
                        controls
                        playsInline
                        preload="metadata"
                        className="max-h-72 w-full object-contain"
                      />
                    ) : (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={`/api/t/${encodeURIComponent(slug)}/media/${m.mediaId}`}
                        alt={m.caption || 'لحظة'}
                        className="max-h-72 w-full object-contain"
                      />
                    )}
                  </div>
                )}

                {/* Like & Comment Action Bar */}
                <div className="flex items-center gap-2 border-t border-white/10 pt-2">
                  <button
                    type="button"
                    data-testid={`like-moment-btn-${m.id}`}
                    onClick={() => void handleToggleLike(m.id)}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-bold transition ${
                      m.likedByMe
                        ? 'border-rose-400/50 bg-rose-500/20 text-rose-300'
                        : 'border-white/10 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Heart className={`h-3.5 w-3.5 ${m.likedByMe ? 'fill-rose-400 text-rose-400' : ''}`} />
                    <span>{m.likesCount}</span>
                  </button>

                  <button
                    type="button"
                    data-testid={`toggle-moment-comments-${m.id}`}
                    onClick={() =>
                      setOpenCommentsIds((prev) => ({ ...prev, [m.id]: !commentsOpen }))
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-300 hover:bg-slate-800"
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-sky-400" />
                    <span>تعليقات ({m.commentsCount})</span>
                  </button>
                </div>

                {/* Comments Thread */}
                {commentsOpen && (
                  <div className="space-y-2 rounded-xl border border-white/10 bg-slate-900/70 p-2.5">
                    {m.comments.map((c: MemberMomentCommentDTO) => (
                      <div
                        key={c.id}
                        data-testid={`moment-comment-${c.id}`}
                        className="flex items-start justify-between gap-2 text-[11px]"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {c.authorAvatarMediaId ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={`/api/t/${encodeURIComponent(slug)}/media/${c.authorAvatarMediaId}`}
                              alt={c.authorNickname}
                              className="h-6 w-6 shrink-0 rounded-md object-cover border border-white/15"
                            />
                          ) : (
                            <span
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-extrabold text-white"
                              style={{ backgroundColor: c.authorNickColor }}
                            >
                              {getAvatarInitial(c.authorNickname)}
                            </span>
                          )}
                          <div className="min-w-0">
                            <span
                              className="font-extrabold ml-1.5"
                              style={{ color: c.authorNickColor }}
                            >
                              {c.authorNickname}
                            </span>
                            <span className="text-slate-200 break-words">{c.content}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isSelf && c.authorMemberId !== targetMemberId && (
                            <button
                              type="button"
                              title="حظر هذا العضو من مشاهدة لحظاتي"
                              aria-label="حظر العضو من لحظاتي"
                              data-testid={`block-commenter-btn-${c.authorMemberId}`}
                              disabled={blockBusyId === c.authorMemberId}
                              onClick={() =>
                                void handleToggleBlockViewer(c.authorMemberId, true)
                              }
                              className="rounded p-1 text-amber-400/80 hover:bg-amber-500/15 hover:text-amber-300"
                            >
                              <Ban className="h-3 w-3" />
                            </button>
                          )}
                          {c.canDelete && (
                            <button
                              type="button"
                              title="حذف التعليق"
                              aria-label="حذف التعليق"
                              data-testid={`delete-moment-comment-btn-${c.id}`}
                              onClick={() => void handleDeleteComment(m.id, c.id)}
                              className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}

                    <form
                      onSubmit={(e) => void handleAddComment(e, m.id)}
                      className="flex items-center gap-1.5 pt-1"
                    >
                      <input
                        type="text"
                        maxLength={500}
                        data-testid={`moment-comment-input-${m.id}`}
                        value={commentDrafts[m.id] ?? ''}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({ ...prev, [m.id]: e.target.value }))
                        }
                        placeholder="أضف تعليقاً لطيفاً..."
                        className="flex-1 min-w-0 rounded-lg border border-white/10 bg-slate-950 px-2.5 py-1.5 text-[11px] text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        data-testid={`moment-comment-submit-${m.id}`}
                        disabled={busyCommentMomentId === m.id}
                        className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                      >
                        إرسال
                      </button>
                    </form>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface MemberGalleryTabProps {
  slug: string;
  loading: boolean;
  isBlockedViewer: boolean;
  gallery: MemberGalleryItemDTO[];
}

export function MemberGalleryTab({
  slug,
  loading,
  isBlockedViewer,
  gallery,
}: MemberGalleryTabProps) {
  const [activeItem, setActiveItem] = useState<MemberGalleryItemDTO | null>(null);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-xs text-slate-400 gap-2">
        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
        <span>جاري تحميل المعرض...</span>
      </div>
    );
  }

  if (isBlockedViewer) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-950/35 p-6 text-center space-y-2">
        <Lock className="mx-auto h-7 w-7 text-rose-400" />
        <p className="text-xs font-extrabold text-rose-200">
          قام هذا العضو بتقييد الوصول إلى معرض وسائطه
        </p>
      </div>
    );
  }

  if (gallery.length === 0) {
    return (
      <div
        data-testid="profile-gallery-empty"
        className="rounded-2xl border border-white/10 bg-slate-950/50 py-8 px-4 text-center space-y-1.5"
      >
        <ImageIcon className="mx-auto h-7 w-7 text-slate-500 opacity-60" />
        <p className="text-xs font-bold text-slate-300">المعرض فارغ حالياً</p>
        <p className="text-[11px] text-slate-500">
          تُجمع هنا تلقائياً جميع الصور والفيديوهات المنشورة في اللحظات والحائط.
        </p>
      </div>
    );
  }

  return (
    <div data-testid="profile-gallery-panel" className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {gallery.map((item) => {
          const mediaUrl = `/api/t/${encodeURIComponent(slug)}/media/${item.mediaId}`;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`gallery-item-${item.id}`}
              onClick={() => setActiveItem(item)}
              className="group relative aspect-square overflow-hidden rounded-xl border border-white/10 bg-black focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {item.mediaType === 'video' ? (
                <>
                  <video
                    src={mediaUrl}
                    muted
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-cover opacity-85 group-hover:scale-105 transition"
                  />
                  <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/75 text-white shadow">
                      <Play className="h-4 w-4 fill-white" />
                    </span>
                  </span>
                </>
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={mediaUrl}
                  alt={item.caption || 'صورة من المعرض'}
                  className="h-full w-full object-cover group-hover:scale-105 transition"
                />
              )}
              <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white inline-flex items-center gap-0.5">
                {item.mediaType === 'video' ? (
                  <>
                    <Film className="h-2.5 w-2.5 text-amber-400" />
                    فيديو
                  </>
                ) : item.source === 'moment' ? (
                  'لحظة'
                ) : (
                  'الحائط'
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Full-Screen Media Lightbox */}
      {activeItem && (
        <div
          data-testid="gallery-lightbox"
          onClick={() => setActiveItem(null)}
          className="fixed inset-0 z-[95] flex flex-col items-center justify-center bg-black/90 p-4 gap-3"
        >
          <button
            type="button"
            aria-label="إغلاق المعاينة"
            onClick={() => setActiveItem(null)}
            className="absolute top-4 left-4 rounded-full bg-slate-900/90 p-2 text-white hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>

          <div onClick={(e) => e.stopPropagation()} className="max-w-2xl w-full flex flex-col items-center gap-2">
            {activeItem.mediaType === 'video' ? (
              <video
                src={`/api/t/${encodeURIComponent(slug)}/media/${activeItem.mediaId}`}
                controls
                autoPlay
                playsInline
                className="max-h-[78vh] w-full rounded-2xl bg-black"
              />
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={`/api/t/${encodeURIComponent(slug)}/media/${activeItem.mediaId}`}
                alt={activeItem.caption || 'معاينة'}
                className="max-h-[78vh] max-w-full rounded-2xl object-contain"
              />
            )}
            {activeItem.caption && (
              <p className="rounded-xl bg-slate-900/90 px-4 py-2 text-center text-xs text-slate-200 max-w-lg">
                {activeItem.caption}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
