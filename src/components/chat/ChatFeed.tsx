'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Crown,
  Gift,
  Headphones,
  Megaphone,
  Reply,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import type {
  ChatMemberDTO,
  ChatMessageDTO,
  SerializableViewer,
} from './types';

interface ChatFeedProps {
  slug: string;
  chatTitle?: string;
  chatLogoMediaId?: string | null;
  primaryColor?: string;
  tenantWelcomeMessage?: string | null;
  roomWelcomeMessage?: string | null;
  viewer: SerializableViewer;
  messages: ChatMessageDTO[];
  onlineMembers: ChatMemberDTO[];
  onReplyMessage: (msg: ChatMessageDTO) => void;
  onReactMessage: (messageId: number, emoji: string) => Promise<void>;
  onDeleteMessage: (messageId: number) => Promise<void>;
  onMemberClick: (memberId: number) => void;
}

const QUICK_REACTIONS = ['❤️', '😂', '👑', '🔥', '👏', '🌹'];

function parsePresenceContent(content: string): {
  isPresence: boolean;
  prefix: string;
  roomBadge: string | null;
} {
  const joinPrefix = 'هذا المستخدم قد دخل ';
  if (content.startsWith(joinPrefix)) {
    return {
      isPresence: true,
      prefix: 'هذا المستخدم قد دخل',
      roomBadge: content.slice(joinPrefix.length).trim() || null,
    };
  }
  const movePrefix = 'هذا المستخدم انتقل إلى ';
  if (content.startsWith(movePrefix)) {
    return {
      isPresence: true,
      prefix: 'هذا المستخدم انتقل إلى',
      roomBadge: content.slice(movePrefix.length).trim() || null,
    };
  }
  if (content.startsWith('( هذا المستخدم ') || content.startsWith('هذا المستخدم ')) {
    return { isPresence: true, prefix: content, roomBadge: null };
  }
  return { isPresence: false, prefix: content, roomBadge: null };
}

