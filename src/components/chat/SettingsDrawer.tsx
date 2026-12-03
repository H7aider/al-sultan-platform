'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import {
  Camera,
  Eye,
  EyeOff,
  LogOut,
  Palette,
  Settings,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import { uploadTenantMediaClient } from './media-client';
import type { SerializableViewer } from './types';

export type ChatStyleOverride = 'auto' | 'classic-banoota' | 'royal-dark';

interface SettingsDrawerProps {
  slug: string;
  viewer: SerializableViewer;
  primaryColor: string;
  isClassic?: boolean;
  styleOverride?: ChatStyleOverride;
  onChangeStyleOverride?: (mode: ChatStyleOverride) => void;
  onClose: () => void;
  onRefreshSync: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function SettingsDrawer({
  slug,
  viewer,
  primaryColor,
  isClassic = false,
  styleOverride = 'auto',
  onChangeStyleOverride,
  onClose,
  onRefreshSync,
  onLogout,
}: SettingsDrawerProps) {
  const [decoratedNick, setDecoratedNick] = useState(viewer.decoratedNick);
  const [statusBio, setStatusBio] = useState(viewer.statusBio ?? '');
  const [nickColor, setNickColor] = useState(viewer.nickColor);
  const [msgColor, setMsgColor] = useState(viewer.msgColor);
  const [pmDisabled, setPmDisabled] = useState(viewer.pmDisabled);
  const [alertsDisabled, setAlertsDisabled] = useState(viewer.alertsDisabled);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const canStealth = hasPermission(viewerActor, 'STEALTH_MODE');
  const canAdminPanel = hasPermission(viewerActor, 'ADMIN_PANEL');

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
          pmDisabled,
          alertsDisabled,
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
      className="fixed inset-0 z-40 flex justify-end bg-black/50"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full w-full max-w-md flex-col pb-14 lg:pb-0 shadow-2xl ${
          isClassic
            ? 'border-r border-slate-300 bg-white text-slate-900'
            : 'border-r border-white/15 bg-slate-900'
        }`}
      >
        <header
          className={`flex items-center justify-between border-b px-4 py-3 ${
            isClassic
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
            onClick={onClose}
            className={`rounded-lg p-1 ${
              isClassic
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {notice && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs ${
                isClassic
                  ? 'border-amber-300 bg-amber-50 text-amber-900 font-semibold'
                  : 'border-amber-500/40 bg-amber-950/60 text-amber-200'
              }`}
            >
              {notice}
            </div>
          )}

          {/* Chat Style Switcher */}
          {onChangeStyleOverride && (
            <div
              className={`rounded-2xl border p-3 space-y-2 ${
                isClassic
                  ? 'border-slate-200 bg-slate-50'
                  : 'border-white/10 bg-slate-950/60'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold">
                <Palette className={`h-4 w-4 ${isClassic ? 'text-slate-900' : 'text-amber-400'}`} />
                <span className={isClassic ? 'text-slate-900' : 'text-white'}>
                  ستايل الشات (المظهر)
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'classic-banoota', label: 'كلاسيك أبيض وأسود' },
                    { id: 'royal-dark', label: 'الداكن الملكي' },
                    { id: 'auto', label: 'افتراضي الشات' },
                  ] as const
                ).map((opt) => {
                  const selected = styleOverride === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeStyleOverride(opt.id)}
                      className={`rounded-xl border px-2 py-2 text-[11px] font-bold transition ${
                        selected
                          ? isClassic
                            ? 'border-slate-900 bg-[#111318] text-white shadow'
                            : 'border-amber-400 bg-amber-500/20 text-amber-200 shadow'
                          : isClassic
                            ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            : 'border-white/10 bg-slate-900 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Avatar Section */}
          <div
            className={`flex items-center justify-between rounded-2xl border p-3 ${
              isClassic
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
                  {viewer.nickname.slice(0, 1)}
                </div>
              )}
              <div>
                <p className={`text-xs font-bold ${isClassic ? 'text-slate-900' : 'text-white'}`}>
                  {viewer.decoratedNick}
                </p>
                <p className={`text-[11px] ${isClassic ? 'text-slate-500' : 'text-slate-400'}`}>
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
                  isClassic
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
                  isClassic ? 'text-slate-700' : 'text-slate-300'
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
                  isClassic
                    ? 'border-slate-300 bg-white text-slate-900'
                    : 'border-white/10 bg-slate-950 text-white'
                }`}
              />
            </div>

            <div>
              <label
                className={`mb-1 block text-xs font-semibold ${
                  isClassic ? 'text-slate-700' : 'text-slate-300'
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
                  isClassic
                    ? 'border-slate-300 bg-white text-slate-900'
                    : 'border-white/10 bg-slate-950 text-white'
                }`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  className={`mb-1 block text-xs font-semibold ${
                    isClassic ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  لون الاسم
                </label>
                <input
                  type="color"
                  value={nickColor}
                  onChange={(e) => setNickColor(e.target.value)}
                  className={`h-9 w-full rounded-xl border p-1 ${
                    isClassic
                      ? 'border-slate-300 bg-white'
                      : 'border-white/10 bg-slate-950'
                  }`}
                />
              </div>
              <div>
                <label
                  className={`mb-1 block text-xs font-semibold ${
                    isClassic ? 'text-slate-700' : 'text-slate-300'
                  }`}
                >
                  لون الرسائل
                </label>
                <input
                  type="color"
                  value={msgColor}
                  onChange={(e) => setMsgColor(e.target.value)}
                  className={`h-9 w-full rounded-xl border p-1 ${
                    isClassic
                      ? 'border-slate-300 bg-white'
                      : 'border-white/10 bg-slate-950'
                  }`}
                />
              </div>
            </div>

            <label
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs cursor-pointer ${
                isClassic
                  ? 'border-slate-200 bg-slate-50 text-slate-800'
                  : 'border-white/10 bg-slate-950/60 text-slate-200'
              }`}
            >
              <span>تعطيل الرسائل الخاصة (nopm)</span>
              <input
                type="checkbox"
                checked={pmDisabled}
                onChange={(e) => setPmDisabled(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
            </label>

            <label
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs cursor-pointer ${
                isClassic
                  ? 'border-slate-200 bg-slate-50 text-slate-800'
                  : 'border-white/10 bg-slate-950/60 text-slate-200'
              }`}
            >
              <span>تعطيل التنبيهات الواردة</span>
              <input
                type="checkbox"
                checked={alertsDisabled}
                onChange={(e) => setAlertsDisabled(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
            </label>

            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-xl py-2.5 text-xs font-bold text-white"
              style={{ backgroundColor: isClassic ? '#111318' : primaryColor }}
            >
              {saving ? 'جاري الحفظ...' : 'حفظ التغييرات'}
            </button>
          </form>

          {canStealth && (
            <button
              type="button"
              disabled={saving}
              onClick={handleToggleStealth}
              className={`w-full flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold ${
                isClassic
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-amber-500/30 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
              }`}
            >
              {viewer.isStealth ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              <span>
                {viewer.isStealth ? 'الخروج من الوضع المخفي' : 'تفعيل الوضع المخفي (#stealth)'}
              </span>
            </button>
          )}

          {canAdminPanel && (
            <Link
              href={`/c/${slug}/admin`}
              target="_blank"
              rel="noopener noreferrer"
              className={`w-full flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold ${
                isClassic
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
            onClick={onLogout}
            className={`w-full flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold ${
              isClassic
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
