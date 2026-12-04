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
import type { ChatMemberDTO, ChatRoomDTO, SerializableViewer } from './types';

interface MembersSidebarProps {
  slug: string;
  viewer: SerializableViewer;
  members: ChatMemberDTO[];
  rooms: ChatRoomDTO[];
  unreadPmCount: number;
  isClassic?: boolean;
  onSelectMember: (member: ChatMemberDTO) => void;
  onOpenPmDrawer: () => void;
}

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

export function MembersSidebar({
  slug,
  viewer,
  members,
  rooms,
  unreadPmCount,
  isClassic = false,
  onSelectMember,
  onOpenPmDrawer,
}: MembersSidebarProps) {
  const [search, setSearch] = useState('');
  const roomNameMap = useMemo(
    () => new Map(rooms.map((r) => [r.id, r.name])),
    [rooms]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? members.filter(
          (m) =>
            m.nickname.toLowerCase().includes(q) ||
            m.username.toLowerCase().includes(q) ||
            m.decoratedNick.toLowerCase().includes(q)
        )
      : members;

    return [...list].sort((a, b) => {
      if (b.rankWeight !== a.rankWeight) return b.rankWeight - a.rankWeight;
      const ta = a.joinedAt ? new Date(a.joinedAt).getTime() : Number.MAX_SAFE_INTEGER;
      const tb = b.joinedAt ? new Date(b.joinedAt).getTime() : Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return a.id - b.id;
    });
  }, [members, search]);

  return (
    <aside
      className={`flex h-full flex-col border-r p-3 ${
        isClassic
          ? 'border-slate-200 bg-white text-slate-900'
          : 'border-white/10 bg-slate-900/75'
      }`}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Users className="h-4 w-4 text-emerald-500" />
          <h2 className={`text-xs font-extrabold ${isClassic ? 'text-slate-900' : 'text-white'}`}>
            المتواجدين ({members.length})
          </h2>
        </div>

        <button
          type="button"
          onClick={onOpenPmDrawer}
          className={`relative inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
            isClassic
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

      {/* Search */}
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث عن عضو..."
          className={`w-full rounded-xl border py-2 pr-9 pl-3 text-xs focus:border-amber-500 focus:outline-none ${
            isClassic
              ? 'border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-500'
              : 'border-white/10 bg-slate-950/80 text-white placeholder:text-slate-500'
          }`}
        />
      </div>

      {/* Members List */}
      <div className="flex-1 space-y-1.5 overflow-y-auto pl-0.5" data-testid="members-list">
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">
            لا يوجد أعضاء مطابقون للبحث
          </p>
        ) : (
          filtered.map((m) => {
            const isSelf = m.id === viewer.memberId;
            const roomName = m.currentRoomId ? roomNameMap.get(m.currentRoomId) : null;
            const hasBanner = Boolean(m.bannerMediaId);

            return (
              <button
                key={m.id}
                type="button"
                data-testid={`member-row-${m.id}`}
                onClick={() => onSelectMember(m)}
                className={`w-full rounded-xl border p-2 text-right transition flex items-center justify-between gap-2 ${
                  isClassic
                    ? m.isFeaturedVip
                      ? 'border-amber-300 bg-amber-50/70 hover:bg-amber-50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                    : m.isFeaturedVip
                      ? 'border-amber-400/40 bg-gradient-to-l from-amber-500/15 to-pink-500/10 shadow-[0_0_12px_-4px_rgba(245,158,11,0.45)]'
                      : 'border-white/5 bg-slate-950/50 hover:border-white/20 hover:bg-slate-900'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {m.avatarMediaId ? (
                    <img
                      src={`/api/t/${slug}/media/${m.avatarMediaId}`}
                      alt={m.nickname}
                      className={`h-9 w-9 shrink-0 rounded-lg object-cover border ${
                        m.isFeaturedVip
                          ? 'border-amber-400 ring-2 ring-amber-400/40'
                          : isClassic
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
                      {m.nickname.slice(0, 1)}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    {hasBanner ? (
                      <div className="flex items-center gap-1">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/t/${slug}/media/${m.bannerMediaId}`}
                          alt={m.decoratedNick}
                          title={`${m.decoratedNick} • ${m.rankNameAr}`}
                          className="h-7 max-w-[175px] object-contain rounded"
                        />
                        {m.isStealth && (
                          <span title="وضع مخفي">
                            <EyeOff className="h-3 w-3 text-amber-400 shrink-0" />
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <span
                          className="truncate text-xs font-bold"
                          style={{
                            color:
                              isClassic &&
                              (m.nickColor === '#ffffff' ||
                                m.nickColor === '#f8fafc' ||
                                m.nickColor === '#e2e8f0')
                                ? '#111827'
                                : m.nickColor || (isClassic ? '#111827' : '#ffffff'),
                          }}
                        >
                          {m.decoratedNick}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] text-emerald-500 font-bold">(أنت)</span>
                        )}
                        {m.isStealth && (
                          <span title="وضع مخفي">
                            <EyeOff className="h-3 w-3 text-amber-400 shrink-0" />
                          </span>
                        )}
                      </div>
                    )}

                    <p
                      className={`truncate text-[10px] ${
                        isClassic ? 'text-slate-500' : 'text-slate-400'
                      }`}
                    >
                      {m.statusBio || roomName || 'متصل الآن'}
                    </p>
                  </div>
                </div>

                {!hasBanner &&
                  (m.platformBadge === 'super_admin' ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-400 shrink-0">
                      <Crown className="h-3 w-3" />
                      المدير الأعلى
                    </span>
                  ) : m.platformBadge === 'support' ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/50 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-400 shrink-0">
                      <Headphones className="h-3 w-3" />
                      دعم فني
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold shrink-0"
                      style={{
                        color: m.rankColor,
                        borderColor: `${m.rankColor}55`,
                        backgroundColor: `${m.rankColor}15`,
                      }}
                    >
                      <RankIcon icon={m.rankBadgeIcon} />
                      <span>{m.rankNameAr}</span>
                    </span>
                  ))}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
