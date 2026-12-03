'use client';

import React, { useRef, useState } from 'react';
import {
  ImagePlus,
  Send,
  Smile,
  Snowflake,
  VolumeX,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { uploadTenantMediaClient } from './media-client';
import type {
  ChatMessageDTO,
  ChatRoomDTO,
  SerializableViewer,
} from './types';

interface ChatComposerProps {
  slug: string;
  viewer: SerializableViewer;
  activeRoom: ChatRoomDTO | null;
  replyTo: ChatMessageDTO | null;
  primaryColor: string;
  isClassic?: boolean;
  onCancelReply: (expectedId?: number | null) => void;
  onSendMessage: (input: {
    content: string;
    kind: 'text' | 'image';
    mediaId?: string | null;
    replyToMessageId?: number | null;
  }) => Promise<{ ok: boolean; error?: string; warning?: string | null }>;
}

const EMOJIS = [
  '😀',
  '😂',
  '😍',
  '🥰',
  '😎',
  '🤩',
  '🔥',
  '❤️',
  '🌹',
  '👑',
  '✨',
  '👏',
  '🎉',
  '☕',
  '🤲',
  '💯',
];

export function ChatComposer({
  slug,
  viewer,
  activeRoom,
  replyTo,
  primaryColor,
  isClassic = false,
  onCancelReply,
  onSendMessage,
}: ChatComposerProps) {
  const [content, setContent] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isMuted =
    viewer.platformRole !== 'super_admin' &&
    viewer.isMutedUntil !== null &&
    new Date(viewer.isMutedUntil) > new Date();

  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const isFrozenBlocked =
    Boolean(activeRoom?.isFrozen) &&
    viewer.platformRole !== 'super_admin' &&
    viewer.rankWeight < 50 &&
    !hasPermission(viewerActor, 'FREEZE_ROOM');

  const isDisabled = isMuted || isFrozenBlocked || !activeRoom;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const sentContent = content;
    const trimmed = sentContent.trim();
    if (!trimmed || sending || uploading || isDisabled) return;

    const sentReplyId = replyTo?.id ?? null;
    setShowEmoji(false);
    setNotice(null);
    setSending(true);
    try {
      const res = await onSendMessage({
        content: trimmed,
        kind: 'text',
        replyToMessageId: sentReplyId,
      });
      if (!res.ok) {
        setNotice(res.error || 'تعذر إرسال الرسالة');
        return;
      }
      if (res.warning) {
        setNotice(res.warning);
      }
      setContent((prev) => (prev === sentContent ? '' : prev));
      onCancelReply(sentReplyId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'تعذر إرسال الرسالة');
    } finally {
      setSending(false);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isDisabled || uploading || sending) return;

    const sentContent = content;
    const sentReplyId = replyTo?.id ?? null;
    setNotice(null);
    setUploading(true);
    try {
      const uploaded = await uploadTenantMediaClient(slug, 'chat', file);
      const res = await onSendMessage({
        content: sentContent.trim() || '📷 صورة',
        kind: 'image',
        mediaId: uploaded.id,
        replyToMessageId: sentReplyId,
      });
      if (!res.ok) {
        setNotice(res.error || 'تعذر إرسال الصورة');
        return;
      }
      setContent((prev) => (prev === sentContent ? '' : prev));
      onCancelReply(sentReplyId);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل رفع الصورة');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div
      className={
        isClassic
          ? 'shrink-0 border-t border-slate-300 bg-white px-2 py-2'
          : 'shrink-0 border-t border-white/10 bg-slate-900/85 p-3'
      }
    >
      {isMuted && (
        <div
          className={`mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
            isClassic
              ? 'border-rose-300 bg-rose-50 text-rose-700 font-semibold'
              : 'border-rose-500/40 bg-rose-950/60 text-rose-200'
          }`}
        >
          <VolumeX className="h-4 w-4 shrink-0" />
          <span>
            أنت مكتوم كتابياً حتى{' '}
            {new Date(viewer.isMutedUntil!).toLocaleTimeString('ar-SA')}
          </span>
        </div>
      )}

      {isFrozenBlocked && (
        <div
          className={`mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
            isClassic
              ? 'border-cyan-300 bg-cyan-50 text-cyan-800 font-semibold'
              : 'border-cyan-500/40 bg-cyan-950/50 text-cyan-200'
          }`}
        >
          <Snowflake className="h-4 w-4 shrink-0" />
          <span>الغرفة مجمدة مؤقتاً — الكتابة متاحة للإدارة فقط</span>
        </div>
      )}

      {notice && (
        <div
          className={`mb-2 flex items-center justify-between rounded-xl border px-3 py-1.5 text-xs ${
            isClassic
              ? 'border-amber-300 bg-amber-50 text-amber-900 font-semibold'
              : 'border-amber-500/40 bg-amber-950/50 text-amber-200'
          }`}
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {replyTo && (
        <div
          className={`mb-2 flex items-center justify-between rounded-xl border px-3 py-1.5 text-xs ${
            isClassic
              ? 'border-slate-300 bg-slate-100 text-slate-800'
              : 'border-amber-500/30 bg-slate-950/70 text-slate-300'
          }`}
        >
          <div className="truncate">
            <span
              className={`font-bold ${isClassic ? 'text-slate-950' : 'text-amber-300'}`}
            >
              الرد على {replyTo.senderNickSnapshot}:{' '}
            </span>
            <span>{replyTo.content}</span>
          </div>
          <button
            type="button"
            onClick={() => onCancelReply()}
            className={
              isClassic
                ? 'text-slate-500 hover:text-slate-900'
                : 'text-slate-400 hover:text-white'
            }
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showEmoji && (
        <div
          className={`mb-2 flex flex-wrap gap-1.5 rounded-xl border p-2 ${
            isClassic
              ? 'border-slate-300 bg-slate-50'
              : 'border-white/10 bg-slate-950/90'
          }`}
        >
          {EMOJIS.map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => setContent((prev) => `${prev}${em}`)}
              className={`rounded-lg p-1.5 text-base transition ${
                isClassic ? 'hover:bg-slate-200' : 'hover:bg-white/10'
              }`}
            >
              {em}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          disabled={isDisabled}
          onClick={() => setShowEmoji((v) => !v)}
          className={
            isClassic
              ? 'rounded-lg border border-amber-400 bg-amber-300 p-2 text-slate-900 hover:bg-amber-200 disabled:opacity-50'
              : 'rounded-xl border border-white/10 bg-slate-950/70 p-2.5 text-slate-300 hover:text-white disabled:opacity-50'
          }
          title="إيموجي"
        >
          <Smile className="h-4 w-4" />
        </button>

        <button
          type="button"
          disabled={isDisabled || uploading || sending}
          onClick={() => fileInputRef.current?.click()}
          className={
            isClassic
              ? 'rounded-lg border border-slate-800 bg-[#111318] p-2 text-white hover:bg-slate-800 disabled:opacity-50'
              : 'rounded-xl border border-white/10 bg-slate-950/70 p-2.5 text-slate-300 hover:text-white disabled:opacity-50'
          }
          title="رفع صورة"
        >
          <ImagePlus className="h-4 w-4" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={handleFileSelect}
          className="hidden"
        />

        <input
          type="text"
          data-testid="chat-composer-input"
          disabled={isDisabled}
          maxLength={4000}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={
            isFrozenBlocked
              ? 'الغرفة مجمدة...'
              : isMuted
              ? 'أنت مكتوم مؤقتاً...'
              : 'اكتب رسالتك هنا...'
          }
          className={
            isClassic
              ? 'flex-1 min-w-0 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-slate-700 focus:bg-white focus:outline-none disabled:opacity-50'
              : 'flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-950/80 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none disabled:opacity-50'
          }
        />

        <button
          type="submit"
          data-testid="chat-composer-send"
          disabled={isDisabled || sending || uploading || content.trim().length === 0}
          className={
            isClassic
              ? 'inline-flex items-center gap-1.5 rounded-lg bg-[#111318] px-3.5 py-2 text-sm font-extrabold text-white shadow transition hover:bg-slate-800 disabled:opacity-45'
              : 'inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-bold text-white shadow transition hover:opacity-95 disabled:opacity-50'
          }
          style={isClassic ? undefined : { backgroundColor: primaryColor }}
        >
          <Send className="h-4 w-4" />
          <span className={isClassic ? 'inline' : 'hidden sm:inline'}>إرسال</span>
        </button>
      </form>
    </div>
  );
}
