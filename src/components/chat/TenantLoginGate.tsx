'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BookOpen,
  Crown,
  Eye,
  EyeOff,
  Headphones,
  Lock,
  LogIn,
  Shield,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  buildTenantFetchHeaders,
  getOrCreateDeviceFingerprint,
} from './fingerprint';
import { CountryFlag } from './CountryFlag';
import { getAvatarInitial } from '@/lib/avatar-initial';
import { getNickGradientClass } from '@/lib/name-gradients';
import type {
  BanNotice,
  BannerDTO,
  LobbyPreviewMember,
  TenantPublicInfo,
} from './types';

interface TenantLoginGateProps {
  tenant: TenantPublicInfo;
  initialLobby: {
    onlineCount: number;
    onlinePreview: LobbyPreviewMember[];
    loginBanners: BannerDTO[];
    roomCount: number;
  };
  banNotice?: BanNotice | null;
}

type AuthTab = 'guest' | 'login' | 'register';

export function TenantLoginGate({
  tenant,
  initialLobby,
  banNotice,
}: TenantLoginGateProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<AuthTab>(
    tenant.settings.allowGuests ? 'guest' : 'login'
  );
  const [lobby, setLobby] = useState(initialLobby);

  // Guest form (country auto-detected by server from visitor IP)
  const [guestNick, setGuestNick] = useState('');

  // Member login form (auto-restores remembered credentials for effortless return)
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberLogin, setRememberLogin] = useState(true);
  const [isStealth, setIsStealth] = useState(false);

  // Hydrate saved credentials cleanly on client mount (zero SSR hydration mismatch)
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        const savedGuest = window.localStorage.getItem(`alsultan_guest_nick_${tenant.slug}`);
        if (savedGuest) setGuestNick(savedGuest);
        const raw = window.localStorage.getItem(`alsultan_saved_login_${tenant.slug}`);
        if (raw) {
          const parsed = JSON.parse(raw) as { u?: string; p?: string };
          if (parsed.u) setLoginUsername(parsed.u);
          if (parsed.p) setLoginPassword(parsed.p);
        }
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => window.clearTimeout(t);
  }, [tenant.slug]);

  // Register form (country auto-detected by server from visitor IP)
  const [regUsername, setRegUsername] = useState('');
  const [regNick, setRegNick] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    getOrCreateDeviceFingerprint();
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(
          `/api/t/${encodeURIComponent(tenant.slug)}/auth/lobby`,
          { cache: 'no-store' }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          onlineCount?: number;
          onlinePreview?: LobbyPreviewMember[];
          loginBanners?: BannerDTO[];
          roomCount?: number;
        };
        if (typeof data.onlineCount === 'number') {
          setLobby({
            onlineCount: data.onlineCount,
            onlinePreview: data.onlinePreview ?? [],
            loginBanners: data.loginBanners ?? [],
            roomCount: data.roomCount ?? 0,
          });
        }
      } catch {
        // ignore transient lobby refresh error
      }
    }, 8000);

    return () => window.clearInterval(timer);
  }, [tenant.slug]);

  async function handleGuestSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(tenant.slug)}/auth/guest`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            nickname: guestNick.trim(),
            deviceFingerprint: getOrCreateDeviceFingerprint(),
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر الدخول كزائر');
        return;
      }
      try {
        window.localStorage.setItem(`alsultan_guest_nick_${tenant.slug}`, guestNick.trim());
      } catch {
        // ignore
      }
      router.refresh();
    } catch {
      setErrorMsg('حدث خطأ في الاتصال، حاول مرة أخرى');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(tenant.slug)}/auth/login`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            username: loginUsername.trim(),
            password: loginPassword,
            isStealth,
            deviceFingerprint: getOrCreateDeviceFingerprint(),
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'بيانات الدخول غير صحيحة');
        return;
      }
      try {
        const key = `alsultan_saved_login_${tenant.slug}`;
        if (rememberLogin) {
          window.localStorage.setItem(
            key,
            JSON.stringify({ u: loginUsername.trim(), p: loginPassword })
          );
        } else {
          window.localStorage.removeItem(key);
        }
      } catch {
        // ignore
      }
      router.refresh();
    } catch {
      setErrorMsg('حدث خطأ في الاتصال، حاول مرة أخرى');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    if (regPassword !== regConfirm) {
      setErrorMsg('كلمتا المرور غير متطابقتين');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(tenant.slug)}/auth/register`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            username: regUsername.trim(),
            nickname: regNick.trim(),
            password: regPassword,
            deviceFingerprint: getOrCreateDeviceFingerprint(),
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر إنشاء العضوية');
        return;
      }
      router.refresh();
    } catch {
      setErrorMsg('حدث خطأ في الاتصال، حاول مرة أخرى');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden px-4 py-6 md:py-10 flex flex-col justify-center">
      {tenant.settings.loginBgMediaId && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-20 bg-cover bg-center blur-sm"
          style={{
            backgroundImage: `url(/api/t/${tenant.slug}/media/${tenant.settings.loginBgMediaId})`,
          }}
        />
      )}

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          background: `radial-gradient(circle at 20% 20%, ${tenant.settings.primaryColor}33, transparent 45%), radial-gradient(circle at 80% 80%, ${tenant.settings.accentColor}33, transparent 45%)`,
        }}
      />

      <div className="relative z-10 mx-auto w-full max-w-5xl space-y-5">
        {/* Top Banners */}
        {lobby.loginBanners.length > 0 && (
          <div className="space-y-2">
            {lobby.loginBanners.map((b) => {
              const card = b.mediaId ? (
                <div className="overflow-hidden rounded-2xl border border-white/15 bg-slate-900/70 shadow-lg">
                  <img
                    src={`/api/t/${tenant.slug}/media/${b.mediaId}`}
                    alt={b.title}
                    className="max-h-32 w-full object-cover"
                  />
                </div>
              ) : (
                <div
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/15 px-5 py-3.5 text-sm font-semibold text-white shadow-lg"
                  style={{
                    background: `linear-gradient(135deg, ${tenant.settings.primaryColor}cc, ${tenant.settings.accentColor}cc)`,
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 shrink-0" />
                    {b.title}
                  </span>
                  {b.linkUrl && (
                    <span className="rounded-lg bg-black/25 px-2.5 py-1 text-xs">
                      التفاصيل
                    </span>
                  )}
                </div>
              );

              if (b.linkUrl && b.linkUrl.startsWith(`/c/${tenant.slug}`)) {
                return (
                  <Link key={b.id} href={b.linkUrl} className="block">
                    {card}
                  </Link>
                );
              }
              return <div key={b.id}>{card}</div>;
            })}
          </div>
        )}

        {/* Ban Notice */}
        {banNotice && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/70 p-4 text-rose-100 shadow-lg"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-400 mt-0.5" />
            <div className="text-sm">
              <p className="font-bold text-rose-200">تم تقييد دخولك إلى هذا الشات</p>
              <p className="mt-0.5 text-rose-100/90">السبب: {banNotice.reason}</p>
              {banNotice.expiresAt && (
                <p className="mt-1 text-xs text-rose-300">
                  ينتهي الحظر في: {new Date(banNotice.expiresAt).toLocaleString('ar-SA')}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Main Split Card */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Login Card */}
          <div className="lg:col-span-7 rounded-3xl border border-white/10 bg-slate-900/85 p-6 md:p-8 shadow-2xl backdrop-blur">
            <div className="mb-6 flex items-center gap-4">
              {tenant.logoMediaId ? (
                <img
                  src={`/api/t/${tenant.slug}/media/${tenant.logoMediaId}`}
                  alt={tenant.settings.chatTitle}
                  className="h-14 w-14 rounded-2xl object-cover border border-white/15 shadow-lg"
                />
              ) : (
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-white text-2xl font-extrabold shadow-lg"
                  style={{ backgroundColor: tenant.settings.primaryColor }}
                >
                  {getAvatarInitial(tenant.settings.chatTitle, 'س')}
                </div>
              )}
              <div>
                <h1 className="text-2xl font-extrabold text-white">
                  {tenant.settings.chatTitle}
                </h1>
                {tenant.settings.welcomeMessage && (
                  <p className="mt-1 text-xs md:text-sm text-slate-300">
                    {tenant.settings.welcomeMessage}
                  </p>
                )}
              </div>
            </div>

            {/* 3 Tabs */}
            <div className="mb-6 grid grid-cols-3 gap-2 rounded-2xl bg-slate-950/70 p-1.5 border border-white/5">
              <button
                type="button"
                data-testid="tab-guest"
                onClick={() => {
                  setActiveTab('guest');
                  setErrorMsg(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 text-xs md:text-sm font-bold transition ${
                  activeTab === 'guest'
                    ? 'text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
                style={
                  activeTab === 'guest'
                    ? { backgroundColor: tenant.settings.primaryColor }
                    : undefined
                }
              >
                <Users className="h-4 w-4" />
                <span>دخول الزوار</span>
              </button>

              <button
                type="button"
                data-testid="tab-login"
                onClick={() => {
                  setActiveTab('login');
                  setErrorMsg(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 text-xs md:text-sm font-bold transition ${
                  activeTab === 'login'
                    ? 'text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
                style={
                  activeTab === 'login'
                    ? { backgroundColor: tenant.settings.primaryColor }
                    : undefined
                }
              >
                <LogIn className="h-4 w-4" />
                <span>دخول الأعضاء</span>
              </button>

              <button
                type="button"
                data-testid="tab-register"
                onClick={() => {
                  setActiveTab('register');
                  setErrorMsg(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 text-xs md:text-sm font-bold transition ${
                  activeTab === 'register'
                    ? 'text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
                style={
                  activeTab === 'register'
                    ? { backgroundColor: tenant.settings.primaryColor }
                    : undefined
                }
              >
                <UserPlus className="h-4 w-4" />
                <span>تسجيل عضوية</span>
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-2.5 text-sm text-rose-200"
              >
                {errorMsg}
              </div>
            )}

            {/* Tab 1: Guest */}
            {activeTab === 'guest' && (
              <form onSubmit={handleGuestSubmit} className="space-y-4">
                {!tenant.settings.allowGuests ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-950/40 p-4 text-sm text-amber-200">
                    دخول الزوار مغلق حالياً في هذا الشات. يمكنك الدخول بحساب عضو أو تسجيل عضوية جديدة.
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                        الاسم المستعار
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={40}
                        value={guestNick}
                        onChange={(e) => setGuestNick(e.target.value)}
                        placeholder="أدخل اسمك المستعار في الدردشة..."
                        className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div
                      data-testid="auto-ip-country-hint"
                      className="flex items-center gap-2 rounded-xl border border-white/10 bg-slate-950/50 px-3.5 py-2 text-[11px] text-slate-300"
                    >
                      <span>🌍</span>
                      <span>يتم تحديد علم دولتك ورقم دخولك تلقائياً حسب موقعك (IP)</span>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-xl py-3 text-sm font-bold text-white shadow-lg transition hover:opacity-95 disabled:opacity-60"
                      style={{ backgroundColor: tenant.settings.primaryColor }}
                    >
                      {submitting ? 'جاري الدخول...' : 'دخول كزائر'}
                    </button>
                  </>
                )}
              </form>
            )}

            {/* Tab 2: Member Login */}
            {activeTab === 'login' && (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                    اسم المستخدم
                  </label>
                  <input
                    type="text"
                    name="username"
                    autoComplete="username"
                    required
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="اكتب اسم المستخدم المسجّل"
                    dir="ltr"
                    className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none text-left"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                    كلمة المرور
                  </label>
                  <input
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    dir="ltr"
                    className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none text-left"
                  />
                </div>

                {/* Remember credentials toggle */}
                <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-950/60 px-4 py-2.5 cursor-pointer">
                  <span className="text-xs font-bold text-slate-200">
                    تذكر بيانات الدخول تلقائياً على هذا الجهاز
                  </span>
                  <input
                    type="checkbox"
                    data-testid="remember-login-checkbox"
                    checked={rememberLogin}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setRememberLogin(next);
                      if (!next) {
                        try {
                          window.localStorage.removeItem(`alsultan_saved_login_${tenant.slug}`);
                        } catch {
                          // ignore
                        }
                      }
                    }}
                    className="alsultan-checkbox"
                  />
                </label>

                {/* Stealth login toggle */}
                <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-950/60 px-4 py-3 cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    {isStealth ? (
                      <EyeOff className="h-4 w-4 text-amber-400" />
                    ) : (
                      <Eye className="h-4 w-4 text-slate-400" />
                    )}
                    <div>
                      <span className="block text-xs font-bold text-white">
                        دخول بوضع مخفي
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        متاح للمراقبين والسوابر والمالك فقط
                      </span>
                    </div>
                  </div>
                  <input
                    id="stealth"
                    type="checkbox"
                    checked={isStealth}
                    onChange={(e) => setIsStealth(e.target.checked)}
                    className="alsultan-checkbox"
                  />
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl py-3 text-sm font-bold text-white shadow-lg transition hover:opacity-95 disabled:opacity-60"
                  style={{ backgroundColor: tenant.settings.primaryColor }}
                >
                  {submitting ? 'جاري التحقق...' : 'دخول الأعضاء'}
                </button>
              </form>
            )}

            {/* Tab 3: Register */}
            {activeTab === 'register' && (
              <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                {!tenant.settings.allowRegistration ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-950/40 p-4 text-sm text-amber-200">
                    تسجيل العضويات الجديدة مغلق حالياً من إدارة الشات.
                  </div>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-300">
                          اسم المستخدم (بالإنجليزية)
                        </label>
                        <input
                          type="text"
                          required
                          minLength={3}
                          maxLength={32}
                          value={regUsername}
                          onChange={(e) => setRegUsername(e.target.value)}
                          placeholder="ali_2026"
                          dir="ltr"
                          className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none text-left"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-300">
                          الاسم المستعار الظاهر
                        </label>
                        <input
                          type="text"
                          required
                          minLength={2}
                          maxLength={40}
                          value={regNick}
                          onChange={(e) => setRegNick(e.target.value)}
                          placeholder="أبو سلطان"
                          className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-300">
                          كلمة المرور
                        </label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="6 أحرف فأكثر"
                          dir="ltr"
                          className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white focus:border-amber-500 focus:outline-none text-left"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-300">
                          تأكيد كلمة المرور
                        </label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={regConfirm}
                          onChange={(e) => setRegConfirm(e.target.value)}
                          placeholder="••••••••"
                          dir="ltr"
                          className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-3.5 py-2.5 text-sm text-white focus:border-amber-500 focus:outline-none text-left"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-slate-950/50 px-3.5 py-2 text-[11px] text-slate-300">
                      <span>🌍</span>
                      <span>علم دولتك يُحدّد تلقائياً عبر IP ويُمنح لك رقم عضوية دائم محفوظ</span>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-xl py-3 text-sm font-bold text-white shadow-lg transition hover:opacity-95 disabled:opacity-60"
                      style={{ backgroundColor: tenant.settings.primaryColor }}
                    >
                      {submitting ? 'جاري التسجيل...' : 'إنشاء حساب والدخول'}
                    </button>
                  </>
                )}
              </form>
            )}

            {/* White-label Footer Links */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4 text-xs text-slate-400">
              <Link
                href={`/c/${tenant.slug}/rules`}
                className="inline-flex items-center gap-1.5 hover:text-white transition"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>قوانين الشات</span>
              </Link>
              <Link
                href={`/c/${tenant.slug}/staff-login`}
                className="inline-flex items-center gap-1.5 hover:text-white transition"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>دخول الإدارة والمراقبين</span>
              </Link>
            </div>
          </div>

          {/* Live Lobby Preview */}
          <div className="lg:col-span-5 rounded-3xl border border-white/10 bg-slate-900/75 p-6 shadow-2xl backdrop-blur flex flex-col">
            <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
                </span>
                <h2 className="text-base font-bold text-white">المتواجدون الآن</h2>
              </div>
              <span
                data-testid="lobby-online-count"
                className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-xs font-bold text-emerald-300"
              >
                {lobby.onlineCount} متصل
              </span>
            </div>

            {lobby.onlinePreview.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-8 text-center text-slate-400 text-sm">
                <Users className="h-10 w-10 mb-2 opacity-40" />
                <p>كن أول المتواجدين في {tenant.settings.chatTitle} الآن!</p>
              </div>
            ) : (
              <div className="flex-1 space-y-2 overflow-y-auto max-h-80 pr-1">
                {lobby.onlinePreview.map((m) => (
                  <div
                    key={m.id}
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 ${
                      m.isFeaturedVip
                        ? 'border-amber-400/40 bg-amber-500/10'
                        : 'border-white/5 bg-slate-950/50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {m.avatarMediaId ? (
                        <img
                          src={`/api/t/${tenant.slug}/media/${m.avatarMediaId}`}
                          alt={m.nickname}
                          className="h-8 w-8 rounded-full object-cover border border-white/15 shrink-0"
                        />
                      ) : (
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                          style={{ backgroundColor: m.nickColor || '#38bdf8' }}
                        >
                          {getAvatarInitial(m.nickname)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {m.activeNameGiftSrc && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={m.activeNameGiftSrc}
                              alt={m.activeNameGiftName || 'هدية'}
                              className="h-6 w-6 shrink-0 object-contain"
                            />
                          )}
                          <p
                            className={`truncate text-xs font-bold ${getNickGradientClass(m.nickGradient)}`}
                            style={m.nickGradient ? undefined : { color: m.nickColor || '#ffffff' }}
                          >
                            {m.decoratedNick}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.memberNumber && (
                        <span className="font-mono text-[10px] font-bold text-slate-400">
                          #{m.memberNumber}
                        </span>
                      )}
                      {m.country && <CountryFlag code={m.country} size={16} />}
                      {m.platformBadge === 'super_admin' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 border border-amber-400/40 px-2 py-0.5 text-[10px] font-bold text-amber-300 shrink-0">
                          <Crown className="h-3 w-3" />
                          إدارة المنصة
                        </span>
                      ) : m.platformBadge === 'support' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/20 border border-cyan-400/40 px-2 py-0.5 text-[10px] font-bold text-cyan-300 shrink-0">
                          <Headphones className="h-3 w-3" />
                          دعم فني
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border shrink-0"
                          style={{
                            color: m.rankColor,
                            borderColor: `${m.rankColor}55`,
                            backgroundColor: `${m.rankColor}15`,
                          }}
                        >
                          <Shield className="h-2.5 w-2.5" />
                          {m.rankNameAr}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-4 rounded-2xl border border-white/10 bg-slate-950/60 p-3.5 text-xs text-slate-300 flex items-center justify-between">
              <span>الغرف المتاحة</span>
              <span className="font-bold text-white">{lobby.roomCount} غرفة</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
