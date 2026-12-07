'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAvatarInitial } from '@/lib/avatar-initial';
import {
  ImagePlus,
  Maximize2,
  Minimize2,
  Minus,
  Phone,
  Send,
  ShieldAlert,
  Smile,
  Trash2,
  Tv,
  User,
  Video,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import { uploadTenantMediaClient } from './media-client';
import { SmileyPickerPanel, SmileyText } from './SmileyText';
import type {
  ChatMemberDTO,
  PrivateMessageDTO,
  SerializableViewer,
  SmileyDTO,
} from './types';

function formatRelMin(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 60) return `${diffMin}د`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}س`;
  return new Date(iso).toLocaleDateString('ar-SA', { month: 'short', day: 'numeric' });
}

interface PrivateMessagesDrawerProps {
  slug: string;
  viewer: SerializableViewer;
  members: ChatMemberDTO[];
  privateMessages: PrivateMessageDTO[];
  activePeerId: number | null;
  primaryColor: string;
  isClassic?: boolean;
  hiddenPeerIds?: number[];
  onSelectPeer: (peerId: number) => void;
  onDismissPeer?: (peerId: number) => void;
  onMarkRead?: (peerId?: number) => void;
  onClose: () => void;
}

/**
 * Slide-over Private Conversations Inbox Drawer (Screenshots 4 style)
 */
export function PrivateMessagesDrawer({
  slug,
  viewer,
  members,
  privateMessages,
  activePeerId,
  isClassic = false,
  hiddenPeerIds = [],
  onSelectPeer,
  onDismissPeer,
  onMarkRead,
  onClose,
}: PrivateMessagesDrawerProps) {
  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members]
  );

  // Mark all read on inbox open if user inspects conversations
  const hiddenSet = useMemo(() => new Set(hiddenPeerIds), [hiddenPeerIds]);

  const conversations = useMemo(() => {
    const map = new Map<
      number,
      {
        peerId: number;
        nickname: string;
        avatarMediaId: string | null;
        nickColor: string;
        lastMessage: PrivateMessageDTO;
        unreadCount: number;
      }
    >();

    for (const pm of privateMessages) {
      const peerId = pm.fromMemberId === viewer.memberId ? pm.toMemberId : pm.fromMemberId;
      if (hiddenSet.has(peerId)) continue;
      const peer = memberMap.get(peerId);
      const isUnread = pm.toMemberId === viewer.memberId && !pm.isRead;
      const existing = map.get(peerId);
      if (!existing) {
        map.set(peerId, {
          peerId,
          nickname: peer?.decoratedNick || pm.peerNickname || `عضو #${peerId}`,
          avatarMediaId: peer?.avatarMediaId ?? pm.peerAvatarMediaId ?? null,
          nickColor: peer?.nickColor || '#38bdf8',
          lastMessage: pm,
          unreadCount: isUnread ? 1 : 0,
        });
      } else {
        if (pm.id > existing.lastMessage.id) {
          existing.lastMessage = pm;
        }
        if (isUnread) {
          existing.unreadCount += 1;
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.lastMessage.id - a.lastMessage.id
    );
  }, [hiddenSet, memberMap, privateMessages, viewer.memberId]);

  const touchStartXRef = useRef<number | null>(null);

  return (
    <div
      onClick={onClose}
      className="absolute inset-0 z-30 flex justify-end bg-black/45"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          touchStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const sx = touchStartXRef.current;
          const ex = e.changedTouches[0]?.clientX ?? null;
          touchStartXRef.current = null;
          if (sx !== null && ex !== null && Math.abs(ex - sx) > 75) {
            onClose();
          }
        }}
        data-testid="pm-inbox-drawer"
        className={`alsultan-drawer-enter flex h-full w-[86vw] max-w-md flex-col shadow-2xl border-r ${
          isClassic
            ? 'border-slate-300 bg-white text-slate-900'
            : 'border-white/15 bg-slate-900 text-white'
        }`}
      >
        <header className="flex items-center justify-between bg-[#111318] px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-extrabold">المحادثات الخاصة</h3>
            {conversations.some((c) => c.unreadCount > 0) && onMarkRead && (
              <button
                type="button"
                onClick={() => onMarkRead()}
                className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/30"
              >
                قراءة الكل
              </button>
            )}
          </div>
          <button
            type="button"
            aria-label="إغلاق المحادثات الخاصة"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-600 text-white hover:bg-rose-500"
            title="إغلاق"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/15">
          {conversations.length === 0 ? (
            <div
              className={`flex h-full flex-col items-center justify-center p-6 text-center text-xs ${
                isClassic ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              لا توجد محادثات خاصة حالياً — اضغط على أي عضو في الشات واختر «مراسلة خاصة».
            </div>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.peerId}
                onClick={() => {
                  onMarkRead?.(conv.peerId);
                  onSelectPeer(conv.peerId);
                }}
                className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 transition border-b ${
                  isClassic
                    ? conv.unreadCount > 0
                      ? 'border-amber-200 bg-amber-50/80 hover:bg-amber-100/60'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                    : conv.peerId === activePeerId
                      ? 'border-white/10 bg-slate-800/90'
                      : conv.unreadCount > 0
                        ? 'border-white/10 bg-amber-500/10 hover:bg-amber-500/15'
                        : 'border-white/10 hover:bg-slate-800/60'
                }`}
              >
                <div className="relative shrink-0">
                  {conv.avatarMediaId ? (
                    <img
                      src={`/api/t/${slug}/media/${conv.avatarMediaId}`}
                      alt={conv.nickname}
                      className="h-12 w-12 rounded-lg object-cover border border-black/10"
                    />
                  ) : (
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-lg text-sm font-extrabold text-white"
                      style={{ backgroundColor: conv.nickColor }}
                    >
                      {getAvatarInitial(conv.nickname)}
                    </div>
                  )}
                  {conv.unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-extrabold text-slate-950 shadow">
                      {conv.unreadCount}
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`truncate text-xs font-extrabold ${
                        isClassic ? 'text-slate-900' : 'text-white'
                      }`}
                    >
                      {conv.nickname}
                    </span>
                    <span className="shrink-0 text-[10px] text-slate-400">
                      #{conv.peerId}
                    </span>
                  </div>
                  <p
                    className={`mt-0.5 truncate text-xs ${
                      isClassic ? 'text-slate-600' : 'text-slate-300'
                    }`}
                  >
                    {conv.lastMessage.content}
                  </p>
                </div>

                {onDismissPeer && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onMarkRead?.(conv.peerId);
                      onDismissPeer(conv.peerId);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-rose-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-rose-500"
                    title="حذف المحادثة من القائمة"
                  >
                    <span>حذف</span>
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface PrivateChatDockedWindowProps {
  slug: string;
  viewer: SerializableViewer;
  peerId: number;
  peerMember: ChatMemberDTO | null;
  privateMessages: PrivateMessageDTO[];
  primaryColor: string;
  isClassic?: boolean;
  smileys?: SmileyDTO[];
  onClose: () => void;
  onStartCall: (target: ChatMemberDTO, mode: 'audio' | 'video') => void;
  onStartWatchParty?: (peerId: number, peerName: string) => void;
  onMemberClick?: (memberId: number) => void;
  onMarkRead: (peerId: number) => void;
  onPmSent: () => Promise<void>;
}

/**
 * Split-Top Floating Private Chat Panel (Screenshot 5 style)
 * Sits cleanly above the live room feed so the user can watch both at once!
 */
export function PrivateChatDockedWindow({
  slug,
  viewer,
  peerId,
  peerMember,
  privateMessages,
  primaryColor,
  isClassic = false,
  smileys = [],
  onClose,
  onStartCall,
  onStartWatchParty,
  onMemberClick,
  onMarkRead,
  onPmSent,
}: PrivateChatDockedWindowProps) {
  const [text, setText] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const thread = useMemo(
    () =>
      privateMessages.filter(
        (pm) =>
          (pm.fromMemberId === viewer.memberId && pm.toMemberId === peerId) ||
          (pm.fromMemberId === peerId && pm.toMemberId === viewer.memberId)
      ),
    [peerId, privateMessages, viewer.memberId]
  );

  const hasUnreadInThread = useMemo(
    () => thread.some((pm) => pm.fromMemberId === peerId && !pm.isRead),
    [peerId, thread]
  );

  // Immediately clear unread count on open AND whenever a new incoming PM arrives in this open window
  useEffect(() => {
    onMarkRead(peerId);
  }, [peerId, onMarkRead]);

  useEffect(() => {
    if (hasUnreadInThread) {
      onMarkRead(peerId);
    }
  }, [hasUnreadInThread, peerId, onMarkRead]);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [thread.length]);

  const fallbackMeta = useMemo(() => {
    const sample = thread.find((pm) => pm.peerNickname || pm.peerAvatarMediaId);
    return {
      nickname: peerMember?.decoratedNick || sample?.peerNickname || `عضو #${peerId}`,
      avatarMediaId: peerMember?.avatarMediaId ?? sample?.peerAvatarMediaId ?? null,
      nickColor: peerMember?.nickColor || '#38bdf8',
    };
  }, [peerId, peerMember, thread]);

  const canForcePm =
    viewer.platformRole === 'super_admin' ||
    hasPermission(
      {
        memberId: viewer.memberId,
        rankWeight: viewer.rankWeight,
        permissionsMask: viewer.permissionsMask,
        platformRole: viewer.platformRole,
      },
      'FORCE_PM'
    );

  async function sendPm(
    content: string,
    kind: 'text' | 'image' = 'text',
    mediaId?: string,
    rawDraft?: string
  ) {
    setErrorMsg(null);
    setSending(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/pm`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          toMemberId: peerId,
          kind,
          content,
          mediaId: mediaId ?? null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر إرسال الرسالة الخاصة');
        return;
      }
      if (kind === 'text') {
        setText((prev) => (prev === (rawDraft ?? prev) ? '' : prev));
      }
      setShowEmoji(false);
      await onPmSent();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إرسال الرسالة الخاصة');
    } finally {
      setSending(false);
    }
  }

  async function handleImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || sending) return;
    setErrorMsg(null);
    setSending(true);
    try {
      const uploaded = await uploadTenantMediaClient(slug, 'chat', file);
      await sendPm('📷 صورة خاصة', 'image', uploaded.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل رفع الصورة');
      setSending(false);
    }
  }

  return (
    <section
      data-testid="pm-docked-window"
      className={`shrink-0 flex flex-col border-b-2 shadow-xl transition-all ${
        expanded ? 'h-full flex-1' : 'h-[48%] min-h-[240px] max-h-[420px]'
      } ${
        isClassic
          ? 'border-slate-900 bg-white text-slate-900'
          : 'border-amber-500/40 bg-slate-900 text-white'
      }`}
    >
      {/* Classic Dark Header Bar (Screenshot 5 style) */}
      <header className="shrink-0 flex items-center justify-between gap-2 bg-[#111318] px-2.5 py-1.5 text-white">
        <div className="flex items-center gap-2 min-w-0">
          {peerMember && onMemberClick && (
            <button
              type="button"
              onClick={() => onMemberClick(peerMember.id)}
              className="rounded-lg bg-white/10 p-1.5 text-slate-200 hover:bg-white/20"
              title="ملف العضو"
            >
              <User className="h-3.5 w-3.5" />
            </button>
          )}
          {fallbackMeta.avatarMediaId ? (
            <img
              src={`/api/t/${slug}/media/${fallbackMeta.avatarMediaId}`}
              alt={fallbackMeta.nickname}
              className="h-7 w-7 shrink-0 rounded-lg object-cover border border-white/20"
            />
          ) : (
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold text-white"
              style={{ backgroundColor: fallbackMeta.nickColor }}
            >
              {getAvatarInitial(fallbackMeta.nickname)}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-xs font-extrabold text-white">
              {fallbackMeta.nickname}
            </p>
            {peerMember?.pmDisabled && (
              <p className="flex items-center gap-1 text-[10px] text-amber-300">
                <ShieldAlert className="h-2.5 w-2.5" />
                {canForcePm ? 'تجاوز إداري مفعل' : 'الخاص مغلق'}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!viewer.isGuest && onStartWatchParty && (
            <button
              type="button"
              onClick={() => onStartWatchParty(peerId, fallbackMeta.nickname)}
              className="flex h-7 items-center gap-1 rounded-md bg-amber-500 px-2 text-[10px] font-extrabold text-slate-950 hover:bg-amber-400"
              title="جلسة مشاهدة واستماع مشتركة معاً"
            >
              <Tv className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">مشاهدة معاً</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-md bg-sky-500 text-white hover:bg-sky-400"
            title={expanded ? 'تصغير النافذة' : 'تكبير النافذة'}
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md bg-rose-600 text-white hover:bg-rose-500"
            title="إغلاق الخاص"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Compact Message Stream */}
      <div
        ref={listRef}
        className={`flex-1 overflow-y-auto divide-y ${
          isClassic ? 'divide-slate-200 bg-white' : 'divide-white/5 bg-slate-950/60'
        }`}
      >
        {thread.length === 0 ? (
          <p
            className={`py-8 text-center text-xs ${
              isClassic ? 'text-slate-500' : 'text-slate-400'
            }`}
          >
            لا توجد رسائل خاصة بعد — ابدأ المحادثة مع {fallbackMeta.nickname}
          </p>
        ) : (
          thread.map((pm) => {
            const mine = pm.fromMemberId === viewer.memberId;
            const senderName = mine ? viewer.decoratedNick : fallbackMeta.nickname;
            const senderAvatar = mine ? viewer.avatarMediaId : fallbackMeta.avatarMediaId;
            const senderColor = mine ? viewer.nickColor : fallbackMeta.nickColor;

            return (
              <div
                key={pm.id}
                className={`flex items-start gap-2.5 px-3 py-2 ${
                  isClassic
                    ? mine
                      ? 'bg-white'
                      : 'bg-slate-50'
                    : mine
                      ? 'bg-amber-500/5'
                      : 'bg-slate-900/60'
                }`}
              >
                {senderAvatar ? (
                  <img
                    src={`/api/t/${slug}/media/${senderAvatar}`}
                    alt={senderName}
                    className="h-9 w-9 shrink-0 rounded-lg object-cover border border-black/10"
                  />
                ) : (
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold text-white"
                    style={{ backgroundColor: senderColor || '#38bdf8' }}
                  >
                    {getAvatarInitial(senderName)}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`truncate text-xs font-extrabold ${
                        isClassic ? 'text-slate-900' : 'text-white'
                      }`}
                    >
                      {senderName}
                    </span>
                    <span className="shrink-0 text-[10px] text-slate-400">
                      {formatRelMin(pm.createdAt)}
                    </span>
                  </div>
                  {pm.isForcedOverride && (
                    <span className="block text-[10px] font-bold text-amber-500">
                      [مراسلة إدارية إلزامية]
                    </span>
                  )}
                  <p
                    className={`mt-0.5 whitespace-pre-wrap break-words text-xs sm:text-sm ${
                      isClassic ? 'text-slate-800' : 'text-slate-200'
                    }`}
                  >
                    <SmileyText text={pm.content} smileys={smileys} sizeClass="h-6 w-6" />
                  </p>
                  {pm.mediaId && (
                    <img
                      src={`/api/t/${slug}/media/${pm.mediaId}`}
                      alt="صورة خاصة"
                      className="mt-1.5 max-h-40 rounded-lg border border-black/10 object-contain"
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {errorMsg && (
        <div className="mx-2 my-1 rounded-lg border border-rose-500/40 bg-rose-950/80 px-2.5 py-1 text-[11px] text-rose-200">
          {errorMsg}
        </div>
      )}

      {showEmoji && (
        <div className="px-2 pt-2">
          <SmileyPickerPanel
            smileys={smileys}
            isClassic={isClassic}
            onInsert={(token) => setText((prev) => `${prev}${token}`)}
          />
        </div>
      )}

      {/* Classic Bottom PM Composer with Green Call Button (Screenshot 5 style) */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!sending && text.trim()) void sendPm(text.trim(), 'text', undefined, text);
        }}
        className={`shrink-0 flex items-center gap-1.5 border-t px-2 py-1.5 ${
          isClassic
            ? 'border-slate-300 bg-slate-100'
            : 'border-white/10 bg-slate-900'
        }`}
      >
        {peerMember && (
          <>
            <button
              type="button"
              onClick={() => onStartCall(peerMember, 'audio')}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 shadow-sm"
              title="اتصال صوتي"
            >
              <Phone className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onStartCall(peerMember, 'video')}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm"
              title="مكالمة فيديو"
            >
              <Video className="h-4 w-4" />
            </button>
          </>
        )}

        <button
          type="button"
          disabled={sending}
          onClick={() => fileRef.current?.click()}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
            isClassic
              ? 'border-slate-300 bg-[#111318] text-white hover:bg-slate-800'
              : 'border-white/10 bg-slate-950 text-slate-300 hover:text-white'
          }`}
          title="إرسال صورة"
        >
          <ImagePlus className="h-4 w-4" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={handleImagePick}
          className="hidden"
        />

        <button
          type="button"
          onClick={() => setShowEmoji((v) => !v)}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
            isClassic
              ? 'border-amber-300 bg-amber-100 text-amber-600 hover:bg-amber-200'
              : 'border-white/10 bg-slate-950 text-amber-300 hover:text-amber-200'
          }`}
          title="إيموجي"
        >
          <Smile className="h-4 w-4" />
        </button>

        <input
          type="text"
          maxLength={4000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="اكتب رسالتك هنا"
          className={`flex-1 min-w-0 rounded-lg border px-3 py-2 text-xs focus:outline-none ${
            isClassic
              ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-400'
              : 'border-white/10 bg-slate-950 text-white placeholder:text-slate-500'
          }`}
        />

        <button
          type="submit"
          disabled={sending || text.trim().length === 0}
          className="flex h-9 shrink-0 items-center justify-center rounded-lg px-3 text-xs font-bold text-white disabled:opacity-50"
          style={{ backgroundColor: isClassic ? '#111318' : primaryColor }}
          title="إرسال"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
