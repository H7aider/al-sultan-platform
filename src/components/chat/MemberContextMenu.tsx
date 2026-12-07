'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { getAvatarInitial } from '@/lib/avatar-initial';
import {
  AtSign,
  Ban,
  Bell,
  Camera,
  Check,
  Copy,
  Crown,
  DoorOpen,
  Eye,
  EyeOff,
  Gift,
  Headphones,
  Heart,
  History,
  Image as ImageIcon,
  Lock,
  Megaphone,
  MessageCircle,
  Mic,
  Phone,
  Shield,
  ShieldOff,
  Sparkles,
  Star,
  Trash2,
  Upload,
  User,
  UserCog,
  UserX,
  Video,
  VolumeX,
  X,
} from 'lucide-react';
import { getCountryInfo } from '@/lib/countries';
import type { LikeRequirementsConfig } from '@/lib/like-gates';
import { getNickGradientClass } from '@/lib/name-gradients';
import { canActOnTarget, getMemberClickMenu, hasPermission } from '@/lib/permissions';
import {
  buildMotivationalUnlockMessage,
  getRequiredLikesForFeature,
} from '@/lib/unlock-guidance';
import { CountryFlag } from './CountryFlag';
import { buildTenantFetchHeaders } from './fingerprint';
import { uploadTenantMediaClient } from './media-client';
import { MemberGalleryTab, MemberMomentsTab } from './MemberMomentsGallery';
import type {
  BlockedMomentViewerDTO,
  ChatMemberDTO,
  ChatRoomDTO,
  GiftDTO,
  MemberGalleryItemDTO,
  MemberMomentDTO,
  NameGiftDTO,
  SerializableViewer,
  TenantRankDTO,
} from './types';

interface MemberContextMenuProps {
  slug: string;
  viewer: SerializableViewer;
  target: ChatMemberDTO;
  rooms: ChatRoomDTO[];
  ranks: TenantRankDTO[];
  gifts: GiftDTO[];
  nameGifts?: NameGiftDTO[];
  ignoredIds: number[];
  likeRequirements?: LikeRequirementsConfig;
  memberCardRatingSlot?: (member: ChatMemberDTO) => React.ReactNode;
  onOpenGiftModal?: (targetMember: ChatMemberDTO) => void;
  onQuickMention?: (target: ChatMemberDTO) => void;
  onJoinRoom?: (roomId: number) => void;
  onClose: () => void;
  onOpenPm: (target: ChatMemberDTO) => void;
  onStartCall: (target: ChatMemberDTO, mode: 'audio' | 'video') => void;
  onRefreshSync: () => Promise<void>;
  onToggleLocalIgnore: (memberId: number, ignored: boolean) => void;
}

