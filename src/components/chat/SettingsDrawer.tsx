'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { getAvatarInitial } from '@/lib/avatar-initial';
import {
  Camera,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Megaphone,
  Palette,
  Send,
  Settings,
  Shield,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  CHAT_FONT_OPTIONS,
  MAX_CHAT_FONT_SIZE,
  MIN_CHAT_FONT_SIZE,
  resolveChatFontCss,
} from '@/lib/chat-fonts';
import {
  getNickGradientClass,
  NICK_GRADIENT_PRESETS,
  type NickGradientKey,
} from '@/lib/name-gradients';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import { uploadTenantMediaClient } from './media-client';
import type { SerializableViewer } from './types';

export type ChatStyleOverride =
  | 'auto'
  | 'classic-banoota'
  | 'khaleej-classic'
  | 'royal-dark'
  | 'royal-gold'
  | 'rose-banoota'
  | 'tech-blue'
  | 'emerald-night';

interface SettingsDrawerProps {
  slug: string;
  viewer: SerializableViewer;
  activeRoomId?: number | null;
  primaryColor: string;
  isClassic?: boolean;
  isKhaleej?: boolean;
  styleOverride?: ChatStyleOverride;
  onChangeStyleOverride?: (mode: ChatStyleOverride) => void;
  fontFamily?: string;
  fontSize?: number;
  uiZoom?: number;
  ultraCompact?: boolean;
  tapToRevealMedia?: boolean;
  keepScreenAwake?: boolean;
  soundsMuted?: boolean;
  onChangeFontFamily?: (fontId: string) => void;
  onChangeFontSize?: (sizePx: number) => void;
  onChangeUiZoom?: (zoomPct: number) => void;
  onChangeUltraCompact?: (enabled: boolean) => void;
  onChangeTapToRevealMedia?: (enabled: boolean) => void;
  onChangeKeepScreenAwake?: (enabled: boolean) => void;
  onChangeSoundsMuted?: (muted: boolean) => void;
  onOpenStore?: () => void;
  onClose: () => void;
  onRefreshSync: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function SettingsDrawer({
  slug,
  viewer,
  activeRoomId = null,
  primaryColor,
  isClassic = false,
  isKhaleej = false,
  styleOverride = 'auto',
  onChangeStyleOverride,
  fontFamily = 'cairo',
  fontSize = 14,
  uiZoom = 100,
  ultraCompact = false,
  tapToRevealMedia = false,
  keepScreenAwake = false,
  soundsMuted = false,
  onChangeFontFamily,
  onChangeFontSize,
  onChangeUiZoom,
  onChangeUltraCompact,
  onChangeTapToRevealMedia,
  onChangeKeepScreenAwake,
  onChangeSoundsMuted,
  onOpenStore,
  onClose,
  onRefreshSync,
  onLogout,
}: SettingsDrawerProps) {
  const [decoratedNick, setDecoratedNick] = useState(viewer.decoratedNick);
  const [statusBio, setStatusBio] = useState(viewer.statusBio ?? '');
  const [nickColor, setNickColor] = useState(viewer.nickColor);
  const [msgColor, setMsgColor] = useState(viewer.msgColor);
  const [rowBgColor, setRowBgColor] = useState(viewer.rowBgColor ?? '');
  const [nickGradient, setNickGradient] = useState<string>(viewer.nickGradient ?? '');
  const [pmDisabled, setPmDisabled] = useState(viewer.pmDisabled);
  const [alertsDisabled, setAlertsDisabled] = useState(viewer.alertsDisabled);
  const [isAway, setIsAway] = useState(Boolean(viewer.isAway));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const isLight = isClassic || isKhaleej;
  const canUseGradient = Boolean(viewer.canUseAnimatedGradient);

  // Quick inline announcement form (for SEND_ANNOUNCEMENT holders)
  const [annTitle, setAnnTitle] = useState('إعلان');
  const [annContent, setAnnContent] = useState('');
  const [annTitleColor, setAnnTitleColor] = useState('#dc2626');
  const [annTextColor, setAnnTextColor] = useState('#1e3a8a');
  const [annBgColor, setAnnBgColor] = useState('#eff6ff');
  const [annScope, setAnnScope] = useState<'current' | 'all'>('all');
  const [annSending, setAnnSending] = useState(false);

  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const canStealth = hasPermission(viewerActor, 'STEALTH_MODE');
  const canAdminPanel = hasPermission(viewerActor, 'ADMIN_PANEL');
  const canAnnounce =
    viewer.platformRole === 'super_admin' ||
    hasPermission(viewerActor, 'SEND_ANNOUNCEMENT');

  async function handlePublishQuickAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!annContent.trim() || annSending) return;
    setAnnSending(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/announcements`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          title: annTitle.trim() || 'إعلان',
          content: annContent.trim(),
          titleColor: annTitleColor,
          textColor: annTextColor,
          bgColor: annBgColor,
          targetScope: annScope,
          roomId: activeRoomId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setNotice(data.error || 'تعذر نشر الإعلان');
        return;
      }
      setAnnContent('');
      setNotice('تم نشر الإعلان في ساحة الدردشة بنجاح');
      await onRefreshSync();
    } finally {
      setAnnSending(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/auth/profile`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          decoratedNick: decoratedNick.trim(),
          statusBio: statusBio.trim() || null,
          nickColor,
          msgColor,
          rowBgColor: rowBgColor.trim() || null,
          ...(canUseGradient ? { nickGradient: nickGradient || null } : {}),
          fontFamily,
          fontSize,
          pmDisabled,
          alertsDisabled,
          isAway,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setNotice(data.error || 'تعذر حفظ الإعدادات');
        return;
      }
      setNotice('تم حفظ الإعدادات بنجاح');
      await onRefreshSync();
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSaving(true);
    setNotice(null);
    try {
      const uploaded = await uploadTenantMediaClient(slug, 'avatar', file);
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/auth/profile`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ avatarMediaId: uploaded.id }),
      });
      if (res.ok) {
        setNotice('تم تحديث الصورة الشخصية');
        await onRefreshSync();
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'فشل رفع الصورة');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAvatar() {
    setSaving(true);
    try {
      await fetch(`/api/t/${encodeURIComponent(slug)}/auth/profile`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ avatarMediaId: null }),
      });
      setNotice('تم حذف الصورة الشخصية');
      await onRefreshSync();
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStealth() {
    setSaving(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/moderation/action`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'stealth_mode',
          enabled: !viewer.isStealth,
        }),
      });
      if (res.ok) {
        setNotice(
          !viewer.isStealth ? 'تم تفعيل الوضع المخفي' : 'تم إلغاء الوضع المخفي'
        );
        await onRefreshSync();
      }
    } finally {
      setSaving(false);
    }
  }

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
          const startX = touchStartXRef.current;
          const endX = e.changedTouches[0]?.clientX ?? null;
          touchStartXRef.current = null;
          if (startX !== null && endX !== null && Math.abs(endX - startX) > 75) {
            onClose();
          }
        }}
        data-testid="settings-drawer"
        className={`alsultan-drawer-enter flex h-full w-[88vw] max-w-md flex-col shadow-2xl ${
          isLight
            ? 'border-r border-slate-300 bg-white text-slate-900'
            : 'border-r border-white/15 bg-slate-900 text-slate-100'
        }`}
      >
        <header
          className={`flex items-center justify-between border-b px-4 py-3 shrink-0 ${
            isKhaleej
              ? 'border-[#1e293b] bg-[#2d3b4e] text-white'
              : isClassic
                ? 'border-slate-800 bg-[#111318] text-white'
                : 'border-white/10'
          }`}
        >
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-extrabold text-white">إعدادات الحساب والخصوصية</h3>
          </div>
          <button
            type="button"
            aria-label="إغلاق الإعدادات"
            onClick={onClose}
            className={`rounded-lg p-1 ${
              isLight
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 pb-24 lg:pb-6 space-y-4">
          {notice && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs ${
                isLight
                  ? 'border-amber-300 bg-amber-50 text-amber-900 font-semibold'
                  : 'border-amber-500/40 bg-amber-950/60 text-amber-200'
              }`}
            >
              {notice}
            </div>
          )}

          {/* Chat Style Switcher (Compact Inline Dropdown!) */}
          {onChangeStyleOverride && (
            <div
              className={`rounded-2xl border p-3 space-y-2.5 ${
                isLight
                  ? 'border-slate-200 bg-slate-50'
                  : 'border-white/10 bg-slate-950/60'
              }`}
            >
              <div
                className="flex items-center justify-between gap-2"
                data-testid="settings-theme-switcher"
              >
                <label
                  htmlFor="settings-theme-select"
                  className="flex items-center gap-1.5 text-xs font-extrabold shrink-0"
                >
                  <Palette className={`h-4 w-4 ${isLight ? 'text-slate-900' : 'text-amber-400'}`} />
                  <span className={isLight ? 'text-slate-900' : 'text-white'}>
                    ستايل الشات
                  </span>
                </label>
                <select
                  id="settings-theme-select"
                  data-testid="settings-theme-select"
                  value={styleOverride}
                  onChange={(e) => onChangeStyleOverride(e.target.value as ChatStyleOverride)}
                  className={`min-w-0 flex-1 max-w-[200px] rounded-xl border px-2.5 py-1.5 text-xs font-bold focus:border-amber-500 focus:outline-none ${
                    isLight
                      ? 'border-slate-300 bg-white text-slate-900'
                      : 'border-white/15 bg-slate-900 text-amber-200'
                  }`}
                >
                  <option value="khaleej-classic">خليج كلاسيك أنيق ✨</option>
                  <option value="classic-banoota">كلاسيك أبيض وأسود</option>
                  <option value="royal-dark">الداكن الملكي 🌙</option>
                  <option value="royal-gold">ذهبي سلطاني 👑</option>
                  <option value="rose-banoota">وردي بنوتة 🌸</option>
                  <option value="tech-blue">الأزرق التقني 💎</option>
                  <option value="emerald-night">الليل الزمردي 🌿</option>
                  <option value="auto">افتراضي الشات</option>
                </select>
              </div>

              {/* UI Zoom (85%..120%) + Ultra-Compact + Tap-to-Reveal + Wake Lock + Sounds */}
              {(onChangeUiZoom || onChangeUltraCompact || onChangeTapToRevealMedia || onChangeKeepScreenAwake || onChangeSoundsMuted) && (
                <div className="space-y-2 border-t border-slate-300/25 pt-2.5">
                  {onChangeUiZoom && (
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={`inline-flex items-center gap-1 font-bold ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
                        <ZoomIn className="h-3.5 w-3.5 text-amber-500" />
                        حجم الواجهة
                      </span>
                      <div className="flex items-center gap-1">
                        {[85, 90, 100, 110, 120].map((z) => (
                          <button
                            key={z}
                            type="button"
                            data-testid={`ui-zoom-${z}`}
                            onClick={() => onChangeUiZoom(z)}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              uiZoom === z
                                ? 'bg-amber-500 text-slate-950'
                                : isLight
                                  ? 'bg-slate-200 text-slate-700'
                                  : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {z}%
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {onChangeUltraCompact && (
                    <label
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] cursor-pointer ${
                        isLight
                          ? 'border-slate-200 bg-white text-slate-800'
                          : 'border-white/10 bg-slate-900/70 text-slate-200'
                      }`}
                    >
                      <span>وضع مضغوط فائق (طي شريط القصص والتحكم السريع)</span>
                      <input
                        type="checkbox"
                        data-testid="settings-ultra-compact-toggle"
                        checked={ultraCompact}
                        onChange={(e) => onChangeUltraCompact(e.target.checked)}
                        className="alsultan-checkbox"
                      />
                    </label>
                  )}

                  {onChangeTapToRevealMedia && (
                    <label
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] cursor-pointer ${
                        isLight
                          ? 'border-slate-200 bg-white text-slate-800'
                          : 'border-white/10 bg-slate-900/70 text-slate-200'
                      }`}
                    >
                      <span>عرض صور الشات بالضغط فقط (توفير البيانات)</span>
                      <input
                        type="checkbox"
                        data-testid="settings-tap-media-toggle"
                        checked={tapToRevealMedia}
                        onChange={(e) => onChangeTapToRevealMedia(e.target.checked)}
                        className="alsultan-checkbox"
                      />
                    </label>
                  )}

                  {onChangeKeepScreenAwake && (
                    <label
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] cursor-pointer ${
                        isLight
                          ? 'border-slate-200 bg-white text-slate-800'
                          : 'border-white/10 bg-slate-900/70 text-slate-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Smartphone className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                        <span>إبقاء شاشة الهاتف نشطة أثناء المايكات والبث</span>
                      </span>
                      <input
                        type="checkbox"
                        data-testid="settings-wakelock-toggle"
                        checked={keepScreenAwake}
                        onChange={(e) => onChangeKeepScreenAwake(e.target.checked)}
                        className="alsultan-checkbox"
                      />
                    </label>
                  )}

                  {onChangeSoundsMuted && (
                    <label
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] cursor-pointer ${
                        isLight
                          ? 'border-slate-200 bg-white text-slate-800'
                          : 'border-white/10 bg-slate-900/70 text-slate-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Volume2 className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                        <span>أصوات التنبيه الذكية (المنشن، الخاص، الهدايا)</span>
                      </span>
                      <input
                        type="checkbox"
                        data-testid="settings-sounds-toggle"
                        checked={!soundsMuted}
                        onChange={(e) => onChangeSoundsMuted(!e.target.checked)}
                        className="alsultan-checkbox"
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Font Family & Size Selector (instant personal view + outgoing message font) */}
          {(onChangeFontFamily || onChangeFontSize) && (
            <div
              data-testid="settings-font-controls"
              className={`rounded-2xl border p-3 space-y-2.5 ${
                isLight
                  ? 'border-slate-200 bg-slate-50'
                  : 'border-white/10 bg-slate-950/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="settings-font-select"
                  className="flex items-center gap-1.5 text-xs font-extrabold shrink-0"
                >
                  <Type className={`h-4 w-4 ${isLight ? 'text-slate-900' : 'text-amber-400'}`} />
                  <span className={isLight ? 'text-slate-900' : 'text-white'}>
                    نوع الخط
                  </span>
                </label>
                {onChangeFontFamily ? (
                  <select
                    id="settings-font-select"
                    data-testid="settings-font-select"
                    value={fontFamily}
                    onChange={(e) => onChangeFontFamily(e.target.value)}
                    style={{ fontFamily: resolveChatFontCss(fontFamily) }}
                    className={`min-w-0 flex-1 max-w-[200px] rounded-xl border px-2.5 py-1.5 text-xs font-bold focus:border-amber-500 focus:outline-none ${
                      isLight
                        ? 'border-slate-300 bg-white text-slate-900'
                        : 'border-white/15 bg-slate-900 text-white'
                    }`}
                  >
                    {CHAT_FONT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.labelAr}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-500">
                    {fontSize}px
                  </span>
                )}
              </div>

              {onChangeFontSize && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={isLight ? 'text-slate-600' : 'text-slate-400'}>
                      حجم الخط ({fontSize}px)
                    </span>
                    <div className="flex items-center gap-1">
                      {[10, 12, 14, 17, 20].map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          data-testid={`font-size-${sz}`}
                          onClick={() => onChangeFontSize(sz)}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            fontSize === sz
                              ? 'bg-amber-500 text-slate-950'
                              : isLight
                                ? 'bg-slate-200 text-slate-700'
                                : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={MIN_CHAT_FONT_SIZE}
                    max={MAX_CHAT_FONT_SIZE}
                    step={1}
                    value={fontSize}
                    onChange={(e) => onChangeFontSize(Number(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <p
                    className={`rounded-lg border px-2.5 py-1.5 text-center font-semibold ${
                      isLight
                        ? 'border-slate-200 bg-white text-slate-800'
                        : 'border-white/10 bg-slate-900 text-slate-100'
                    }`}
                    style={{
                      fontFamily: resolveChatFontCss(fontFamily),
                      fontSize: `${fontSize}px`,
                    }}
                  >
                    معاينة شكل وحجم رسالتك داخل الشات ✨
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Avatar Section */}
          <div
            className={`flex items-center justify-between rounded-2xl border p-3 ${
              isLight
                ? 'border-slate-200 bg-slate-50'
                : 'border-white/10 bg-slate-950/60'
            }`}
          >
            <div className="flex items-center gap-3">
              {viewer.avatarMediaId ? (
                <img
                  src={`/api/t/${slug}/media/${viewer.avatarMediaId}`}
                  alt={viewer.nickname}
                  className="h-12 w-12 rounded-xl object-cover border border-slate-300/40"
                />
              ) : (
                <div
                  className="flex h-12 w-12 items-center justify-center rounded-xl text-lg font-bold text-white"
                  style={{ backgroundColor: viewer.nickColor }}
                >
                  {getAvatarInitial(viewer.nickname)}
                </div>
              )}
              <div>
                <p className={`text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  {viewer.decoratedNick}
                </p>
                <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  {viewer.rankNameAr}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => avatarInputRef.current?.click()}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                  isLight
                    ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                    : 'border-white/10 bg-slate-900 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                <span>تغيير</span>
              </button>
              {viewer.avatarMediaId && (
                <button
                  type="button"
                  aria-label="حذف الصورة الرمزية"
                  disabled={saving}
                  onClick={handleDeleteAvatar}
                  className="rounded-lg border border-rose-500/30 bg-rose-500/15 p-1.5 text-rose-500 hover:bg-rose-500/25"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleAvatarUpload}
                className="hidden"
              />
            </div>
          </div>

          {/* Profile Form */}
          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <label
                className={`mb-1 block text-xs font-semibold ${
                  isLight ? 'text-slate-700' : 'text-slate-300'
                }`}
              >
                الزخرفة / الاسم المعروض
              </label>
              <input
                type="text"
                maxLength={120}
                value={decoratedNick}
                onChange={(e) => setDecoratedNick(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2 text-xs ${
                  isLight
                    ? 'border-slate-300 bg-white text-slate-900'
                    : 'border-white/10 bg-slate-950 text-white'
                }`}
              />
            </div>

            <div>
              <label
                className={`mb-1 block text-xs font-semibold ${
                  isLight ? 'text-slate-700' : 'text-slate-300'
                }`}
              >
                الحالة الشخصية
              </label>
              <input
                type="text"
                maxLength={200}
                value={statusBio}
                onChange={(e) => setStatusBio(e.target.value)}
                placeholder="اكتب حالتك..."
                className={`w-full rounded-xl border px-3 py-2 text-xs ${
                  isLight
                    ? 'border-slate-300 bg-white text-slate-900'
                    : 'border-white/10 bg-slate-950 text-white'
                }`}
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label
                  className={`mb-1 block text-[11px] font-semibold ${
                    isLight ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  لون الاسم
                </label>
                <input
                  type="color"
                  value={nickColor}
                  onChange={(e) => setNickColor(e.target.value)}
                  className={`h-9 w-full rounded-xl border p-1 ${
                    isLight
                      ? 'border-slate-300 bg-white'
                      : 'border-white/10 bg-slate-950'
                  }`}
                />
              </div>
              <div>
                <label
                  className={`mb-1 block text-[11px] font-semibold ${
                    isLight ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  لون الرسائل
                </label>
                <input
                  type="color"
                  value={msgColor}
                  onChange={(e) => setMsgColor(e.target.value)}
                  className={`h-9 w-full rounded-xl border p-1 ${
                    isLight
                      ? 'border-slate-300 bg-white'
                      : 'border-white/10 bg-slate-950'
                  }`}
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    className={`block text-[11px] font-semibold ${
                      isLight ? 'text-slate-700' : 'text-slate-300'
                    }`}
                  >
                    خلفية الصف
                  </label>
                  {rowBgColor && (
                    <button
                      type="button"
                      onClick={() => setRowBgColor('')}
                      className="text-[9px] font-bold text-rose-500 hover:underline"
                    >
                      مسح
                    </button>
                  )}
                </div>
                <input
                  type="color"
                  value={rowBgColor || '#f59e0b'}
                  onChange={(e) => setRowBgColor(e.target.value)}
                  className={`h-9 w-full rounded-xl border p-1 ${
                    isLight
                      ? 'border-slate-300 bg-white'
                      : 'border-white/10 bg-slate-950'
                  }`}
                />
              </div>
            </div>

            {/* Luxury Animated Gradient Nickname Selector (Compact Dropdown + Preview) */}
            <div
              data-testid="settings-animated-gradient-box"
              className={`rounded-2xl border p-3 space-y-2 ${
                isLight
                  ? 'border-amber-200 bg-amber-50/50'
                  : 'border-amber-400/25 bg-slate-950/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="settings-gradient-select"
                  className={`inline-flex items-center gap-1.5 text-xs font-extrabold shrink-0 ${isLight ? 'text-slate-900' : 'text-amber-300'}`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                  <span>تدرّج الاسم المتحرك</span>
                </label>
                {canUseGradient ? (
                  <select
                    id="settings-gradient-select"
                    data-testid="settings-gradient-select"
                    value={nickGradient}
                    onChange={(e) => setNickGradient(e.target.value)}
                    className={`min-w-0 flex-1 max-w-[195px] rounded-xl border px-2.5 py-1.5 text-xs font-bold focus:border-amber-500 focus:outline-none ${
                      isLight
                        ? 'border-slate-300 bg-white text-slate-900'
                        : 'border-white/15 bg-slate-900 text-amber-200'
                    }`}
                  >
                    <option value="">بدون تدرّج (لون عادي)</option>
                    {NICK_GRADIENT_PRESETS.map((preset) => (
                      <option key={preset.key} value={preset.key}>
                        {preset.emoji} {preset.labelAr}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-500">
                    <Lock className="h-2.5 w-2.5" />
                    متجر / صلاحية
                  </span>
                )}
              </div>

              {canUseGradient ? (
                nickGradient && (
                  <div
                    className={`rounded-xl border px-2.5 py-1.5 text-center ${
                      isLight
                        ? 'border-amber-200 bg-white'
                        : 'border-white/10 bg-slate-900/80'
                    }`}
                  >
                    <span className={`text-xs font-extrabold ${getNickGradientClass(nickGradient as NickGradientKey)}`}>
                      {decoratedNick || viewer.nickname}
                    </span>
                  </div>
                )
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className={isLight ? 'text-slate-600' : 'text-slate-400'}>
                    زيّن اسمك بتدرّج متحرك فاخر عبر شرائه بنقاطك من المتجر!
                  </span>
                  {onOpenStore && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenStore();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[10px] font-extrabold text-slate-950 hover:bg-amber-400"
                    >
                      <ShoppingBag className="h-3 w-3" />
                      <span>فتح المتجر</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <label
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs cursor-pointer ${
                isLight
                  ? 'border-slate-200 bg-slate-50 text-slate-800'
                  : 'border-white/10 bg-slate-950/60 text-slate-200'
              }`}
            >
              <span>🟡 وضع بعيد (يُظهر شريطاً أصفر بجانب اسمك)</span>
              <input
                type="checkbox"
                data-testid="settings-away-toggle"
                checked={isAway}
                onChange={(e) => setIsAway(e.target.checked)}
                className="alsultan-checkbox"
              />
            </label>

            <label
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs cursor-pointer ${
                isLight
                  ? 'border-slate-200 bg-slate-50 text-slate-800'
                  : 'border-white/10 bg-slate-950/60 text-slate-200'
              }`}
            >
              <span>تعطيل الرسائل الخاصة</span>
              <input
                type="checkbox"
                checked={pmDisabled}
                onChange={(e) => setPmDisabled(e.target.checked)}
                className="alsultan-checkbox"
              />
            </label>

            <label
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs cursor-pointer ${
                isLight
                  ? 'border-slate-200 bg-slate-50 text-slate-800'
                  : 'border-white/10 bg-slate-950/60 text-slate-200'
              }`}
            >
              <span>تعطيل التنبيهات الواردة</span>
              <input
                type="checkbox"
                checked={alertsDisabled}
                onChange={(e) => setAlertsDisabled(e.target.checked)}
                className="alsultan-checkbox"
              />
            </label>

            <button
              type="submit"
              disabled={saving}
              data-testid="settings-save-btn"
              className="w-full rounded-xl py-2.5 text-xs font-bold text-white shadow"
              style={{ backgroundColor: isKhaleej ? '#2d3b4e' : isClassic ? '#111318' : primaryColor }}
            >
              {saving ? 'جاري الحفظ...' : 'حفظ التغييرات'}
            </button>
          </form>

          {/* Quick Publish Announcement (only for SEND_ANNOUNCEMENT holders) */}
          {canAnnounce && (
            <form
              onSubmit={handlePublishQuickAnnouncement}
              data-testid="settings-quick-announce-form"
              className={`rounded-2xl border p-3 space-y-2.5 ${
                isLight
                  ? 'border-sky-300 bg-sky-50'
                  : 'border-sky-500/35 bg-sky-950/30'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold">
                <Megaphone className="h-4 w-4 text-sky-500" />
                <span className={isLight ? 'text-slate-900' : 'text-sky-200'}>
                  نشر إعلان مباشر في الشات
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="عنوان الإعلان (مثل: إعلان)"
                  className={`rounded-xl border px-2.5 py-1.5 text-xs ${
                    isLight
                      ? 'border-slate-300 bg-white text-slate-900'
                      : 'border-white/10 bg-slate-950 text-white'
                  }`}
                />
                <select
                  value={annScope}
                  onChange={(e) => setAnnScope(e.target.value as 'current' | 'all')}
                  className={`rounded-xl border px-2 py-1.5 text-xs ${
                    isLight
                      ? 'border-slate-300 bg-white text-slate-900'
                      : 'border-white/10 bg-slate-950 text-white'
                  }`}
                >
                  <option value="all">جميع الغرف</option>
                  <option value="current">الغرفة الحالية فقط</option>
                </select>
              </div>
              <textarea
                rows={2}
                required
                maxLength={1000}
                value={annContent}
                onChange={(e) => setAnnContent(e.target.value)}
                placeholder="اكتب نص الإعلان هنا..."
                className={`w-full rounded-xl border px-2.5 py-1.5 text-xs ${
                  isLight
                    ? 'border-slate-300 bg-white text-slate-900'
                    : 'border-white/10 bg-slate-950 text-white'
                }`}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                <label className="inline-flex items-center gap-1">
                  <span>العنوان</span>
                  <input
                    type="color"
                    value={annTitleColor}
                    onChange={(e) => setAnnTitleColor(e.target.value)}
                    className="h-6 w-8 rounded border border-slate-400/40"
                  />
                </label>
                <label className="inline-flex items-center gap-1">
                  <span>النص</span>
                  <input
                    type="color"
                    value={annTextColor}
                    onChange={(e) => setAnnTextColor(e.target.value)}
                    className="h-6 w-8 rounded border border-slate-400/40"
                  />
                </label>
                <label className="inline-flex items-center gap-1">
                  <span>الخلفية</span>
                  <input
                    type="color"
                    value={annBgColor}
                    onChange={(e) => setAnnBgColor(e.target.value)}
                    className="h-6 w-8 rounded border border-slate-400/40"
                  />
                </label>
                <button
                  type="submit"
                  disabled={annSending || !annContent.trim()}
                  className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{annSending ? 'جاري النشر...' : 'نشر الإعلان'}</span>
                </button>
              </div>
            </form>
          )}

          {canStealth && (
            <button
              type="button"
              disabled={saving}
              onClick={handleToggleStealth}
              className={`w-full flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold ${
                isLight
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-amber-500/30 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
              }`}
            >
              {viewer.isStealth ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              <span>
                {viewer.isStealth ? 'الخروج من الوضع المخفي' : 'تفعيل الوضع المخفي'}
              </span>
            </button>
          )}

          {canAdminPanel && (
            <Link
              href={`/c/${slug}/admin`}
              target="_blank"
              rel="noopener noreferrer"
              className={`w-full flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold ${
                isLight
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                  : 'border-indigo-500/30 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
              }`}
            >
              <Shield className="h-4 w-4" />
              <span>لوحة إدارة الشات الداخلية</span>
            </Link>
          )}

          <button
            type="button"
            data-testid="settings-logout-btn"
            onClick={onLogout}
            className={`w-full flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold ${
              isLight
                ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100'
                : 'border-rose-500/30 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
            }`}
          >
            <LogOut className="h-4 w-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </div>
    </div>
  );
}
