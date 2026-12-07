'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Check,
  Crown,
  DoorOpen,
  Gift,
  Headphones,
  Image as ImageIcon,
  Megaphone,
  Pencil,
  Reply,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react';
import { resolveChatFontCss } from '@/lib/chat-fonts';
import { getNickGradientClass } from '@/lib/name-gradients';
import { hasPermission } from '@/lib/permissions';
import { SmileyText } from './SmileyText';
import type {
  ChatMemberDTO,
  ChatMessageDTO,
  ChatRoomDTO,
  SerializableViewer,
  SmileyDTO,
} from './types';

interface ChatFeedProps {
  slug: string;
  chatTitle?: string;
  chatLogoMediaId?: string | null;
  primaryColor?: string;
  isClassic?: boolean;
  isKhaleej?: boolean;
  isRoomless?: boolean;
  tapToRevealMedia?: boolean;
  viewerFontSize?: number;
  viewerFontFamily?: string;
  smileys?: SmileyDTO[];
  rooms?: ChatRoomDTO[];
  tenantWelcomeMessage?: string | null;
  roomWelcomeMessage?: string | null;
  showGlobalWelcome?: boolean;
  viewer: SerializableViewer;
  messages: ChatMessageDTO[];
  onlineMembers: ChatMemberDTO[];
  onReplyMessage: (msg: ChatMessageDTO) => void;
  onReactMessage: (messageId: number, emoji: string) => Promise<void>;
  onEditMessage?: (messageId: number, content: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteMessage: (messageId: number) => Promise<void>;
  onMemberClick: (memberId: number) => void;
  onJoinRoom?: (roomId: number) => void;
  onOpenRoomsList?: () => void;
}

const QUICK_REACTIONS = ['❤️', '😂', '👑', '🔥', '👏', '🌹'];

function readableOnLight(color?: string | null, fallback = '#111827'): string {
  if (!color || !color.startsWith('#') || color.length !== 7) return fallback;
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return fallback;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.72 ? fallback : color;
}

function formatRelMin(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 60) return `${diffMin}د`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}س`;
  return new Date(iso).toLocaleTimeString('ar-SA', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parsePresenceContent(content: string): {
  isPresence: boolean;
  isRoyal: boolean;
  prefix: string;
  roomBadge: string | null;
} {
  const royalPrefix = '👑✨ دخول ملكي — هذا المستخدم قد دخل ';
  if (content.startsWith(royalPrefix)) {
    return {
      isPresence: true,
      isRoyal: true,
      prefix: '👑✨ دخول ملكي — شرّفنا بدخول',
      roomBadge: content.slice(royalPrefix.length).trim() || null,
    };
  }
  const joinPrefix = 'هذا المستخدم قد دخل ';
  if (content.startsWith(joinPrefix)) {
    return {
      isPresence: true,
      isRoyal: false,
      prefix: 'هذا المستخدم قد دخل',
      roomBadge: content.slice(joinPrefix.length).trim() || null,
    };
  }
  const movePrefix = 'هذا المستخدم انتقل إلى ';
  if (content.startsWith(movePrefix)) {
    return {
      isPresence: true,
      isRoyal: false,
      prefix: 'هذا المستخدم انتقل إلى',
      roomBadge: content.slice(movePrefix.length).trim() || null,
    };
  }
  if (content.startsWith('( هذا المستخدم ') || content.startsWith('هذا المستخدم ')) {
    return { isPresence: true, isRoyal: false, prefix: content, roomBadge: null };
  }
  return { isPresence: false, isRoyal: false, prefix: content, roomBadge: null };
}

function safeAvatarInitial(name?: string | null): string {
  const raw = (name ?? '').trim();
  if (!raw) return 'م';
  const stripped = raw.replace(/^[\p{Extended_Pictographic}\p{Emoji_Component}\s]+/u, '').trim();
  const chars = Array.from(stripped || raw);
  return chars[0] || 'م';
}

function hexToRowTint(hex: string | null | undefined, alpha = 0.06): string | undefined {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function ChatFeed({
  slug,
  chatTitle,
  chatLogoMediaId,
  primaryColor = '#d97706',
  isClassic = false,
  isKhaleej = false,
  isRoomless = false,
  tapToRevealMedia = false,
  viewerFontSize = 14,
  viewerFontFamily = 'cairo',
  smileys = [],
  rooms = [],
  tenantWelcomeMessage,
  roomWelcomeMessage,
  showGlobalWelcome = true,
  viewer,
  messages,
  onlineMembers,
  onReplyMessage,
  onReactMessage,
  onEditMessage,
  onDeleteMessage,
  onMemberClick,
  onJoinRoom,
  onOpenRoomsList,
}: ChatFeedProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [lightboxMediaId, setLightboxMediaId] = useState<string | null>(null);
  const [revealedMediaIds, setRevealedMediaIds] = useState<Record<number, boolean>>({});
  const [editingMsgId, setEditingMsgId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const isLight = isClassic || isKhaleej;

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 10_000);
    return () => window.clearInterval(t);
  }, []);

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

  let viewerLatestJoinIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (
      m.kind === 'system' &&
      m.senderMemberId === viewer.memberId &&
      (m.content.startsWith('هذا المستخدم قد دخل ') ||
        m.content.startsWith('👑✨ دخول ملكي — هذا المستخدم قد دخل ') ||
        m.content.startsWith('هذا المستخدم انتقل إلى ') ||
        m.content.startsWith('👑✨ دخول ملكي — هذا المستخدم انتقل إلى '))
    ) {
      viewerLatestJoinIndex = i;
      break;
    }
  }

  const latestJoinMsg =
    viewerLatestJoinIndex !== -1 ? messages[viewerLatestJoinIndex] : null;
  const isRoomSwitchEntry =
    !showGlobalWelcome ||
    Boolean(
      latestJoinMsg &&
        (latestJoinMsg.content.startsWith('هذا المستخدم انتقل إلى ') ||
          latestJoinMsg.content.startsWith('👑✨ دخول ملكي — هذا المستخدم انتقل إلى '))
    );

  // On initial login into the chat, display room + global chat welcome.
  // On subsequent room switches, show ONLY the new room's welcome (never repeat global chat welcome).
  const welcomeBannerText = isRoomSwitchEntry
    ? roomWelcomeMessage?.trim() || null
    : roomWelcomeMessage?.trim() || tenantWelcomeMessage?.trim() || null;
  const secondaryWelcomeText =
    !isRoomSwitchEntry &&
    roomWelcomeMessage?.trim() &&
    tenantWelcomeMessage?.trim() &&
    roomWelcomeMessage.trim() !== tenantWelcomeMessage.trim()
      ? tenantWelcomeMessage.trim()
      : null;

  const renderWelcomeCards = () => {
    if (!welcomeBannerText || isRoomless) return null;
    if (isLight) {
      return (
        <div
          key="local-welcome-cards"
          data-testid="room-welcome-banner"
          className="divide-y divide-sky-200/80 bg-[#eef5ff]"
        >
          <div className="flex items-start gap-2.5 px-3 py-2.5">
            {chatLogoMediaId ? (
              <img
                src={`/api/t/${slug}/media/${chatLogoMediaId}`}
                alt={chatTitle || 'الترحيب'}
                className="h-10 w-10 shrink-0 rounded-lg object-cover border border-slate-300 bg-white"
              />
            ) : (
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold text-white"
                style={{ backgroundColor: '#111318' }}
              >
                {(chatTitle || 'ت').slice(0, 1)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs md:text-sm font-extrabold text-rose-600">
                  {chatTitle || 'الترحيب'}
                </span>
                <span className="text-[10px] font-semibold text-slate-400">0د</span>
              </div>
              <p className="mt-0.5 text-xs md:text-sm font-bold leading-relaxed text-slate-900">
                {welcomeBannerText}
              </p>
            </div>
          </div>
          {secondaryWelcomeText && (
            <div className="flex items-start gap-2.5 px-3 py-2">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#111318] text-xs font-extrabold text-white">
                ت
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold text-rose-600">الترحيب</div>
                <p className="mt-0.5 text-xs font-bold leading-relaxed text-slate-800">
                  {secondaryWelcomeText}
                </p>
              </div>
            </div>
          )}
        </div>
      );
    }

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
    <div
      className={`relative flex-1 min-h-0 flex flex-col ${
        isKhaleej ? 'bg-[#f4f6f9]' : isClassic ? 'bg-white' : ''
      }`}
    >
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="chat-feed"
          className={
            isLight
              ? `flex-1 overflow-y-auto ${
                  isKhaleej ? 'bg-[#f4f6f9]' : 'bg-white'
                } text-slate-900 divide-y divide-slate-200/75 px-0 py-0`
              : 'flex-1 overflow-y-auto px-2.5 md:px-4 py-2 space-y-1'
          }
      >
        {isRoomless ? (
          <div
            data-testid="roomless-feed-banner"
            className="flex h-full flex-col items-center justify-center p-6 text-center"
          >
            <div
              className={`max-w-sm rounded-3xl border p-6 shadow-sm space-y-3 ${
                isLight
                  ? 'border-slate-200 bg-white text-slate-800'
                  : 'border-white/10 bg-slate-900/80 text-slate-200'
              }`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
                <DoorOpen className="h-6 w-6" />
              </div>
              <h3 className={`text-sm font-extrabold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                أنت خارج الغرف حالياً
              </h3>
              <p className={`text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                يمكنك تصفح الحائط، المحادثات الخاصة، وقائمة المتواجدين بكل حرية، أو الدخول لأي غرفة للعودة للدردشة العامة.
              </p>
              {onOpenRoomsList && (
                <button
                  type="button"
                  data-testid="roomless-pick-room-btn"
                  onClick={onOpenRoomsList}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition"
                >
                  <DoorOpen className="h-4 w-4" />
                  <span>اختيار غرفة للدخول</span>
                </button>
              )}
            </div>
          </div>
        ) : messages.length === 0 ? (
          !welcomeBannerText ? (
            <div
              className={`flex h-full items-center justify-center text-center text-sm ${
                isLight ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              لا توجد رسائل بعد في هذه الغرفة — ابدأ المحادثة الآن!
            </div>
          ) : null
        ) : (
          messages.map((msg, idx) => {
            const afterSelfJoinWelcome =
              idx === viewerLatestJoinIndex ? renderWelcomeCards() : null;

            if (msg.kind === 'system') {
              const presence = parsePresenceContent(msg.content);
              if (presence.isPresence) {
                const sender = memberMap.get(msg.senderMemberId);
                const meta = (msg.metadataJson ?? {}) as {
                  targetRoomId?: number | null;
                  targetRoomName?: string | null;
                };
                const targetRoomId =
                  typeof meta.targetRoomId === 'number' && meta.targetRoomId > 0
                    ? meta.targetRoomId
                    : presence.roomBadge
                      ? rooms.find((r) => r.name === presence.roomBadge)?.id ?? null
                      : null;
                const presenceGradClass = getNickGradientClass(sender?.nickGradient);
                return (
                  <React.Fragment key={msg.id}>
                    <div
                      data-testid={`message-${msg.id}`}
                      className={
                        presence.isRoyal
                          ? isLight
                            ? 'flex items-center gap-2.5 border-y border-amber-400 bg-gradient-to-l from-amber-100 via-yellow-50 to-amber-100 px-3 py-2 shadow-sm'
                            : 'flex items-center gap-2.5 rounded-2xl border border-amber-400/60 bg-gradient-to-l from-amber-500/25 via-yellow-500/15 to-amber-500/20 px-3.5 py-2 shadow-[0_0_20px_-6px_rgba(245,158,11,0.65)]'
                          : isLight
                            ? 'flex items-center gap-2.5 bg-[#fff9f0] px-3 py-1.5'
                            : 'flex items-center gap-2.5 rounded-2xl border border-white/5 bg-slate-900/55 px-3.5 py-2'
                      }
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
                            className={
                              isLight
                                ? 'h-10 w-10 rounded-lg object-cover border border-slate-300 bg-white'
                                : 'h-9 w-9 rounded-xl object-cover border border-white/15'
                            }
                          />
                        ) : (
                          <div
                            className={`flex items-center justify-center font-extrabold text-white ${
                              isLight
                                ? 'h-10 w-10 rounded-lg text-sm'
                                : 'h-9 w-9 rounded-xl text-xs'
                            }`}
                            style={{
                              backgroundColor: isLight
                                ? readableOnLight(msg.senderColorSnapshot, '#111318')
                                : msg.senderColorSnapshot || '#38bdf8',
                            }}
                          >
                            {safeAvatarInitial(msg.senderNickSnapshot)}
                          </div>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {sender?.activeNameGiftSrc && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={sender.activeNameGiftSrc}
                              alt={sender.activeNameGiftName || 'هدية'}
                              className="h-7 w-7 shrink-0 object-contain drop-shadow-sm"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => onMemberClick(msg.senderMemberId)}
                            className={`text-xs md:text-sm font-extrabold hover:underline truncate ${presenceGradClass}`}
                            style={
                              presenceGradClass
                                ? undefined
                                : {
                                    color: isLight
                                      ? readableOnLight(msg.senderColorSnapshot, '#111827')
                                      : msg.senderColorSnapshot || '#f8fafc',
                                  }
                            }
                          >
                            {sender?.bannerMediaId ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={`/api/t/${slug}/media/${sender.bannerMediaId}`}
                                alt={msg.senderNickSnapshot}
                                className="h-8 max-w-[200px] object-contain"
                              />
                            ) : (
                              msg.senderNickSnapshot
                            )}
                          </button>
                          <span
                            suppressHydrationWarning
                            className={`mr-auto text-[10px] ${
                              isLight ? 'font-semibold text-slate-400' : 'text-slate-500'
                            }`}
                          >
                            {isLight
                              ? formatRelMin(msg.createdAt)
                              : new Date(msg.createdAt).toLocaleTimeString('ar-SA', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                          </span>
                        </div>
                        <div
                          className={`mt-0.5 flex flex-wrap items-center gap-1.5 text-xs ${
                            isLight ? 'font-bold text-slate-800' : 'text-slate-300'
                          }`}
                        >
                          <span>{presence.prefix}&nbsp;</span>
                          {presence.roomBadge &&
                            (targetRoomId && onJoinRoom ? (
                              <button
                                type="button"
                                data-testid={`presence-room-pill-${msg.id}`}
                                onClick={() => onJoinRoom(targetRoomId)}
                                title="اضغط للانتقال إلى هذه الغرفة فوراً"
                                className={
                                  isKhaleej
                                    ? 'inline-flex items-center gap-1 rounded-md bg-[#2d3b4e] px-2 py-0.5 text-[11px] font-bold text-white hover:bg-[#1e293b] transition'
                                    : isClassic
                                      ? 'inline-flex items-center gap-1 rounded bg-[#111318] px-2 py-0.5 text-[11px] font-bold text-white hover:bg-slate-800 transition'
                                      : 'inline-flex items-center gap-1 rounded-md bg-slate-950 border border-amber-400/40 px-2 py-0.5 text-[11px] font-bold text-amber-200 hover:bg-amber-500/20 transition'
                                }
                              >
                                <DoorOpen className="h-3 w-3" />
                                <span>{presence.roomBadge}</span>
                              </button>
                            ) : (
                              <span
                                className={
                                  isLight
                                    ? 'inline-flex items-center rounded bg-[#111318] px-2 py-0.5 text-[11px] font-bold text-white'
                                    : 'inline-flex items-center rounded-md bg-slate-950 border border-white/15 px-2 py-0.5 text-[11px] font-bold text-white'
                                }
                              >
                                {presence.roomBadge}
                              </span>
                            ))}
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
                  className={
                    isClassic
                      ? 'bg-slate-50 px-3 py-1.5 text-center text-xs font-semibold text-slate-700'
                      : 'mx-auto max-w-xl rounded-xl border border-white/10 bg-slate-900/70 px-4 py-1.5 text-center text-xs text-slate-300'
                  }
                >
                  {msg.content}
                </div>
              );
            }

            if (msg.kind === 'announcement') {
              const meta = (msg.metadataJson ?? {}) as {
                title?: string;
                titleColor?: string;
                textColor?: string;
                bgColor?: string;
                avatarMediaId?: string | null;
                isPeriodic?: boolean;
              };
              const annTitle = meta.title || msg.senderNickSnapshot || 'إعلان';
              const annTitleColor = meta.titleColor || (isClassic ? '#dc2626' : '#fbbf24');
              const annTextColor = meta.textColor || (isClassic ? '#111827' : '#fef3c7');
              const annBgColor = meta.bgColor || (isClassic ? '#fffbeb' : '#1e293b');
              const annAvatar = meta.avatarMediaId ?? chatLogoMediaId ?? null;
              return (
                <div
                  key={msg.id}
                  data-testid={`announcement-msg-${msg.id}`}
                  className={
                    isClassic
                      ? 'border-y border-slate-200 px-2.5 py-1.5'
                      : 'rounded-xl border border-white/15 px-3 py-1.5 shadow-sm'
                  }
                  style={{ backgroundColor: annBgColor }}
                >
                  <div className="flex items-start gap-2">
                    {annAvatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/t/${slug}/media/${annAvatar}`}
                        alt={annTitle}
                        className="h-8 w-8 shrink-0 rounded-lg object-cover border border-black/15"
                      />
                    ) : (
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white"
                        style={{ backgroundColor: annTitleColor }}
                      >
                        <Megaphone className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 leading-none">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="truncate text-xs font-extrabold"
                            style={{ color: annTitleColor }}
                          >
                            {annTitle}
                          </span>
                          <span className="shrink-0 rounded bg-blue-600 px-1 py-0.5 text-[9px] font-bold text-white leading-none">
                            إعلان
                          </span>
                        </div>
                        <span
                          suppressHydrationWarning
                          className="text-[10px] opacity-65 shrink-0"
                          style={{ color: annTextColor }}
                        >
                          {formatRelMin(msg.createdAt)}
                        </span>
                      </div>
                      <p
                        className="mt-0.5 whitespace-pre-wrap break-words font-semibold leading-snug"
                        style={{
                          color: annTextColor,
                          fontSize: `${viewerFontSize}px`,
                          fontFamily: resolveChatFontCss(msg.senderFontSnapshot || viewerFontFamily),
                        }}
                      >
                        <SmileyText text={msg.content} smileys={smileys} />
                      </p>
                    </div>
                  </div>
                </div>
              );
            }

            if (msg.kind === 'gift') {
              const gMeta = (msg.metadataJson ?? {}) as { nameGiftSrc?: string };
              return (
                <div
                  key={msg.id}
                  className={
                    isLight
                      ? 'bg-pink-50 px-3.5 py-2 text-xs md:text-sm text-pink-900'
                      : 'rounded-2xl border border-pink-400/35 bg-gradient-to-l from-pink-500/15 to-amber-500/10 px-4 py-2.5 text-xs md:text-sm text-pink-100 shadow'
                  }
                >
                  <span
                    className={`inline-flex items-center gap-1.5 font-bold ${
                      isLight ? 'text-pink-700' : 'text-pink-300'
                    }`}
                  >
                    {gMeta.nameGiftSrc ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={gMeta.nameGiftSrc} alt="" className="h-5 w-5 object-contain" />
                    ) : (
                      <Gift className="h-4 w-4" />
                    )}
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
            const canEditMsg =
              Boolean(onEditMessage) &&
              isMine &&
              msg.kind === 'text' &&
              nowTick - new Date(msg.createdAt).getTime() <= 60_000;
            const reactionEntries = msg.reactionsJson
              ? Object.entries(msg.reactionsJson).filter(([, u]) => u.length > 0)
              : [];

            const isWhisper = Boolean(msg.whisperTargetMemberId);
            const whisperPeer = msg.whisperTargetMemberId
              ? memberMap.get(msg.whisperTargetMemberId)
              : null;
            const senderGradClass = getNickGradientClass(sender?.nickGradient);
            const rowTintBg = !isWhisper
              ? hexToRowTint(sender?.rowBgColor, isLight ? 0.06 : 0.12)
              : undefined;
            const mentionsViewer =
              !isMine &&
              Boolean(
                (viewer.nickname && msg.content.includes(`@${viewer.nickname}`)) ||
                  (viewer.memberNumber && msg.content.includes(`#${viewer.memberNumber}`))
              );
            const isMediaRevealed = !tapToRevealMedia || Boolean(revealedMediaIds[msg.id]);

            return (
              <article
                key={msg.id}
                data-testid={`message-${msg.id}`}
                data-mentioned-viewer={mentionsViewer ? '1' : '0'}
                style={rowTintBg ? { backgroundColor: rowTintBg } : undefined}
                className={
                  isWhisper
                    ? isLight
                      ? 'group relative border-r-4 border-purple-600 bg-purple-50 px-2.5 py-1 transition'
                      : 'group relative rounded-xl border border-purple-400/60 border-r-4 border-r-purple-400 bg-[#1e1033] px-3 py-1.5 shadow-sm transition'
                    : mentionsViewer
                      ? isLight
                        ? 'group relative border-r-4 border-amber-500 bg-amber-50/90 px-2.5 py-1 transition'
                        : 'group relative rounded-xl border border-amber-400/50 border-r-4 border-r-amber-400 bg-amber-500/10 px-3 py-1.5 transition'
                      : isLight
                        ? `group relative px-2.5 ${viewerFontSize <= 12 ? 'py-0.5' : 'py-1'} transition ${
                            sender?.isFeaturedVip
                              ? 'bg-amber-50/65 hover:bg-amber-50'
                              : 'bg-white hover:bg-slate-50/80'
                          }`
                        : `group relative rounded-xl border px-3 ${viewerFontSize <= 12 ? 'py-1' : 'py-1.5'} transition ${
                            sender?.isFeaturedVip
                              ? 'border-amber-400/35 bg-amber-500/5 shadow-[0_0_12px_-5px_rgba(245,158,11,0.35)]'
                              : 'border-white/5 bg-slate-900/65 hover:border-white/15'
                          }`
                }
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => onMemberClick(msg.senderMemberId)}
                    className="shrink-0 focus:outline-none mt-0.5"
                  >
                    {sender?.avatarMediaId ? (
                      <img
                        src={`/api/t/${slug}/media/${sender.avatarMediaId}`}
                        alt={msg.senderNickSnapshot}
                        className={
                          isLight
                            ? `h-9 w-9 rounded-lg object-cover border ${
                                sender.isFeaturedVip
                                  ? 'border-amber-500 ring-2 ring-amber-400/40'
                                  : 'border-slate-300'
                              }`
                            : `h-9 w-9 rounded-lg object-cover border ${
                                sender.isFeaturedVip
                                  ? 'border-amber-400 ring-2 ring-amber-400/40'
                                  : 'border-white/15'
                              }`
                        }
                      />
                    ) : (
                      <div
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-xs font-extrabold text-white"
                        style={{
                          backgroundColor: isLight
                            ? readableOnLight(msg.senderColorSnapshot, '#111318')
                            : msg.senderColorSnapshot || '#38bdf8',
                        }}
                      >
                        {safeAvatarInitial(msg.senderNickSnapshot)}
                      </div>
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1 leading-tight">
                      {sender?.activeNameGiftSrc && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={sender.activeNameGiftSrc}
                          alt={sender.activeNameGiftName || 'هدية'}
                          title={sender.activeNameGiftName || 'هدية اسم'}
                          className="h-6 w-6 shrink-0 object-contain drop-shadow-sm"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => onMemberClick(msg.senderMemberId)}
                        className={`text-xs font-extrabold hover:underline leading-tight ${senderGradClass}`}
                        style={
                          senderGradClass
                            ? undefined
                            : {
                                color: isLight
                                  ? readableOnLight(msg.senderColorSnapshot, '#111827')
                                  : msg.senderColorSnapshot || '#ffffff',
                              }
                        }
                      >
                        {sender?.bannerMediaId ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/t/${slug}/media/${sender.bannerMediaId}`}
                            alt={msg.senderNickSnapshot}
                            title={msg.senderNickSnapshot}
                            className="h-7 max-w-[190px] object-contain"
                          />
                        ) : (
                          msg.senderNickSnapshot
                        )}
                      </button>

                      {isWhisper && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-purple-400/60 bg-purple-600/20 px-1.5 py-0 text-[10px] font-extrabold text-purple-600 dark:text-purple-200">
                          🤫 همسة{' '}
                          {msg.senderMemberId === viewer.memberId
                            ? `إلى ${whisperPeer?.decoratedNick ?? 'العضو'}`
                            : 'لك فقط'}
                        </span>
                      )}

                      {msg.platformBadge === 'super_admin' ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[9px] font-bold ${
                            isLight
                              ? 'border-amber-400 bg-amber-100 text-amber-900'
                              : 'border-amber-400/50 bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          <Crown className="h-2.5 w-2.5" />
                          إدارة المنصة
                        </span>
                      ) : msg.platformBadge === 'support' ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[9px] font-bold ${
                            isLight
                              ? 'border-cyan-400 bg-cyan-100 text-cyan-900'
                              : 'border-cyan-400/50 bg-cyan-500/20 text-cyan-300'
                          }`}
                        >
                          <Headphones className="h-2.5 w-2.5" />
                          دعم فني
                        </span>
                      ) : msg.senderRankSnapshot ? (
                        <span
                          className={`rounded-full border px-1.5 py-0 text-[9px] font-semibold ${
                            isLight
                              ? 'border-slate-200 bg-slate-100 text-slate-700'
                              : 'border-white/10 bg-white/5 text-slate-300'
                          }`}
                        >
                          {msg.senderRankSnapshot}
                        </span>
                      ) : null}

                      {/* Floating zero-height hover action toolbar right inside the header row (saves 26px per message!) */}
                      <div className="mr-auto flex items-center gap-1">
                        <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 rounded-lg border border-slate-500/20 bg-slate-900/90 px-1 py-0.5 text-white shadow-sm transition">
                          {QUICK_REACTIONS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              data-testid={`quick-react-${msg.id}-${em}`}
                              onClick={() => void onReactMessage(msg.id, em)}
                              className="rounded px-0.5 text-[11px] hover:scale-125 transition"
                              title={`تفاعل ${em}`}
                            >
                              {em}
                            </button>
                          ))}
                          <button
                            type="button"
                            data-testid={`reply-msg-${msg.id}`}
                            onClick={() => onReplyMessage(msg)}
                            className="rounded p-0.5 text-slate-300 hover:bg-white/15 hover:text-white"
                            title="اقتباس / رد سريع"
                          >
                            <Reply className="h-3 w-3" />
                          </button>
                          {canEditMsg && (
                            <button
                              type="button"
                              data-testid={`edit-msg-${msg.id}`}
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditDraft(msg.content);
                                setEditError(null);
                              }}
                              className="rounded p-0.5 text-amber-300 hover:bg-amber-500/25"
                              title="تعديل الرسالة (خلال 60 ثانية)"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void onDeleteMessage(msg.id)}
                              className="rounded p-0.5 text-rose-400 hover:bg-rose-500/25"
                              title="حذف الرسالة"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        <span
                          suppressHydrationWarning
                          className={`text-[10px] shrink-0 ${
                            isLight ? 'font-semibold text-slate-400' : 'text-slate-500'
                          }`}
                        >
                          {isLight
                            ? formatRelMin(msg.createdAt)
                            : new Date(msg.createdAt).toLocaleTimeString('ar-SA', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                        </span>
                      </div>
                    </div>

                    {replyTarget && (
                      <div
                        className={`mt-0.5 rounded-md border-r-2 px-2 py-0.5 text-[11px] ${
                          isLight
                            ? 'border-slate-900 bg-slate-100 text-slate-700'
                            : 'border-amber-400 bg-slate-950/60 text-slate-300'
                        }`}
                      >
                        <span
                          className={`font-bold ${
                            isLight ? 'text-slate-900' : 'text-amber-300'
                          }`}
                        >
                          رداً على {replyTarget.senderNickSnapshot}:{' '}
                        </span>
                        <span className="line-clamp-1">{replyTarget.content}</span>
                      </div>
                    )}

                    {editingMsgId === msg.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!onEditMessage || !editDraft.trim() || editBusy) return;
                          setEditBusy(true);
                          setEditError(null);
                          try {
                            const res = await onEditMessage(msg.id, editDraft.trim());
                            if (!res.ok) {
                              setEditError(res.error || 'تعذر تعديل الرسالة');
                            } else {
                              setEditingMsgId(null);
                            }
                          } finally {
                            setEditBusy(false);
                          }
                        }}
                        className="mt-1 space-y-1"
                      >
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            data-testid={`edit-msg-input-${msg.id}`}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            autoFocus
                            className={`flex-1 rounded-lg border px-2 py-1 text-xs focus:border-amber-500 focus:outline-none ${
                              isLight
                                ? 'border-slate-300 bg-white text-slate-900'
                                : 'border-amber-400/50 bg-slate-950 text-white'
                            }`}
                          />
                          <button
                            type="submit"
                            disabled={editBusy}
                            data-testid={`save-edit-msg-${msg.id}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                          >
                            <Check className="h-3 w-3" />
                            <span>حفظ</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingMsgId(null)}
                            className="rounded-lg bg-slate-700 px-2 py-1 text-[11px] font-bold text-slate-200"
                          >
                            إلغاء
                          </button>
                        </div>
                        {editError && <p className="text-[10px] text-rose-500">{editError}</p>}
                      </form>
                    ) : (
                      msg.content && (
                        <p
                          className={`mt-0 whitespace-pre-wrap break-words leading-snug ${
                            isLight ? 'font-bold' : ''
                          }`}
                          style={{
                            color: isLight
                              ? readableOnLight(sender?.msgColor, '#111827')
                              : sender?.msgColor || '#e2e8f0',
                            fontSize: `${viewerFontSize}px`,
                            fontFamily: resolveChatFontCss(
                              msg.senderFontSnapshot || sender?.fontFamily || viewerFontFamily
                            ),
                            backgroundColor: sender?.msgBg || undefined,
                            padding: sender?.msgBg ? '0.15rem 0.45rem' : undefined,
                            borderRadius: sender?.msgBg ? '0.45rem' : undefined,
                          }}
                        >
                          <SmileyText text={msg.content} smileys={smileys} />
                          {msg.editedAt && (
                            <span
                              data-testid={`edited-badge-${msg.id}`}
                              className="mr-1.5 text-[10px] font-normal opacity-60"
                            >
                              (معدّلة)
                            </span>
                          )}
                        </p>
                      )
                    )}

                    {msg.mediaId && (
                      isMediaRevealed ? (
                        <button
                          type="button"
                          onClick={() => setLightboxMediaId(msg.mediaId)}
                          className={`mt-1.5 block overflow-hidden rounded-xl border transition ${
                            isLight
                              ? 'border-slate-300 hover:border-slate-900'
                              : 'border-white/10 hover:border-amber-400/50'
                          }`}
                        >
                          <img
                            src={`/api/t/${slug}/media/${msg.mediaId}`}
                            alt="صورة مرفقة"
                            className="max-h-60 max-w-full object-contain bg-black/10"
                          />
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid={`reveal-media-btn-${msg.id}`}
                          onClick={() =>
                            setRevealedMediaIds((prev) => ({ ...prev, [msg.id]: true }))
                          }
                          className={`mt-1.5 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                            isLight
                              ? 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
                              : 'border-white/15 bg-slate-950/70 text-amber-200 hover:bg-slate-800'
                          }`}
                        >
                          <ImageIcon className="h-4 w-4 text-amber-500" />
                          <span>عرض الصورة المرفقة (توفير البيانات)</span>
                        </button>
                      )
                    )}

                    {/* Reactions Strip: ONLY rendered when reactions exist (zero empty bottom margin!) */}
                    {reactionEntries.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {reactionEntries.map(([emoji, users]) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void onReactMessage(msg.id, emoji)}
                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[10px] transition ${
                              users.includes(viewer.memberId)
                                ? isLight
                                  ? 'border-rose-400 bg-rose-50 text-rose-700 font-bold'
                                  : 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                                : isLight
                                  ? 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                  : 'border-white/10 bg-slate-950/50 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            <span>{emoji}</span>
                            <span>{users.length}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
        {viewerLatestJoinIndex === -1 && renderWelcomeCards()}
      </div>

      {!isNearBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className={`absolute bottom-3 left-4 inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold shadow-lg ${
            isClassic
              ? 'border-slate-700 bg-[#111318] text-white hover:bg-slate-800'
              : 'border-amber-400/50 bg-slate-900/95 text-amber-300 hover:bg-slate-800'
          }`}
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