export function MemberContextMenu({
  slug,
  viewer,
  target,
  rooms,
  ranks,
  gifts,
  nameGifts = [],
  ignoredIds,
  likeRequirements,
  memberCardRatingSlot,
  onOpenGiftModal,
  onQuickMention,
  onJoinRoom,
  onClose,
  onOpenPm,
  onStartCall,
  onRefreshSync,
  onToggleLocalIgnore,
}: MemberContextMenuProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedNum, setCopiedNum] = useState(false);
  const [silentNameGift, setSilentNameGift] = useState(false);
  const [profileTab, setProfileTab] = useState<'info' | 'moments' | 'gallery'>('info');

  // Moments & Media Gallery state for this member profile
  const [momentsLoading, setMomentsLoading] = useState(true);
  const [moments, setMoments] = useState<MemberMomentDTO[]>([]);
  const [gallery, setGallery] = useState<MemberGalleryItemDTO[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<BlockedMomentViewerDTO[]>([]);
  const [isBlockedFromMoments, setIsBlockedFromMoments] = useState(false);
  const [isTargetBlockedByMe, setIsTargetBlockedByMe] = useState(false);
  const [canPostMoments, setCanPostMoments] = useState(false);
  const [momentsLockReason, setMomentsLockReason] = useState<string | null>(null);

  const isSelf = target.id === viewer.memberId;

  const loadMomentsAndGallery = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${target.id}/moments`,
        {
          headers: buildTenantFetchHeaders(),
          cache: 'no-store',
        }
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        isBlockedViewer?: boolean;
        isTargetBlockedByMe?: boolean;
        moments?: MemberMomentDTO[];
        gallery?: MemberGalleryItemDTO[];
        blockedUsers?: BlockedMomentViewerDTO[];
        canPost?: boolean;
        lockReason?: string | null;
      };
      setIsBlockedFromMoments(Boolean(data.isBlockedViewer));
      setIsTargetBlockedByMe(Boolean(data.isTargetBlockedByMe));
      setMoments(data.moments ?? []);
      setGallery(data.gallery ?? []);
      setBlockedUsers(data.blockedUsers ?? []);
      setCanPostMoments(Boolean(data.canPost));
      setMomentsLockReason(data.lockReason ?? null);
    } catch {
      // ignore transient fetch errors
    } finally {
      setMomentsLoading(false);
    }
  }, [slug, target.id]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setMomentsLoading(true);
      setProfileTab('info');
      void loadMomentsAndGallery();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadMomentsAndGallery]);

  async function handleToggleBlockTargetFromMyMoments() {
    if (isSelf || busy) return;
    setBusy(true);
    try {
      const nextBlock = !isTargetBlockedByMe;
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/members/${viewer.memberId}/moments/block`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ targetMemberId: target.id, block: nextBlock }),
        }
      );
      if (res.ok) {
        setIsTargetBlockedByMe(nextBlock);
        setFeedback(
          nextBlock
            ? `🚫 تم حظر ${target.nickname} من مشاهدة لحظاتك ومعرضك`
            : `✅ تم فك الحظر عن ${target.nickname} — يمكنه مشاهدة لحظاتك مجدداً`
        );
      }
    } finally {
      setBusy(false);
    }
  }

  // Active sub-dialog inside extended/regular flows
  const [subPanel, setSubPanel] = useState<string | null>(null);
  const [alertText, setAlertText] = useState('');
  const [banType, setBanType] = useState<'combined' | 'account' | 'ip' | 'device'>('combined');
  const [banMinutes, setBanMinutes] = useState<number>(1440);
  const [reasonText, setReasonText] = useState('');
  const [muteMinutes, setMuteMinutes] = useState<number>(15);
  const [newNick, setNewNick] = useState(target.nickname);
  const [newDecorated, setNewDecorated] = useState(target.decoratedNick);
  const [selectedRankId, setSelectedRankId] = useState<number>(
    ranks.find((r) => r.weight < viewer.rankWeight)?.id ?? ranks[0]?.id ?? 0
  );
  const [rankDays, setRankDays] = useState<string>('');
  const [likesDelta, setLikesDelta] = useState<number>(5);
  const [pointsDelta, setPointsDelta] = useState<number>(50);
  const [exactLikesInput, setExactLikesInput] = useState<string>(String(target.likesCount));
  const [exactPointsInput, setExactPointsInput] = useState<string>(String(target.points));
  const [memberBannerMediaId, setMemberBannerMediaId] = useState<string | null>(
    target.nameBannerMediaId ?? null
  );
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [whisperText, setWhisperText] = useState('');
  const [targetRoomId, setTargetRoomId] = useState<number>(rooms[0]?.id ?? 0);
  const [announcementText, setAnnouncementText] = useState('');
  const [supersOnly, setSupersOnly] = useState(false);
  const [selectedGiftId, setSelectedGiftId] = useState<number>(gifts[0]?.id ?? 0);
  const [giftNote, setGiftNote] = useState('');
  const [tempRoomName, setTempRoomName] = useState('');
  const [forcePmText, setForcePmText] = useState('');
  const [aliasesResult, setAliasesResult] = useState<string[] | null>(null);
  const [inspectResult, setInspectResult] = useState<{
    previousNicks?: string[];
    bans?: Array<{ id: number; banType: string; reason: string | null; isActive: boolean }>;
    auditLogs?: Array<{ id: number; actorLabel: string; action: string; reason: string | null }>;
  } | null>(null);

  const isIgnored = ignoredIds.includes(target.id);
  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const targetActor = {
    memberId: target.id,
    rankWeight: target.rankWeight,
    permissionsMask: target.permissionsMask,
    platformRole: target.platformRole,
  };
  const menu = getMemberClickMenu(viewerActor, targetActor);
  const canAdjustLikesHere =
    hasPermission(viewerActor, 'ADJUST_POINTS') &&
    (canActOnTarget(viewerActor, targetActor) ||
      (target.id === viewer.memberId &&
        (viewer.rankWeight >= 100 || viewer.platformRole === 'super_admin')));
  const canAwardNameGift = hasPermission(viewerActor, 'SEND_GIFT');
  const targetRoomObj = target.currentRoomId
    ? rooms.find((r) => r.id === target.currentRoomId) ?? null
    : null;
  const countryInfo = getCountryInfo(target.country);
  const nickGradClass = getNickGradientClass(target.nickGradient);

  const presenceBadge = (() => {
    if (target.presenceStatus === 'disconnected') {
      return {
        dot: 'bg-slate-400',
        cls: 'border-slate-400/40 bg-slate-800/80 text-slate-200',
        text: '⚪ فاقد الاتصال',
      };
    }
    if (target.presenceStatus === 'pm_closed' || target.pmDisabled) {
      return {
        dot: 'bg-rose-500',
        cls: 'border-rose-400/40 bg-rose-950/75 text-rose-200',
        text: '🔴 مغلق الخاص',
      };
    }
    if (target.presenceStatus === 'away' || target.isAway) {
      return {
        dot: 'bg-amber-400',
        cls: 'border-amber-400/40 bg-amber-950/75 text-amber-200',
        text: '🟡 بعيد حالياً',
      };
    }
    return {
      dot: 'bg-emerald-400',
      cls: 'border-emerald-400/40 bg-emerald-950/75 text-emerald-200',
      text: '🟢 متصل الآن',
    };
  })();

  const avgRating =
    target.ratingCount > 0
      ? (target.ratingSum / target.ratingCount).toFixed(1)
      : null;

  async function callModerationAction(payload: Record<string, unknown>) {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/moderation/action`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback(data.error || 'تعذر تنفيذ الإجراء');
        return null;
      }
      await onRefreshSync();
      return data;
    } finally {
      setBusy(false);
    }
  }

  async function handleBasicAction(key: 'like' | 'pm' | 'alert' | 'ignore') {
    setFeedback(null);
    if (key === 'pm') {
      onOpenPm(target);
      onClose();
      return;
    }
    if (key === 'alert') {
      setSubPanel('alert');
      return;
    }
    setBusy(true);
    try {
      if (key === 'like') {
        const res = await fetch(`/api/t/${encodeURIComponent(slug)}/moderation/like`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ targetMemberId: target.id }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; likesCount?: number };
        setFeedback(
          res.ok
            ? `تم إرسال إعجاب بنجاح (${data.likesCount ?? target.likesCount + 1})`
            : data.error || 'تعذر الإعجاب'
        );
        if (res.ok) await onRefreshSync();
      } else if (key === 'ignore') {
        const res = await fetch(`/api/t/${encodeURIComponent(slug)}/moderation/ignore`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ targetMemberId: target.id }),
        });
        const data = (await res.json().catch(() => ({}))) as { ignored?: boolean; error?: string };
        if (res.ok && typeof data.ignored === 'boolean') {
          onToggleLocalIgnore(target.id, data.ignored);
          setFeedback(data.ignored ? 'تم تجاهل العضو' : 'تم إلغاء التجاهل');
        } else {
          setFeedback(data.error || 'تعذر تعديل التجاهل');
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleExtendedClick(actionKey: string) {
    setFeedback(null);
    if (actionKey === 'send_gift' && onOpenGiftModal) {
      onOpenGiftModal(target);
      return;
    }

    switch (actionKey) {
      case 'reveal_nicks': {
        setBusy(true);
        try {
          const res = await fetch(
            `/api/t/${encodeURIComponent(slug)}/moderation/aliases/${target.id}`,
            { headers: buildTenantFetchHeaders() }
          );
          const data = (await res.json().catch(() => ({}))) as {
            aliases?: string[];
            error?: string;
          };
          if (!res.ok) {
            setFeedback(data.error || 'تعذر كشف النكات');
            return;
          }
          setAliasesResult(data.aliases ?? []);
          setSubPanel('reveal_nicks');
        } finally {
          setBusy(false);
        }
        return;
      }

      case 'inspect_history': {
        setBusy(true);
        try {
          const res = await fetch(
            `/api/t/${encodeURIComponent(slug)}/moderation/inspect/${target.id}`,
            { headers: buildTenantFetchHeaders() }
          );
          const data = (await res.json().catch(() => ({}))) as {
            previousNicks?: string[];
            bans?: Array<{ id: number; banType: string; reason: string | null; isActive: boolean }>;
            auditLogs?: Array<{ id: number; actorLabel: string; action: string; reason: string | null }>;
            error?: string;
          };
          if (!res.ok) {
            setFeedback(data.error || 'تعذر فحص السجل');
            return;
          }
          setInspectResult(data);
          setSubPanel('inspect_history');
        } finally {
          setBusy(false);
        }
        return;
      }

      case 'watch_user': {
        const res = await callModerationAction({
          action: 'watch_user',
          targetMemberId: target.id,
        });
        if (res) {
          setFeedback('تم تحديث حالة مراقبة العضو');
        }
        return;
      }

      case 'stealth_mode': {
        const res = await callModerationAction({
          action: 'stealth_mode',
          enabled: !viewer.isStealth,
        });
        if (res) {
          setFeedback(
            !viewer.isStealth ? 'تم تفعيل الوضع المخفي' : 'تم إلغاء الوضع المخفي'
          );
        }
        return;
      }

      case 'freeze_room': {
        const res = await callModerationAction({
          action: 'freeze_room',
          roomId: viewer.currentRoomId,
        });
        if (res) {
          setFeedback('تم تبديل حالة تجميد الغرفة');
        }
        return;
      }

      case 'delete_avatar': {
        const res = await callModerationAction({
          action: 'delete_avatar',
          targetMemberId: target.id,
          reason: 'صورة مخالفة',
        });
        if (res) setFeedback('تم حذف الصورة المخالفة');
        return;
      }

      case 'kick_room': {
        const res = await callModerationAction({
          action: 'kick_room',
          targetMemberId: target.id,
          roomId: target.currentRoomId,
          reason: 'طرد من الغرفة',
        });
        if (res) setFeedback('تم طرد العضو من الغرفة');
        return;
      }

      case 'kick_global': {
        const res = await callModerationAction({
          action: 'kick_global',
          targetMemberId: target.id,
          reason: 'طرد من الشات',
        });
        if (res) setFeedback('تم طرد العضو من الشات');
        return;
      }

      case 'delete_messages': {
        const res = await callModerationAction({
          action: 'delete_messages',
          targetMemberId: target.id,
          reason: 'مسح الرسائل المخالفة',
        });
        if (res) setFeedback('تم مسح رسائل العضو');
        return;
      }

      default:
        setSubPanel(actionKey);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        data-testid="member-context-menu"
        data-menu-mode={menu.mode}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl border border-white/15 bg-slate-900 shadow-2xl"
      >
        {/* Full-Bleed 1:1 Square Hero Portrait Header */}
        <div
          data-testid="member-hero-portrait"
          className="relative aspect-square w-full max-h-[380px] overflow-hidden border-b border-white/10 bg-slate-950"
        >
          {target.avatarMediaId ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/t/${slug}/media/${target.avatarMediaId}`}
                alt={target.nickname}
                data-testid="member-hero-avatar-img"
                className="h-full w-full object-cover object-center"
              />
              <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/60 via-black/25 to-transparent" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-900 via-slate-900/30 to-transparent" />
            </>
          ) : (
            <div
              className="flex h-full w-full items-center justify-center"
              style={{
                background: `radial-gradient(circle at 50% 42%, ${target.nickColor || '#38bdf8'}cc, ${target.nickColor || '#1e293b'}55 58%, #0f172a 100%)`,
              }}
            >
              <span className="select-none text-8xl font-black text-white/95 drop-shadow-[0_6px_24px_rgba(0,0,0,0.45)]">
                {getAvatarInitial(target.nickname)}
              </span>
            </div>
          )}

          {/* Floating Top Bar inside 1:1 Hero: Live Status Pill + Close Button */}
          <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-4 pt-3">
            <span
              data-testid="member-profile-status-pill"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold backdrop-blur-md ${presenceBadge.cls}`}
            >
              <span>{presenceBadge.text}</span>
            </span>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="rounded-xl bg-black/55 p-1.5 text-slate-100 backdrop-blur hover:bg-black/80 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5">
        {/* Identity, #Number, Country, Room Pill, Mention */}
        <div className="mb-4 border-b border-white/10 pb-4 text-center">
          <div className="flex items-center justify-center gap-1.5">
            {target.activeNameGiftSrc && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={target.activeNameGiftSrc}
                alt={target.activeNameGiftName || 'هدية'}
                title={target.activeNameGiftName || 'هدية اسم'}
                data-testid="profile-active-name-gift"
                className="h-8 w-8 shrink-0 object-contain drop-shadow"
              />
            )}
            {target.bannerMediaId ? (
              <div className="inline-flex items-center rounded-lg bg-white/95 px-2 py-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/t/${slug}/media/${target.bannerMediaId}`}
                  alt={target.decoratedNick}
                  className="h-7 max-w-[200px] object-contain"
                />
              </div>
            ) : (
              <h3
                className={`truncate text-lg font-extrabold ${nickGradClass}`}
                style={nickGradClass ? undefined : { color: target.nickColor || '#ffffff' }}
              >
                {target.decoratedNick}
              </h3>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
            {target.platformBadge === 'super_admin' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
                <Crown className="h-3 w-3" />
                إدارة المنصة
              </span>
            ) : target.platformBadge === 'support' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-0.5 text-[10px] font-bold text-cyan-300">
                <Headphones className="h-3 w-3" />
                دعم فني المنصة
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold"
                style={{
                  color: target.rankColor,
                  borderColor: `${target.rankColor}55`,
                  backgroundColor: `${target.rankColor}15`,
                }}
              >
                <Shield className="h-3 w-3" />
                {target.rankNameAr}
              </span>
            )}

            {/* Click-to-copy #MemberNumber */}
            {target.memberNumber && (
              <button
                type="button"
                data-testid="copy-member-number-btn"
                onClick={() => {
                  const txt = `#${target.memberNumber}`;
                  if (navigator.clipboard) {
                    void navigator.clipboard.writeText(txt).catch(() => {});
                  }
                  setCopiedNum(true);
                  setFeedback(`تم نسخ الرقم ${txt} ✅`);
                  window.setTimeout(() => setCopiedNum(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-amber-300 hover:bg-amber-500/25"
              >
                {copiedNum ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                <span>#{target.memberNumber}</span>
              </button>
            )}

            {/* Country Flag + Name */}
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-slate-950/70 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200">
              <CountryFlag code={target.country} size={16} />
              <span>{countryInfo.nameAr}</span>
            </span>

            <span className="text-[11px] text-slate-300 font-semibold">
              ❤️ {target.likesCount} • ⭐ {target.points}
              {avgRating ? ` • تقييم ${avgRating}` : ''}
            </span>
          </div>

          {target.statusBio && (
            <p className="mt-2 text-xs text-slate-300">{target.statusBio}</p>
          )}

          {/* Clickable Room Pill + Quick Mention Button */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {targetRoomObj ? (
              <button
                type="button"
                data-testid="profile-join-room-pill"
                onClick={() => {
                  if (onJoinRoom) {
                    onJoinRoom(targetRoomObj.id);
                    onClose();
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-[11px] font-bold text-sky-200 hover:bg-sky-500/25 transition"
              >
                <DoorOpen className="h-3.5 w-3.5" />
                <span>في غرفة: {targetRoomObj.name}</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-1.5 text-[11px] text-slate-400">
                خارج الغرف حالياً
              </span>
            )}

            {onQuickMention && target.id !== viewer.memberId && (
              <button
                type="button"
                data-testid="profile-quick-mention-btn"
                onClick={() => {
                  onQuickMention(target);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3 py-1.5 text-[11px] font-bold text-amber-200 hover:bg-amber-500/25 transition"
              >
                <AtSign className="h-3.5 w-3.5" />
                <span>منشن سريع</span>
              </button>
            )}
          </div>

          {Array.isArray(target.badgesJson) && target.badgesJson.length > 0 && (
            <div
              data-testid="member-header-badges"
              className="mt-2 flex flex-wrap justify-center gap-1"
            >
              {target.badgesJson.slice(0, 6).map((badge) => (
                <span
                  key={badge}
                  className="inline-flex items-center gap-0.5 rounded-full border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200"
                >
                  🏅 {badge}
                </span>
              ))}
            </div>
          )}

          {/* Luxury 3-Tab Switcher: الملف • اللحظات • المعرض */}
          <div
            data-testid="profile-tabs-bar"
            className="mt-4 grid grid-cols-3 gap-1.5 rounded-2xl border border-white/10 bg-slate-950/75 p-1"
          >
            <button
              type="button"
              data-testid="profile-tab-info"
              onClick={() => setProfileTab('info')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-extrabold transition ${
                profileTab === 'info'
                  ? 'bg-amber-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              <span>الملف</span>
            </button>
            <button
              type="button"
              data-testid="profile-tab-moments"
              onClick={() => {
                setProfileTab('moments');
                void loadMomentsAndGallery();
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-extrabold transition ${
                profileTab === 'moments'
                  ? 'bg-amber-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              <span>اللحظات</span>
              {moments.length > 0 && (
                <span
                  className={`rounded-full px-1.5 text-[10px] ${
                    profileTab === 'moments'
                      ? 'bg-slate-950/20 text-slate-950'
                      : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {moments.length}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="profile-tab-gallery"
              onClick={() => {
                setProfileTab('gallery');
                void loadMomentsAndGallery();
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-extrabold transition ${
                profileTab === 'gallery'
                  ? 'bg-amber-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>المعرض</span>
              {gallery.length > 0 && (
                <span
                  className={`rounded-full px-1.5 text-[10px] ${
                    profileTab === 'gallery'
                      ? 'bg-slate-950/20 text-slate-950'
                      : 'bg-sky-500/20 text-sky-300'
                  }`}
                >
                  {gallery.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Tab 2: اللحظات (Moments Timeline + Comments + Likes + Block Privacy) */}
        {profileTab === 'moments' && (
          <MemberMomentsTab
            slug={slug}
            targetMemberId={target.id}
            isSelf={isSelf}
            loading={momentsLoading}
            isBlockedViewer={isBlockedFromMoments}
            moments={moments}
            blockedUsers={blockedUsers}
            canPost={canPostMoments}
            lockReason={momentsLockReason}
            onMomentsChanged={loadMomentsAndGallery}
          />
        )}

        {/* Tab 3: المعرض (Unified Photos & Videos Grid + Fullscreen Lightbox) */}
        {profileTab === 'gallery' && (
          <MemberGalleryTab
            slug={slug}
            loading={momentsLoading}
            isBlockedViewer={isBlockedFromMoments}
            gallery={gallery}
          />
        )}

        {/* Tab 1: الملف (Profile Info, Rating, Actions & Staff Moderation) */}
        {profileTab === 'info' && (
          <>
        {/* Clean Self-View Quick CTA */}
        {isSelf && (
          <div className="mb-3">
            <button
              type="button"
              data-testid="self-share-moment-cta"
              onClick={() => setProfileTab('moments')}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-amber-400/45 bg-gradient-to-l from-amber-500/20 to-rose-500/15 py-2.5 text-xs font-extrabold text-amber-200 hover:from-amber-500/30 hover:to-rose-500/25 transition"
            >
              <Camera className="h-4 w-4 text-amber-300" />
              <span>شارك لحظة جديدة (صورة / فيديو) في ملفك ومعرضك ✨</span>
            </button>
          </div>
        )}

        {/* Name Gift Award Picker (for Staff holding SEND_GIFT) */}
        {canAwardNameGift && (
          <div className="mb-3">
            <button
              type="button"
              data-testid="open-award-name-gift-btn"
              onClick={() =>
                setSubPanel((prev) => (prev === 'award_name_gift' ? null : 'award_name_gift'))
              }
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-amber-400/45 bg-gradient-to-l from-amber-500/20 to-fuchsia-500/20 py-2 text-xs font-extrabold text-amber-200 hover:from-amber-500/30 hover:to-fuchsia-500/30 transition"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span>
                {target.activeNameGiftName
                  ? `تغيير هدية الاسم (الحالية: ${target.activeNameGiftName})`
                  : 'منح هدية اسم متحركة أمام الاسم'}
              </span>
            </button>

            {subPanel === 'award_name_gift' && (
              <div
                data-testid="award-name-gift-picker"
                className="mt-2 rounded-2xl border border-amber-400/35 bg-slate-950/90 p-3 space-y-2.5"
              >
                {nameGifts.length === 0 ? (
                  <p className="text-center text-xs text-slate-400 py-2">
                    لا توجد هدايا أسماء مرفوعة بعد — يمكن رفعها من لوحة الإدارة » هدايا الأسماء المتحركة
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-2 max-h-40 overflow-y-auto">
                      {nameGifts.map((ng) => {
                        const isSelected = target.activeNameGiftId === ng.id;
                        return (
                          <button
                            key={ng.id}
                            type="button"
                            disabled={busy}
                            data-testid={`award-name-gift-item-${ng.id}`}
                            onClick={async () => {
                              const res = await callModerationAction({
                                action: 'award_name_gift',
                                targetMemberId: target.id,
                                nameGiftId: ng.id,
                                roomId: target.currentRoomId ?? viewer.currentRoomId,
                                silent: silentNameGift,
                              });
                              if (res) {
                                setFeedback(`تم منح هدية الاسم «${ng.name}» بنجاح ✨`);
                                setSubPanel(null);
                              }
                            }}
                            className={`flex flex-col items-center gap-1 rounded-xl border p-2 text-center transition ${
                              isSelected
                                ? 'border-amber-400 bg-amber-500/20'
                                : 'border-white/10 bg-slate-900 hover:border-amber-400/50'
                            }`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={ng.src}
                              alt={ng.name}
                              className="h-7 w-7 object-contain"
                            />
                            <span className="truncate w-full text-[10px] font-bold text-slate-200">
                              {ng.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={silentNameGift}
                          onChange={(e) => setSilentNameGift(e.target.checked)}
                          className="accent-amber-500"
                        />
                        <span>منح صامت (بدون إعلان في الغرفة)</span>
                      </label>

                      {target.activeNameGiftId && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            const res = await callModerationAction({
                              action: 'award_name_gift',
                              targetMemberId: target.id,
                              nameGiftId: null,
                            });
                            if (res) {
                              setFeedback('تمت إزالة هدية الاسم');
                              setSubPanel(null);
                            }
                          }}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10px] font-bold text-rose-300 hover:bg-rose-500/25"
                        >
                          إزالة هدية الاسم
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* M5 Rating Slot */}
        {memberCardRatingSlot && (
          <div className="mb-3">{memberCardRatingSlot(target)}</div>
        )}

        {/* Direct Quick Likes Control for Moderators holding ADJUST_POINTS (Bit 12) */}
        {canAdjustLikesHere && (
          <div className="mb-3">
            <button
              type="button"
              data-testid="quick-adjust-likes-btn"
              onClick={() => {
                setExactLikesInput(String(target.likesCount));
                setExactPointsInput(String(target.points));
                setSubPanel((prev) => (prev === 'quick_likes' ? null : 'quick_likes'));
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-rose-400/50 bg-gradient-to-l from-rose-500/20 to-amber-500/20 py-2 text-xs font-extrabold text-rose-200 hover:from-rose-500/30 hover:to-amber-500/30 transition"
            >
              <Heart className="h-3.5 w-3.5 fill-rose-400 text-rose-400" />
              <span>تغيير عدد اللايكات للعضو (الحالي: {target.likesCount} ❤️)</span>
            </button>

            {subPanel === 'quick_likes' && (
              <div className="mt-2 rounded-2xl border border-rose-500/40 bg-slate-950/90 p-3.5 space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {[1, 5, 10, 25, 50, -5].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const res = await callModerationAction({
                          action: 'adjust_points',
                          targetMemberId: target.id,
                          likesDelta: delta,
                          pointsDelta: 0,
                        });
                        if (res) {
                          setFeedback(`تم تعديل اللايكات (${delta > 0 ? `+${delta}` : delta})`);
                          setExactLikesInput(String(Math.max(0, target.likesCount + delta)));
                        }
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition ${
                        delta > 0
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                      }`}
                    >
                      {delta > 0 ? `+${delta}` : delta} ❤️
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      تعيين عدد اللايكات مباشرة
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={exactLikesInput}
                      onChange={(e) => setExactLikesInput(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-1.5 text-xs font-bold text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      تعيين النقاط مباشرة
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={exactPointsInput}
                      onChange={(e) => setExactPointsInput(e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-1.5 text-xs font-bold text-white"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'adjust_points',
                      targetMemberId: target.id,
                      setLikes: Number(exactLikesInput || 0),
                      setPoints: Number(exactPointsInput || 0),
                    });
                    if (res) {
                      setFeedback(`تم تعيين رصيد اللايكات إلى ${exactLikesInput} بنجاح`);
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-rose-600 py-2 text-xs font-extrabold text-white hover:bg-rose-500"
                >
                  حفظ عدد اللايكات والنقاط الجديد
                </button>
              </div>
            )}
          </div>
        )}

        {/* Quick WebRTC Call Buttons (with smart motivational like-gate guidance!) */}
        {!isSelf && !isIgnored && (
          <div className="mb-3 space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const reqLikes = getRequiredLikesForFeature(likeRequirements, 'voiceCall');
                  const bypass =
                    viewer.platformRole === 'super_admin' || viewer.rankWeight >= 50;
                  if (!bypass && reqLikes > 0 && viewer.likesCount < reqLikes) {
                    setFeedback(
                      buildMotivationalUnlockMessage({
                        feature: 'voiceCall',
                        isGuest: viewer.isGuest,
                        currentLikes: viewer.likesCount,
                        requiredLikes: reqLikes,
                      })
                    );
                    return;
                  }
                  onStartCall(target, 'audio');
                  onClose();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25 transition"
              >
                <Phone className="h-3.5 w-3.5" />
                <span>اتصال صوتي</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const reqLikes = getRequiredLikesForFeature(likeRequirements, 'videoCall');
                  const bypass =
                    viewer.platformRole === 'super_admin' || viewer.rankWeight >= 50;
                  if (!bypass && reqLikes > 0 && viewer.likesCount < reqLikes) {
                    setFeedback(
                      buildMotivationalUnlockMessage({
                        feature: 'videoCall',
                        isGuest: viewer.isGuest,
                        currentLikes: viewer.likesCount,
                        requiredLikes: reqLikes,
                      })
                    );
                    return;
                  }
                  onStartCall(target, 'video');
                  onClose();
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/15 py-2 text-xs font-bold text-indigo-300 hover:bg-indigo-500/25 transition"
              >
                <Video className="h-3.5 w-3.5" />
                <span>مكالمة فيديو</span>
              </button>
            </div>

            {!viewer.isGuest && (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  data-testid="gift-likes-friend-toggle-btn"
                  onClick={() =>
                    setSubPanel((prev) => (prev === 'gift_likes_friend' ? null : 'gift_likes_friend'))
                  }
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 py-1.5 text-[11px] font-extrabold text-amber-200 hover:bg-amber-500/25 transition"
                >
                  <Gift className="h-3.5 w-3.5" />
                  <span>إهداء لايكات بنقاطي 🎁</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="toggle-block-target-moments-btn"
                  onClick={() => void handleToggleBlockTargetFromMyMoments()}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-[11px] font-bold transition ${
                    isTargetBlockedByMe
                      ? 'border-rose-400/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                      : 'border-white/10 bg-slate-950/60 text-slate-300 hover:border-amber-400/40 hover:text-amber-200'
                  }`}
                >
                  <ShieldOff className="h-3.5 w-3.5" />
                  <span>
                    {isTargetBlockedByMe ? 'فك حظر لحظاتي' : 'حظر من لحظاتي'}
                  </span>
                </button>
              </div>
            )}

            {subPanel === 'gift_likes_friend' && (
              <div
                data-testid="gift-likes-friend-panel"
                className="rounded-xl border border-amber-400/35 bg-slate-950/90 p-3 space-y-2"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-amber-200">
                    أهدِ باقة لايكات إلى {target.decoratedNick} من نقاطك (رصيدك: ⭐ {viewer.points})
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[1, 5, 10, 20].map((qty) => (
                    <button
                      key={qty}
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await fetch(
                            `/api/t/${encodeURIComponent(slug)}/rewards`,
                            {
                              method: 'POST',
                              headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
                              body: JSON.stringify({
                                action: 'exchange_points_to_likes',
                                likesQty: qty,
                                targetMemberId: target.id,
                                roomId: target.currentRoomId ?? viewer.currentRoomId,
                              }),
                            }
                          );
                          const d = (await res.json().catch(() => ({}))) as {
                            error?: string;
                            message?: string;
                          };
                          setFeedback(
                            res.ok
                              ? d.message || `تم إهداء ${qty} لايك بنجاح ❤️`
                              : d.error || 'تعذر الإهداء'
                          );
                          if (res.ok) {
                            setSubPanel(null);
                            await onRefreshSync();
                          }
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="rounded-lg border border-rose-400/35 bg-rose-500/15 py-1.5 text-[11px] font-extrabold text-rose-200 hover:bg-rose-500/25"
                    >
                      +{qty} ❤️
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {feedback && (
          <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
            {feedback}
          </div>
        )}

        {/* STRICTLY 4 BASIC BUTTONS (hidden on clean Self-View!) */}
        {!isSelf && (
        <div
          data-testid="member-basic-actions"
          className="grid grid-cols-2 gap-2"
        >
          {menu.basicActions.map((opt) => {
            const label =
              opt.key === 'ignore'
                ? isIgnored
                  ? 'إلغاء التجاهل'
                  : 'تجاهل'
                : opt.labelAr;

            return (
              <button
                key={opt.key}
                type="button"
                disabled={busy}
                data-testid={`member-action-${opt.key}`}
                onClick={() => handleBasicAction(opt.key)}
                className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-slate-950/75 px-3 py-2.5 text-xs font-bold text-slate-100 hover:border-amber-400/50 hover:bg-slate-800 transition disabled:opacity-50"
              >
                {opt.key === 'like' && <Heart className="h-3.5 w-3.5 text-rose-400" />}
                {opt.key === 'pm' && <MessageCircle className="h-3.5 w-3.5 text-indigo-400" />}
                {opt.key === 'alert' && <Bell className="h-3.5 w-3.5 text-amber-400" />}
                {opt.key === 'ignore' && <EyeOff className="h-3.5 w-3.5 text-slate-400" />}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        )}

        {/* Alert inline form */}
        {subPanel === 'alert' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const res = await fetch(
                  `/api/t/${encodeURIComponent(slug)}/moderation/alert`,
                  {
                    method: 'POST',
                    headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
                    body: JSON.stringify({
                      targetMemberId: target.id,
                      message: alertText.trim(),
                    }),
                  }
                );
                const data = (await res.json().catch(() => ({}))) as { error?: string };
                setFeedback(res.ok ? 'تم إرسال التنبيه للعضو' : data.error || 'تعذر إرسال التنبيه');
                if (res.ok) {
                  setAlertText('');
                  setSubPanel(null);
                }
              } finally {
                setBusy(false);
              }
            }}
            className="mt-3 flex gap-2"
          >
            <input
              type="text"
              required
              maxLength={255}
              value={alertText}
              onChange={(e) => setAlertText(e.target.value)}
              placeholder="اكتب رسالة التنبيه..."
              className="flex-1 rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs text-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white"
            >
              إرسال
            </button>
          </form>
        )}

        {/* COMPACT UNIFIED MODERATION GRID (No section headings; excludes stealth/create_temp_room/freeze_room which belong in Settings & Rooms!) */}
        {menu.mode === 'extended' && !isSelf && (
          <div data-testid="member-extended-groups" className="mt-4 space-y-3 border-t border-white/10 pt-3.5">
            {(() => {
              const EXCLUDED_PROFILE_ACTIONS = new Set([
                'stealth_mode',
                'create_temp_room',
                'freeze_room',
              ]);
              const flatActions = menu.extendedGroups
                .flatMap((g) => g.actions)
                .filter((act) => !EXCLUDED_PROFILE_ACTIONS.has(act.key));
              if (flatActions.length === 0) return null;
              return (
                <div
                  data-testid="member-permissions-flat-grid"
                  className="grid grid-cols-2 sm:grid-cols-3 gap-1.5"
                >
                  {flatActions.map((act) => (
                    <button
                      key={act.key}
                      type="button"
                      disabled={busy}
                      data-testid={`member-ext-${act.key}`}
                      onClick={() => handleExtendedClick(act.key)}
                      className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/65 px-2.5 py-2 text-[11px] font-semibold text-slate-200 hover:border-amber-400/50 hover:bg-slate-800 transition text-right"
                    >
                      {act.key === 'ban_user' && <Ban className="h-3.5 w-3.5 text-rose-400 shrink-0" />}
                      {act.key === 'kick_room' && <UserX className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                      {act.key === 'kick_global' && <UserX className="h-3.5 w-3.5 text-rose-400 shrink-0" />}
                      {act.key === 'delete_messages' && <Trash2 className="h-3.5 w-3.5 text-rose-400 shrink-0" />}
                      {act.key === 'mute_user' && <VolumeX className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                      {act.key === 'mic_control' && <Mic className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                      {act.key === 'delete_avatar' && <Trash2 className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                      {act.key === 'reveal_nicks' && <Eye className="h-3.5 w-3.5 text-cyan-400 shrink-0" />}
                      {act.key === 'change_nick' && <Sparkles className="h-3.5 w-3.5 text-pink-400 shrink-0" />}
                      {act.key === 'inspect_history' && <History className="h-3.5 w-3.5 text-indigo-400 shrink-0" />}
                      {act.key === 'watch_user' && <Eye className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                      {act.key === 'change_rank' && <UserCog className="h-3.5 w-3.5 text-purple-400 shrink-0" />}
                      {act.key === 'adjust_points' && <Star className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                      {act.key === 'force_pm' && <Lock className="h-3.5 w-3.5 text-indigo-400 shrink-0" />}
                      {act.key === 'send_announcement' && <Megaphone className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                      {act.key === 'send_gift' && <Gift className="h-3.5 w-3.5 text-pink-400 shrink-0" />}
                      {act.key === 'official_warn' && <Bell className="h-3.5 w-3.5 text-rose-400 shrink-0" />}
                      {act.key === 'ghost_whisper' && <Sparkles className="h-3.5 w-3.5 text-purple-400 shrink-0" />}
                      {act.key === 'move_user' && <Shield className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                      <span className="truncate">{act.labelAr}</span>
                    </button>
                  ))}
                </div>
              );
            })()}

            {/* Sub-panels for parameterized extended actions */}
            {subPanel === 'ban_user' && (
              <div className="rounded-2xl border border-rose-500/30 bg-slate-950/80 p-3.5 space-y-2.5">
                <h5 className="text-xs font-bold text-rose-300">حظر / باند العضو</h5>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={banType}
                    onChange={(e) => setBanType(e.target.value as typeof banType)}
                    className="rounded-lg border border-white/10 bg-slate-900 px-2.5 py-2 text-xs text-white"
                  >
                    <option value="combined">حظر شامل (حساب+IP+جهاز)</option>
                    <option value="account">حساب فقط</option>
                    <option value="ip">IP فقط</option>
                    <option value="device">بصمة الجهاز فقط</option>
                  </select>
                  <select
                    value={banMinutes}
                    onChange={(e) => setBanMinutes(Number(e.target.value))}
                    className="rounded-lg border border-white/10 bg-slate-900 px-2.5 py-2 text-xs text-white"
                  >
                    <option value={60}>ساعة واحدة</option>
                    <option value={1440}>يوم واحد</option>
                    <option value={10080}>أسبوع</option>
                    <option value={0}>حظر دائم</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                  placeholder="سبب الحظر..."
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'ban_user',
                      targetMemberId: target.id,
                      banType,
                      durationMinutes: banMinutes > 0 ? banMinutes : null,
                      reason: reasonText || 'مخالفة قوانين الشات',
                    });
                    if (res) {
                      setFeedback('تم تنفيذ الحظر بنجاح');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-rose-600 py-2 text-xs font-bold text-white"
                >
                  تأكيد الحظر
                </button>
              </div>
            )}

            {subPanel === 'mute_user' && (
              <div className="rounded-2xl border border-amber-500/30 bg-slate-950/80 p-3.5 space-y-2.5">
                <h5 className="text-xs font-bold text-amber-300">كتم كتابي مؤقت</h5>
                <select
                  value={muteMinutes}
                  onChange={(e) => setMuteMinutes(Number(e.target.value))}
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  <option value={5}>5 دقائق</option>
                  <option value={15}>15 دقيقة</option>
                  <option value={60}>ساعة واحدة</option>
                  <option value={1440}>24 ساعة</option>
                  <option value={0}>فك الكتم</option>
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'mute_user',
                      targetMemberId: target.id,
                      durationMinutes: muteMinutes,
                    });
                    if (res) {
                      setFeedback('تم تحديث حالة الكتم');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-amber-600 py-2 text-xs font-bold text-white"
                >
                  تطبيق الكتم
                </button>
              </div>
            )}

            {subPanel === 'change_nick' && (
              <div className="rounded-2xl border border-pink-500/30 bg-slate-950/80 p-3.5 space-y-2.5">
                <h5 className="text-xs font-bold text-pink-300">تغيير النك والزخرفة وبنر الاسم</h5>
                <input
                  type="text"
                  value={newNick}
                  onChange={(e) => setNewNick(e.target.value)}
                  placeholder="الاسم المستعار الجديد"
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <input
                  type="text"
                  value={newDecorated}
                  onChange={(e) => setNewDecorated(e.target.value)}
                  placeholder="الاسم المزخرف"
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900/70 p-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-pink-500/40 bg-pink-500/15 px-2.5 py-1.5 text-[11px] font-bold text-pink-200 hover:bg-pink-500/25">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingBanner ? 'جاري الرفع...' : 'رفع بنر اسم خاص للعضو'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      disabled={uploadingBanner}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setUploadingBanner(true);
                        try {
                          const up = await uploadTenantMediaClient(slug, 'banner', f);
                          setMemberBannerMediaId(up.id);
                          setFeedback('تم رفع البنر — اضغط حفظ لتطبيقه');
                        } catch (err) {
                          setFeedback(err instanceof Error ? err.message : 'فشل رفع البنر');
                        } finally {
                          setUploadingBanner(false);
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                  {memberBannerMediaId && (
                    <div className="flex items-center gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/t/${slug}/media/${memberBannerMediaId}`}
                        alt="معاينة البنر"
                        className="h-6 max-w-[130px] rounded bg-white px-1 object-contain"
                      />
                      <button
                        type="button"
                        onClick={() => setMemberBannerMediaId(null)}
                        className="text-[11px] text-rose-400 hover:underline"
                      >
                        إزالة
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'change_nick',
                      targetMemberId: target.id,
                      newNickname: newNick,
                      newDecoratedNick: newDecorated,
                      nameBannerMediaId: memberBannerMediaId,
                    });
                    if (res) {
                      setFeedback('تم حفظ الاسم والبنر بنجاح');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-pink-600 py-2 text-xs font-bold text-white"
                >
                  حفظ النك والبنر
                </button>
              </div>
            )}

            {subPanel === 'change_rank' && (
              <div className="rounded-2xl border border-purple-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-purple-300">تغيير الرتبة والمدة</h5>
                <select
                  value={selectedRankId}
                  onChange={(e) => setSelectedRankId(Number(e.target.value))}
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  {ranks
                    .filter((r) => viewer.platformRole === 'super_admin' || r.weight < viewer.rankWeight)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nameAr} (وزن {r.weight})
                      </option>
                    ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={rankDays}
                  onChange={(e) => setRankDays(e.target.value)}
                  placeholder="المدة بالأيام (اتركه فارغاً للدائم)"
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'change_rank',
                      targetMemberId: target.id,
                      rankId: selectedRankId,
                      durationDays: rankDays ? Number(rankDays) : null,
                    });
                    if (res) {
                      setFeedback('تم تحديث الرتبة بنجاح');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-purple-600 py-2 text-xs font-bold text-white"
                >
                  تطبيق الرتبة
                </button>
              </div>
            )}

            {subPanel === 'ghost_whisper' && (
              <div className="rounded-2xl border border-purple-500/40 bg-purple-950/50 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-purple-200">
                  🤫 همسة سرية داخل الشات العام (تظهر لك ولـ {target.decoratedNick} فقط)
                </h5>
                <input
                  type="text"
                  maxLength={500}
                  value={whisperText}
                  onChange={(e) => setWhisperText(e.target.value)}
                  placeholder="اكتب همستك السرية..."
                  className="w-full rounded-lg border border-purple-400/30 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  disabled={busy || !whisperText.trim()}
                  onClick={async () => {
                    setBusy(true);
                    setFeedback(null);
                    try {
                      const res = await fetch(
                        `/api/t/${encodeURIComponent(slug)}/messages`,
                        {
                          method: 'POST',
                          headers: buildTenantFetchHeaders({
                            'content-type': 'application/json',
                          }),
                          body: JSON.stringify({
                            roomId: viewer.currentRoomId,
                            kind: 'text',
                            content: whisperText.trim(),
                            whisperTargetMemberId: target.id,
                          }),
                        }
                      );
                      const data = (await res.json().catch(() => ({}))) as { error?: string };
                      if (!res.ok) {
                        setFeedback(data.error || 'تعذر إرسال الهمسة');
                        return;
                      }
                      setWhisperText('');
                      setSubPanel(null);
                      setFeedback('تم إرسال الهمسة السرية في الشات العام بنجاح 🤫');
                      await onRefreshSync();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="w-full rounded-xl bg-purple-600 py-2 text-xs font-extrabold text-white hover:bg-purple-500 disabled:opacity-50"
                >
                  إرسال الهمسة السرية 🤫
                </button>
              </div>
            )}

            {subPanel === 'adjust_points' && (
              <div className="rounded-2xl border border-amber-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-amber-300">تعديل اللايكات والنقاط</h5>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    value={likesDelta}
                    onChange={(e) => setLikesDelta(Number(e.target.value))}
                    placeholder="فرق اللايكات"
                    className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="number"
                    value={pointsDelta}
                    onChange={(e) => setPointsDelta(Number(e.target.value))}
                    placeholder="فرق النقاط"
                    className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'adjust_points',
                      targetMemberId: target.id,
                      likesDelta,
                      pointsDelta,
                    });
                    if (res) {
                      setFeedback('تم تعديل الرصيد');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-amber-600 py-2 text-xs font-bold text-white"
                >
                  حفظ التعديل
                </button>
              </div>
            )}

            {subPanel === 'move_user' && (
              <div className="rounded-2xl border border-emerald-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-emerald-300">نقل العضو لغرفة أخرى</h5>
                <select
                  value={targetRoomId}
                  onChange={(e) => setTargetRoomId(Number(e.target.value))}
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'move_user',
                      targetMemberId: target.id,
                      targetRoomId,
                    });
                    if (res) {
                      setFeedback('تم نقل العضو للغرفة');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white"
                >
                  نقل الآن
                </button>
              </div>
            )}

            {subPanel === 'send_announcement' && (
              <div className="rounded-2xl border border-amber-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-amber-300">إرسال إعلان عام</h5>
                <textarea
                  rows={2}
                  value={announcementText}
                  onChange={(e) => setAnnouncementText(e.target.value)}
                  placeholder="نص الإعلان..."
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={supersOnly}
                    onChange={(e) => setSupersOnly(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>إعلان خاص للإدارة والسوابر فقط</span>
                </label>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'send_announcement',
                      message: announcementText,
                      supersOnly,
                      roomId: viewer.currentRoomId,
                    });
                    if (res) {
                      setFeedback('تم إرسال الإعلان');
                      setAnnouncementText('');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-amber-600 py-2 text-xs font-bold text-white"
                >
                  نشر الإعلان
                </button>
              </div>
            )}

            {subPanel === 'send_gift' && (
              <div className="rounded-2xl border border-pink-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-pink-300">إرسال هدية للعضو</h5>
                <select
                  value={selectedGiftId}
                  onChange={(e) => setSelectedGiftId(Number(e.target.value))}
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  {gifts.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.iconEmoji} {g.name} (+{g.pointsValue} نقطة)
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={giftNote}
                  onChange={(e) => setGiftNote(e.target.value)}
                  placeholder="إهداء مع الهدية (اختياري)..."
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'send_gift',
                      targetMemberId: target.id,
                      giftId: selectedGiftId,
                      roomId: target.currentRoomId ?? viewer.currentRoomId,
                      note: giftNote,
                    });
                    if (res) {
                      setFeedback('تم إرسال الهدية بنجاح');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-pink-600 py-2 text-xs font-bold text-white"
                >
                  إرسال الهدية
                </button>
              </div>
            )}

            {subPanel === 'official_warn' && (
              <div className="rounded-2xl border border-rose-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-rose-300">تنبيه إداري رسمي</h5>
                <input
                  type="text"
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                  placeholder="نص التحذير الرسمي..."
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'official_warn',
                      targetMemberId: target.id,
                      message: reasonText,
                    });
                    if (res) {
                      setFeedback('تم إرسال التحذير الرسمي');
                      setReasonText('');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-rose-600 py-2 text-xs font-bold text-white"
                >
                  إرسال التحذير
                </button>
              </div>
            )}

            {subPanel === 'force_pm' && (
              <div className="rounded-2xl border border-indigo-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-indigo-300">فتح الخاص الإجباري</h5>
                <input
                  type="text"
                  value={forcePmText}
                  onChange={(e) => setForcePmText(e.target.value)}
                  placeholder="رسالة خاصة (تتجاوز تعطيل الخاص)..."
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'force_pm',
                      targetMemberId: target.id,
                      content: forcePmText,
                    });
                    if (res) {
                      setFeedback('تم إرسال الرسالة الخاصة الإجبارية');
                      setForcePmText('');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white"
                >
                  إرسال خاص إجباري
                </button>
              </div>
            )}

            {subPanel === 'create_temp_room' && (
              <div className="rounded-2xl border border-purple-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-purple-300">إنشاء غرفة مؤقتة</h5>
                <input
                  type="text"
                  value={tempRoomName}
                  onChange={(e) => setTempRoomName(e.target.value)}
                  placeholder="اسم الغرفة المؤقتة..."
                  className="w-full rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await callModerationAction({
                      action: 'create_temp_room',
                      name: tempRoomName,
                    });
                    if (res) {
                      setFeedback('تم إنشاء الغرفة المؤقتة');
                      setTempRoomName('');
                      setSubPanel(null);
                    }
                  }}
                  className="w-full rounded-xl bg-purple-600 py-2 text-xs font-bold text-white"
                >
                  إنشاء الغرفة
                </button>
              </div>
            )}

            {subPanel === 'mic_control' && (
              <div className="rounded-2xl border border-emerald-500/30 bg-slate-950/80 p-3.5 space-y-2">
                <h5 className="text-xs font-bold text-emerald-300">تحكم مايكات الغرفة الحالية</h5>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/mic`, {
                        method: 'POST',
                        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
                        body: JSON.stringify({
                          action: 'mute_all',
                          roomId: viewer.currentRoomId,
                        }),
                      });
                      setFeedback(res.ok ? 'تم كتم جميع المايكات' : 'تعذر كتم المايكات');
                      await onRefreshSync();
                    }}
                    className="rounded-xl bg-amber-600 py-2 text-xs font-bold text-white"
                  >
                    كتم مايكات الغرفة
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubPanel(null)}
                    className="rounded-xl border border-white/15 py-2 text-xs text-slate-300"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            )}

            {subPanel === 'reveal_nicks' && aliasesResult && (
              <div
                data-testid="reveal-aliases-box"
                className="rounded-2xl border border-cyan-500/30 bg-slate-950/80 p-3.5"
              >
                <h5 className="mb-2 text-xs font-bold text-cyan-300">
                  النكات والأسماء المستعارة المكتشفة ({aliasesResult.length})
                </h5>
                <div className="flex flex-wrap gap-1.5">
                  {aliasesResult.map((alias, idx) => (
                    <span
                      key={`${alias}-${idx}`}
                      className="rounded-full border border-cyan-500/30 bg-cyan-500/15 px-2.5 py-0.5 text-[11px] text-cyan-100"
                    >
                      {alias}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {subPanel === 'inspect_history' && inspectResult && (
              <div
                data-testid="inspect-history-box"
                className="rounded-2xl border border-indigo-500/30 bg-slate-950/80 p-3.5 space-y-2 text-xs"
              >
                <h5 className="font-bold text-indigo-300">ملف وسجل المخالفات</h5>
                <p className="text-slate-300">
                  النكات السابقة:{' '}
                  {(inspectResult.previousNicks ?? []).join('، ') || 'لا يوجد'}
                </p>
                <p className="text-slate-300">
                  سجلات الحظر: {(inspectResult.bans ?? []).length} • إجراءات التدقيق:{' '}
                  {(inspectResult.auditLogs ?? []).length}
                </p>
              </div>
            )}
          </div>
        )}
          </>
        )}
        </div>
      </div>
    </div>
  );
}
