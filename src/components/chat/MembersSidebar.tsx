'use client';

import React, { useMemo, useState } from 'react';
import {
  Crown,
  EyeOff,
  Headphones,
  MessageCircle,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { matchesCountryQuery } from '@/lib/countries';
import { getAvatarInitial } from '@/lib/avatar-initial';
import { getNickGradientClass } from '@/lib/name-gradients';
import { CountryFlag } from './CountryFlag';
import type {
  ChatMemberDTO,
  ChatRoomDTO,
  MemberPresenceStatus,
  SerializableViewer,
} from './types';

interface MembersSidebarProps {
  slug: string;
  viewer: SerializableViewer;
  members: ChatMemberDTO[];
  rooms: ChatRoomDTO[];
  activeRoomId?: number | null;
  unreadPmCount: number;
  isClassic?: boolean;
  isKhaleej?: boolean;
  onSelectMember: (member: ChatMemberDTO) => void;
  onOpenPmDrawer: () => void;
}

type MemberQuickFilter = 'all' | 'my_room' | 'staff' | 'pm_open' | 'my_country';

function RankIcon({ icon }: { icon: string }) {
  switch (icon) {
    case 'crown':
      return <Crown className="h-3 w-3" />;
    case 'shield-alert':
      return <ShieldAlert className="h-3 w-3" />;
    case 'shield':
      return <Shield className="h-3 w-3" />;
    case 'sparkles':
      return <Sparkles className="h-3 w-3" />;
    default:
      return <User className="h-3 w-3" />;
  }
}

function getStatusBarStyle(status: MemberPresenceStatus | undefined): {
  color: string;
  labelAr: string;
} {
  switch (status) {
    case 'disconnected':
      return { color: '#94a3b8', labelAr: 'انقطع الاتصال مؤقتاً' };
    case 'pm_closed':
      return { color: '#ef4444', labelAr: 'الخاص مغلق' };
    case 'away':
      return { color: '#eab308', labelAr: 'بعيد / غير نشط' };
    default:
      return { color: '#22c55e', labelAr: 'متصل والخاص مفتوح' };
  }
}

function hexToTintRgba(hex: string | null | undefined, alpha = 0.08): string | undefined {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function MembersSidebar({
  slug,
  viewer,
  members,
  rooms,
  activeRoomId = null,
  unreadPmCount,
  isClassic = false,
  isKhaleej = false,
  onSelectMember,
  onOpenPmDrawer,
}: MembersSidebarProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<MemberQuickFilter>('all');
  const isLightSurface = isClassic || isKhaleej;

  const roomNameMap = useMemo(
    () => new Map(rooms.map((r) => [r.id, r.name])),
    [rooms]
  );

  const effectiveRoomId = activeRoomId ?? viewer.currentRoomId ?? null;

  const filtered = useMemo(() => {
    const rawQ = search.trim();
    const q = rawQ.toLowerCase();
    const numQuery = rawQ.replace(/^#/, '');
    const isNumQuery = /^\d+$/.test(numQuery);

    let list = members;

    if (filter === 'my_room' && effectiveRoomId) {
      list = list.filter((m) => m.currentRoomId === effectiveRoomId);
    } else if (filter === 'staff') {
      list = list.filter(
        (m) =>
          m.rankWeight >= 50 ||
          m.platformBadge === 'super_admin' ||
          m.platformBadge === 'support'
      );
    } else if (filter === 'pm_open') {
      list = list.filter(
        (m) => !m.pmDisabled && m.presenceStatus !== 'disconnected'
      );
    } else if (filter === 'my_country') {
      list = list.filter(
        (m) => (m.country || 'SA').toUpperCase() === (viewer.country || 'SA').toUpperCase()
      );
    }

    if (q) {
      list = list.filter((m) => {
        if (
          m.nickname.toLowerCase().includes(q) ||
          m.username.toLowerCase().includes(q) ||
          m.decoratedNick.toLowerCase().includes(q)
        ) {
          return true;
        }
        if (m.memberNumber && isNumQuery && String(m.memberNumber).includes(numQuery)) {
          return true;
        }
        if (matchesCountryQuery(m.country, q)) {
          return true;
        }
        return false;
      });
    }

    return [...list].sort((a, b) => {
      if (b.rankWeight !== a.rankWeight) return b.rankWeight - a.rankWeight;
      const ta = a.joinedAt ? new Date(a.joinedAt).getTime() : Number.MAX_SAFE_INTEGER;
      const tb = b.joinedAt ? new Date(b.joinedAt).getTime() : Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return a.id - b.id;
    });
  }, [members, search, filter, effectiveRoomId, viewer.country]);

  const { inRoomMembers, otherChatMembers } = useMemo(() => {
    if (!effectiveRoomId || filter === 'my_room') {
      return { inRoomMembers: filtered, otherChatMembers: [] as ChatMemberDTO[] };
    }
    const inRoom: ChatMemberDTO[] = [];
    const others: ChatMemberDTO[] = [];
    for (const m of filtered) {
      if (m.currentRoomId === effectiveRoomId) {
        inRoom.push(m);
      } else {
        others.push(m);
      }
    }
    return { inRoomMembers: inRoom, otherChatMembers: others };
  }, [filtered, effectiveRoomId, filter]);

  const renderMemberRow = (m: ChatMemberDTO) => {
    const isSelf = m.id === viewer.memberId;
    const roomName = m.currentRoomId ? roomNameMap.get(m.currentRoomId) : null;
    const hasBanner = Boolean(m.bannerMediaId);
    const status = getStatusBarStyle(m.presenceStatus);
    const gradClass = getNickGradientClass(m.nickGradient);
    const rowTint = hexToTintRgba(m.rowBgColor, isLightSurface ? 0.08 : 0.14);

    const safeNickColor =
      isLightSurface &&
      (m.nickColor === '#ffffff' ||
        m.nickColor === '#f8fafc' ||
        m.nickColor === '#e2e8f0')
        ? '#111827'
        : m.nickColor || (isLightSurface ? '#111827' : '#ffffff');

    const subtitle =
      m.statusBio ||
      (m.presenceStatus === 'disconnected'
        ? 'انقطع الاتصال مؤقتاً'
        : m.isAway
          ? 'بعيد مؤقتاً'
          : m.isRoomless
            ? 'يتصفح الدردشة (خارج الغرف)'
            : roomName || 'متصل الآن');

    return (
      <button
        key={m.id}
        type="button"
        data-testid={`member-row-${m.id}`}
        data-presence-status={m.presenceStatus || 'online'}
        onClick={() => onSelectMember(m)}
        style={rowTint ? { backgroundColor: rowTint } : undefined}
        className={`relative overflow-hidden w-full rounded-xl border py-2 pr-3 pl-2 text-right transition flex items-center justify-between gap-2 ${
          isLightSurface
            ? m.isFeaturedVip
              ? 'border-amber-300 bg-amber-50/75 hover:bg-amber-50'
              : 'border-slate-200/90 bg-white hover:bg-slate-50'
            : m.isFeaturedVip
              ? 'border-amber-400/40 bg-gradient-to-l from-amber-500/15 to-pink-500/10 shadow-[0_0_12px_-4px_rgba(245,158,11,0.45)]'
              : 'border-white/5 bg-slate-950/55 hover:border-white/20 hover:bg-slate-900'
        }`}
      >
        {/* 4px Vertical Status Bar Flush on Right Edge (Green / Yellow / Red / Gray) */}
        <span
          aria-label={status.labelAr}
          title={status.labelAr}
          data-testid={`member-status-bar-${m.id}`}
          className="absolute right-0 top-0 bottom-0 w-1"
          style={{ backgroundColor: status.color }}
        />

        <div className="flex items-center gap-2 min-w-0 flex-1">
          {m.avatarMediaId ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={`/api/t/${slug}/media/${m.avatarMediaId}`}
              alt={m.nickname}
              className={`h-9 w-9 shrink-0 rounded-lg object-cover border ${
                m.isFeaturedVip
                  ? 'border-amber-400 ring-2 ring-amber-400/40'
                  : isLightSurface
                    ? 'border-slate-300'
                    : 'border-white/15'
              }`}
            />
          ) : (
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold text-white ${
                m.isFeaturedVip ? 'ring-2 ring-amber-400/50' : ''
              }`}
              style={{ backgroundColor: m.nickColor || '#38bdf8' }}
            >
              {getAvatarInitial(m.nickname)}
            </div>
          )}

          <div className="min-w-0 flex-1">
            {hasBanner ? (
              <div className="flex items-center gap-1">
                {m.activeNameGiftSrc && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={m.activeNameGiftSrc}
                    alt={m.activeNameGiftName || 'هدية'}
                    title={m.activeNameGiftName || 'هدية اسم'}
                    className="h-5 w-5 shrink-0 object-contain"
                  />
                )}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/t/${slug}/media/${m.bannerMediaId}`}
                  alt={m.decoratedNick}
                  title={`${m.decoratedNick} • ${m.rankNameAr}`}
                  className="h-7 max-w-[160px] object-contain rounded"
                />
                {m.isStealth && (
                  <span title="وضع مخفي">
                    <EyeOff className="h-3 w-3 text-amber-400 shrink-0" />
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1 min-w-0">
                {m.activeNameGiftSrc && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={m.activeNameGiftSrc}
                    alt={m.activeNameGiftName || 'هدية'}
                    title={m.activeNameGiftName || 'هدية اسم'}
                    data-testid={`member-name-gift-${m.id}`}
                    className="h-4 w-4 shrink-0 object-contain"
                  />
                )}
                <span
                  className={`truncate text-xs font-bold ${gradClass}`}
                  style={gradClass ? undefined : { color: safeNickColor }}
                >
                  {m.decoratedNick}
                </span>
                {isSelf && (
                  <span className="text-[10px] text-emerald-500 font-bold shrink-0">(أنت)</span>
                )}
                {m.isStealth && (
                  <span title="وضع مخفي">
                    <EyeOff className="h-3 w-3 text-amber-400 shrink-0" />
                  </span>
                )}
              </div>
            )}

            <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
              {!hasBanner &&
                (m.platformBadge === 'super_admin' ? (
                  <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[9px] font-bold bg-amber-500/20 text-amber-500 border border-amber-400/40 shrink-0">
                    <Crown className="h-2.5 w-2.5" />
                    إدارة المنصة
                  </span>
                ) : m.platformBadge === 'support' ? (
                  <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[9px] font-bold bg-cyan-500/20 text-cyan-500 border border-cyan-400/40 shrink-0">
                    <Headphones className="h-2.5 w-2.5" />
                    دعم فني
                  </span>
                ) : m.rankWeight >= 20 ? (
                  <span
                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[9px] font-bold border shrink-0"
                    style={{
                      color: m.rankColor,
                      borderColor: `${m.rankColor}50`,
                      backgroundColor: `${m.rankColor}15`,
                    }}
                  >
                    <RankIcon icon={m.rankBadgeIcon} />
                    <span>{m.rankNameAr}</span>
                  </span>
                ) : null)}
              <p
                className={`truncate text-[10px] ${
                  isLightSurface ? 'text-slate-500' : 'text-slate-400'
                }`}
              >
                {subtitle}
              </p>
            </div>
          </div>
        </div>

        {/* Left compact stack: Auto-IP Country Flag + #MemberNumber */}
        <div className="flex flex-col items-end justify-center gap-0.5 shrink-0">
          <CountryFlag code={m.country} size={18} />
          {m.memberNumber && (
            <span
              data-testid={`member-number-${m.id}`}
              className={`font-mono text-[10px] font-extrabold leading-none ${
                isLightSurface ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              #{m.memberNumber}
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <aside
      className={`flex h-full flex-col border-r p-3 ${
        isKhaleej
          ? 'border-slate-200 bg-[#f8fafc] text-slate-900'
          : isClassic
            ? 'border-slate-200 bg-white text-slate-900'
            : 'border-white/10 bg-slate-900'
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Users className="h-4 w-4 text-emerald-500" />
          <h2 className={`text-xs font-extrabold ${isLightSurface ? 'text-slate-900' : 'text-white'}`}>
            المتواجدين ({members.length})
          </h2>
        </div>

        <button
          type="button"
          onClick={onOpenPmDrawer}
          className={`relative inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
            isLightSurface
              ? 'border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200'
              : 'border-white/10 bg-slate-950/70 text-slate-200 hover:bg-slate-800'
          }`}
        >
          <MessageCircle className="h-3.5 w-3.5 text-indigo-500" />
          <span>الخاص</span>
          {unreadPmCount > 0 && (
            <span className="rounded-full bg-rose-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
              {unreadPmCount}
            </span>
          )}
        </button>
      </div>

      {/* Live Search by Name, #Number, or Country */}
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          data-testid="members-search-input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث بالاسم أو #الرقم أو الدولة..."
          className={`w-full rounded-xl border py-1.5 pr-9 pl-3 text-xs focus:border-amber-500 focus:outline-none ${
            isLightSurface
              ? 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-500'
              : 'border-white/10 bg-slate-950/80 text-white placeholder:text-slate-500'
          }`}
        />
      </div>

      {/* Quick 1-Tap Filter Pills */}
      <div
        data-testid="members-filter-pills"
        className="mb-2.5 flex items-center gap-1 overflow-x-auto pb-1 no-scrollbar"
      >
        {(
          [
            { key: 'all', label: 'الكل' },
            ...(effectiveRoomId ? [{ key: 'my_room' as const, label: 'في غرفتي' }] : []),
            { key: 'staff', label: 'الإدارة' },
            { key: 'pm_open', label: 'متاح 🟢' },
            { key: 'my_country', label: 'دولتي' },
          ] as Array<{ key: MemberQuickFilter; label: string }>
        ).map((pill) => {
          const active = filter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              data-testid={`members-filter-${pill.key}`}
              onClick={() => setFilter(pill.key)}
              className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold transition border ${
                active
                  ? isKhaleej
                    ? 'border-[#2d3b4e] bg-[#2d3b4e] text-white'
                    : 'border-amber-500 bg-amber-500 text-slate-950'
                  : isLightSurface
                    ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    : 'border-white/10 bg-slate-950/70 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      {/* Status Legend Mini-Hint */}
      <div className="mb-2 flex items-center justify-between px-1 text-[9px] text-slate-400">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-1 rounded-full bg-emerald-500" />
          متاح
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-1 rounded-full bg-amber-400" />
          بعيد
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-1 rounded-full bg-rose-500" />
          مغلق الخاص
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-1 rounded-full bg-slate-400" />
          فاقد اتصال
        </span>
      </div>

      {/* Grouped Online Members List */}
      <div className="flex-1 space-y-1.5 overflow-y-auto pl-0.5" data-testid="members-list">
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">
            لا يوجد أعضاء مطابقون للبحث أو الفلتر
          </p>
        ) : (
          <>
            {inRoomMembers.map(renderMemberRow)}

            {otherChatMembers.length > 0 && (
              <>
                <div
                  data-testid="members-other-rooms-divider"
                  className={`my-2 flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold ${
                    isKhaleej
                      ? 'bg-[#2d3b4e] text-white'
                      : isClassic
                        ? 'bg-slate-800 text-white'
                        : 'bg-slate-800/90 text-amber-300 border border-white/10'
                  }`}
                >
                  <span>المتواجدين في الدردشة</span>
                  <span className="rounded-full bg-white/15 px-1.5 py-0.2 text-[10px]">
                    {otherChatMembers.length}
                  </span>
                </div>
                {otherChatMembers.map(renderMemberRow)}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