export function ChatFeed({
  slug,
  chatTitle,
  chatLogoMediaId,
  primaryColor = '#d97706',
  tenantWelcomeMessage,
  roomWelcomeMessage,
  viewer,
  messages,
  onlineMembers,
  onReplyMessage,
  onReactMessage,
  onDeleteMessage,
  onMemberClick,
}: ChatFeedProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [lightboxMediaId, setLightboxMediaId] = useState<string | null>(null);

  const memberMap = new Map(onlineMembers.map((m) => [m.id, m]));
  const messageMap = new Map(messages.map((m) => [m.id, m]));

  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const canDeleteAny = hasPermission(viewerActor, 'DELETE_MESSAGES');

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isNearBottom) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, isNearBottom]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsNearBottom(distance < 90);
  }

  function scrollToBottom() {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setIsNearBottom(true);
  }

  const viewerFirstJoinIndex = messages.findIndex(
    (m) =>
      m.kind === 'system' &&
      m.senderMemberId === viewer.memberId &&
      m.content.startsWith('هذا المستخدم قد دخل ')
  );

  const welcomeBannerText = roomWelcomeMessage?.trim() || tenantWelcomeMessage?.trim() || null;
  const secondaryWelcomeText =
    roomWelcomeMessage?.trim() &&
    tenantWelcomeMessage?.trim() &&
    roomWelcomeMessage.trim() !== tenantWelcomeMessage.trim()
      ? tenantWelcomeMessage.trim()
      : null;

  const renderWelcomeCards = () => {
    if (!welcomeBannerText) return null;
    return (
      <div
        key="local-welcome-cards"
        data-testid="room-welcome-banner"
        className="space-y-2"
      >
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/25 bg-slate-900/80 px-3.5 py-2.5">
          {chatLogoMediaId ? (
            <img
              src={`/api/t/${slug}/media/${chatLogoMediaId}`}
              alt={chatTitle || 'الترحيب'}
              className="h-9 w-9 shrink-0 rounded-xl object-cover border border-amber-400/40"
            />
          ) : (
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold text-white"
              style={{ backgroundColor: primaryColor }}
            >
              {(chatTitle || 'ت').slice(0, 1)}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs md:text-sm font-extrabold text-rose-400">
              {chatTitle || 'الترحيب'}
            </div>
            <p className="mt-0.5 text-xs md:text-sm leading-relaxed text-slate-200">
              {welcomeBannerText}
            </p>
          </div>
        </div>
        {secondaryWelcomeText && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-white/10 bg-slate-900/65 px-3.5 py-2">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold text-white"
              style={{ backgroundColor: primaryColor }}
            >
              ت
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-extrabold text-amber-300">الترحيب</div>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                {secondaryWelcomeText}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="chat-feed"
        className="flex-1 overflow-y-auto px-3 md:px-5 py-3 space-y-2.5"
      >
        {viewerFirstJoinIndex === -1 && renderWelcomeCards()}
        {messages.length === 0 ? (
          !welcomeBannerText ? (
            <div className="flex h-full items-center justify-center text-center text-sm text-slate-400">
              لا توجد رسائل بعد في هذه الغرفة — ابدأ المحادثة الآن!
            </div>
          ) : null
        ) : (
          messages.map((msg, idx) => {
            const afterSelfJoinWelcome =
              idx === viewerFirstJoinIndex ? renderWelcomeCards() : null;

            if (msg.kind === 'system') {
              const presence = parsePresenceContent(msg.content);
              if (presence.isPresence) {
                const sender = memberMap.get(msg.senderMemberId);
                return (
                  <React.Fragment key={msg.id}>
                    <div
                      data-testid={`message-${msg.id}`}
                      className="flex items-center gap-2.5 rounded-2xl border border-white/5 bg-slate-900/55 px-3.5 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => onMemberClick(msg.senderMemberId)}
                        className="shrink-0 focus:outline-none"
                      >
                        {sender?.avatarMediaId ? (
                          <img
                            src={`/api/t/${slug}/media/${sender.avatarMediaId}`}
                            alt={msg.senderNickSnapshot}
                            className="h-9 w-9 rounded-xl object-cover border border-white/15"
                          />
                        ) : (
                          <div
                            className="flex h-9 w-9 items-center justify-center rounded-xl text-xs font-extrabold text-white"
                            style={{
                              backgroundColor: msg.senderColorSnapshot || '#38bdf8',
                            }}
                          >
                            {msg.senderNickSnapshot.slice(0, 1)}
                          </div>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onMemberClick(msg.senderMemberId)}
                            className="text-xs md:text-sm font-extrabold hover:underline truncate"
                            style={{ color: msg.senderColorSnapshot || '#f8fafc' }}
                          >
                            {msg.senderNickSnapshot}
                          </button>
                          <span className="mr-auto text-[10px] text-slate-500">
                            {new Date(msg.createdAt).toLocaleTimeString('ar-SA', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
                          <span>{presence.prefix}</span>
                          {presence.roomBadge && (
                            <span className="inline-flex items-center rounded-md bg-slate-950 border border-white/15 px-2 py-0.5 text-[11px] font-bold text-white">
                              {presence.roomBadge}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {afterSelfJoinWelcome}
                  </React.Fragment>
                );
              }

              return (
                <div
                  key={msg.id}
                  className="mx-auto max-w-xl rounded-xl border border-white/10 bg-slate-900/70 px-4 py-1.5 text-center text-xs text-slate-300"
                >
                  {msg.content}
                </div>
              );
            }

            if (msg.kind === 'announcement') {
              return (
                <div
                  key={msg.id}
                  className="rounded-2xl border border-amber-400/40 bg-gradient-to-l from-amber-500/20 to-indigo-500/15 px-4 py-3 text-sm text-amber-100 shadow-lg"
                >
                  <div className="mb-1 flex items-center gap-2 text-xs font-bold text-amber-300">
                    <Megaphone className="h-4 w-4" />
                    <span>إعلان عام من {msg.senderNickSnapshot}</span>
                  </div>
                  <p className="leading-relaxed">{msg.content}</p>
                </div>
              );
            }

            if (msg.kind === 'gift') {
              return (
                <div
                  key={msg.id}
                  className="rounded-2xl border border-pink-400/35 bg-gradient-to-l from-pink-500/15 to-amber-500/10 px-4 py-2.5 text-xs md:text-sm text-pink-100 shadow"
                >
                  <span className="inline-flex items-center gap-1.5 font-bold text-pink-300">
                    <Gift className="h-4 w-4" />
                    {msg.content}
                  </span>
                </div>
              );
            }

            const sender = memberMap.get(msg.senderMemberId);
            const replyTarget = msg.replyToMessageId
              ? messageMap.get(msg.replyToMessageId)
              : undefined;
            const isMine = msg.senderMemberId === viewer.memberId;
            const canDelete = isMine || canDeleteAny;

            return (
              <article
                key={msg.id}
                data-testid={`message-${msg.id}`}
                className={`group rounded-2xl border px-3.5 py-2.5 transition ${
                  sender?.isFeaturedVip
                    ? 'border-amber-400/35 bg-amber-500/5 shadow-[0_0_15px_-5px_rgba(245,158,11,0.35)]'
                    : 'border-white/5 bg-slate-900/65 hover:border-white/15'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    onClick={() => onMemberClick(msg.senderMemberId)}
                    className="shrink-0 focus:outline-none"
                  >
                    {sender?.avatarMediaId ? (
                      <img
                        src={`/api/t/${slug}/media/${sender.avatarMediaId}`}
                        alt={msg.senderNickSnapshot}
                        className={`h-9 w-9 rounded-full object-cover border ${
                          sender.isFeaturedVip
                            ? 'border-amber-400 ring-2 ring-amber-400/40'
                            : 'border-white/15'
                        }`}
                      />
                    ) : (
                      <div
                        className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-extrabold text-white"
                        style={{
                          backgroundColor: msg.senderColorSnapshot || '#38bdf8',
                        }}
                      >
                        {msg.senderNickSnapshot.slice(0, 1)}
                      </div>
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onMemberClick(msg.senderMemberId)}
                        className="text-xs md:text-sm font-extrabold hover:underline"
                        style={{ color: msg.senderColorSnapshot || '#ffffff' }}
                      >
                        {msg.senderNickSnapshot}
                      </button>

                      {msg.platformBadge === 'super_admin' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                          <Crown className="h-3 w-3" />
                          المدير الأعلى للمنصة
                        </span>
                      ) : msg.platformBadge === 'support' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/50 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-300">
                          <Headphones className="h-3 w-3" />
                          دعم فني المنصة
                        </span>
                      ) : msg.senderRankSnapshot ? (
                        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300">
                          {msg.senderRankSnapshot}
                        </span>
                      ) : null}

                      <span className="mr-auto text-[10px] text-slate-500">
                        {new Date(msg.createdAt).toLocaleTimeString('ar-SA', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {replyTarget && (
                      <div className="mt-1 rounded-lg border-r-2 border-amber-400 bg-slate-950/60 px-2.5 py-1 text-[11px] text-slate-300">
                        <span className="font-bold text-amber-300">
                          رداً على {replyTarget.senderNickSnapshot}:{' '}
                        </span>
                        <span className="line-clamp-1">{replyTarget.content}</span>
                      </div>
                    )}

                    {msg.content && (
                      <p
                        className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed"
                        style={{
                          color: sender?.msgColor || '#e2e8f0',
                          backgroundColor: sender?.msgBg || undefined,
                          padding: sender?.msgBg ? '0.25rem 0.5rem' : undefined,
                          borderRadius: sender?.msgBg ? '0.5rem' : undefined,
                        }}
                      >
                        {msg.content}
                      </p>
                    )}

                    {msg.mediaId && (
                      <button
                        type="button"
                        onClick={() => setLightboxMediaId(msg.mediaId)}
                        className="mt-2 block overflow-hidden rounded-xl border border-white/10 hover:border-amber-400/50 transition"
                      >
                        <img
                          src={`/api/t/${slug}/media/${msg.mediaId}`}
                          alt="صورة مرفقة"
                          className="max-h-64 max-w-full object-contain bg-black/30"
                        />
                      </button>
                    )}

                    {/* Reactions & Actions */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {msg.reactionsJson &&
                        Object.entries(msg.reactionsJson).map(([emoji, users]) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => onReactMessage(msg.id, emoji)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition ${
                              users.includes(viewer.memberId)
                                ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                                : 'border-white/10 bg-slate-950/50 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            <span>{emoji}</span>
                            <span>{users.length}</span>
                          </button>
                        ))}

                      <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 transition">
                        {QUICK_REACTIONS.slice(0, 3).map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => onReactMessage(msg.id, em)}
                            className="rounded-md px-1 py-0.5 text-xs hover:bg-white/10"
                            title={`تفاعل ${em}`}
                          >
                            {em}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => onReplyMessage(msg)}
                          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-white/10 hover:text-white"
                          title="رد"
                        >
                          <Reply className="h-3 w-3" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => onDeleteMessage(msg.id)}
                            className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-rose-400 hover:bg-rose-500/20"
                            title="حذف الرسالة"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {!isNearBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-3 left-4 inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-slate-900/95 px-3.5 py-1.5 text-xs font-bold text-amber-300 shadow-lg hover:bg-slate-800"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          <span>الرسائل الجديدة</span>
        </button>
      )}

      {lightboxMediaId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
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

      {/* Keep SmilePlus imported for consistency if needed */}
      <span className="hidden" aria-hidden="true">
        <SmilePlus />
      </span>
    </div>
  );
}
