'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Crown,
  Eye,
  EyeOff,
  Headphones,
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
import { normalizeLoginDesign } from '@/lib/login-design';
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
  const design = normalizeLoginDesign(tenant.settings.loginDesign);
  const isLightCard = design.cardTheme === 'light';
  const isGlassCard = design.cardTheme === 'glass';
  const accent = design.accentColor || tenant.settings.primaryColor || '#2563eb';
  const heroTitle = design.heroTitle || tenant.settings.chatTitle;
  const heroSubtitle = design.heroSubtitle || tenant.settings.welcomeMessage || '';

  const [activeTab, setActiveTab] = useState<AuthTab>(
    tenant.settings.allowGuests ? 'guest' : 'login'
  );
  const [lobby, setLobby] = useState(initialLobby);

  const [guestNick, setGuestNick] = useState('');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberLogin, setRememberLogin] = useState(true);
  const [isStealth, setIsStealth] = useState(false);

  const [regUsername, setRegUsername] = useState('');
  const [regNick, setRegNick] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
        // ignore transient refresh error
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

  const cardSurfaceCls = isLightCard
    ? 'border-slate-200 bg-white text-slate-900 shadow-xl'
    : isGlassCard
      ? 'border-white/15 bg-slate-900/65 text-white shadow-2xl backdrop-blur-xl'
      : 'border-white/10 bg-slate-900/90 text-white shadow-2xl';

  const inputCls = isLightCard
    ? 'w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none'
    : 'w-full rounded-xl border border-white/15 bg-slate-950/80 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none';

  const labelCls = isLightCard
    ? 'mb-1 block text-xs font-bold text-slate-700'
    : 'mb-1 block text-xs font-semibold text-slate-300';

  const heroBgImage =
    design.heroImageUrl ||
    (tenant.settings.loginBgMediaId
      ? `/api/t/${tenant.slug}/media/${tenant.settings.loginBgMediaId}`
      : '');

  return (
    <div
      data-testid="falla-login-page"
      data-login-template={design.templateKey}
      className="relative min-h-screen flex flex-col"
      style={{ backgroundColor: design.pageBgColor }}
    >
      {/* Falla Al-Khaleej Sleek Top Hero Banner */}
      <header
        className="relative overflow-hidden border-b border-black/15 text-white shadow-md"
        style={{
          background: `linear-gradient(135deg, ${design.heroBgFrom}, ${design.heroBgTo})`,
        }}
      >
        {heroBgImage && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-25"
            style={{ backgroundImage: `url(${heroBgImage})` }}
          />
        )}
        <div className="relative z-10 mx-auto flex max-w-4xl flex-col items-center px-4 py-5 text-center sm:py-6">
          <div className="flex items-center gap-3">
            {tenant.logoMediaId ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={`/api/t/${tenant.slug}/media/${tenant.logoMediaId}`}
                alt={heroTitle}
                className="h-14 w-14 rounded-2xl object-cover border-2 border-white/30 shadow-lg"
              />
            ) : (
              <div
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-2xl font-black text-white shadow-lg border-2 border-white/25"
                style={{ backgroundColor: accent }}
              >
                {getAvatarInitial(heroTitle, 'س')}
              </div>
            )}
            <div className="text-right">
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white drop-shadow-sm">
                {heroTitle}
              </h1>
              {design.heroBadgeText && (
                <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-white/95 backdrop-blur">
                  <Sparkles className="h-3 w-3 text-amber-300" />
                  <span>{design.heroBadgeText}</span>
                </span>
              )}
            </div>
          </div>

          {heroSubtitle && (
            <p className="mt-2.5 max-w-2xl text-xs sm:text-sm font-medium text-white/90">
              {heroSubtitle}
            </p>
          )}
        </div>

        {design.showWelcomeRibbon && design.welcomeRibbonText && (
          <div className="relative z-10 border-t border-white/10 bg-black/25 px-4 py-1.5 text-center text-[11px] font-bold text-amber-200">
            {design.welcomeRibbonText}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto w-full max-w-4xl flex-1 px-3 py-5 sm:px-4 sm:py-7 space-y-4">
        {/* Scheduled / Custom Top Banners */}
        {lobby.loginBanners.length > 0 && (
          <div className="space-y-2">
            {lobby.loginBanners.map((b) => {
              const card = b.mediaId ? (
                <div className="overflow-hidden rounded-2xl border border-black/10 bg-black/5 shadow">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/t/${tenant.slug}/media/${b.mediaId}`}
                    alt={b.title}
                    className="max-h-28 w-full object-cover"
                  />
                </div>
              ) : (
                <div
                  className="flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow"
                  style={{
                    background: `linear-gradient(135deg, ${design.heroBgFrom}, ${accent})`,
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
                    {b.title}
                  </span>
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
            className="flex items-start gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/90 p-4 text-rose-100 shadow-lg"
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

        <div className="grid gap-4 lg:grid-cols-12 items-start">
          {/* Compact Falla-Style 3-Tab Auth Card */}
          <div
            className={`${
              design.showOnlineCounter ? 'lg:col-span-7' : 'lg:col-span-12 max-w-xl mx-auto w-full'
            } rounded-2xl border p-5 sm:p-6 ${cardSurfaceCls}`}
          >
            {/* 3 Clean Tabs */}
            <div
              className={`mb-5 grid grid-cols-3 gap-1.5 rounded-xl p-1 border ${
                isLightCard
                  ? 'border-slate-200 bg-slate-100'
                  : 'border-white/10 bg-slate-950/75'
              }`}
            >
              <button
                type="button"
                data-testid="tab-guest"
                onClick={() => {
                  setActiveTab('guest');
                  setErrorMsg(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-2 text-xs font-extrabold transition ${
                  activeTab === 'guest'
                    ? 'text-white shadow'
                    : isLightCard
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'text-slate-400 hover:text-white'
                }`}
                style={activeTab === 'guest' ? { backgroundColor: accent } : undefined}
              >
                <Users className="h-3.5 w-3.5" />
                <span>{design.guestBtnLabel}</span>
              </button>

              <button
                type="button"
                data-testid="tab-login"
                onClick={() => {
                  setActiveTab('login');
                  setErrorMsg(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-2 text-xs font-extrabold transition ${
                  activeTab === 'login'
                    ? 'text-white shadow'
                    : isLightCard
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'text-slate-400 hover:text-white'
                }`}
                style={activeTab === 'login' ? { backgroundColor: accent } : undefined}
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>{design.memberBtnLabel}</span>
              </button>

              <button
                type="button"
                data-testid="tab-register"
                onClick={() => {
                  setActiveTab('register');
                  setErrorMsg(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-2 px-2 text-xs font-extrabold transition ${
                  activeTab === 'register'
                    ? 'text-white shadow'
                    : isLightCard
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'text-slate-400 hover:text-white'
                }`}
                style={activeTab === 'register' ? { backgroundColor: accent } : undefined}
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>تسجيل عضوية</span>
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs font-bold text-rose-500"
              >
                {errorMsg}
              </div>
            )}

            {/* Tab 1: Guest (Zero suspicious IP hints!) */}
            {activeTab === 'guest' && (
              <form onSubmit={handleGuestSubmit} className="space-y-3.5">
                {!tenant.settings.allowGuests ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs font-bold text-amber-600">
                    دخول الزوار مغلق حالياً في هذا الشات. يمكنك الدخول بحساب عضو أو تسجيل عضوية جديدة.
                  </div>
                ) : (
                  <>
                    <div>
                      <label className={labelCls}>الاسم المستعار</label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={40}
                        value={guestNick}
                        onChange={(e) => setGuestNick(e.target.value)}
                        placeholder="اكتب اسمك المستعار للدخول..."
                        className={inputCls}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-xl py-2.5 text-sm font-extrabold text-white shadow-md transition hover:opacity-95 disabled:opacity-60"
                      style={{ backgroundColor: accent }}
                    >
                      {submitting ? 'جاري الدخول...' : 'دخول الدردشة'}
                    </button>
                  </>
                )}
              </form>
            )}

            {/* Tab 2: Member & Staff Unified Login */}
            {activeTab === 'login' && (
              <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                <div>
                  <label className={labelCls}>اسم المستخدم</label>
                  <input
                    type="text"
                    name="username"
                    autoComplete="username"
                    required
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="اكتب اسم المستخدم"
                    dir="ltr"
                    className={`${inputCls} text-left`}
                  />
                </div>
                <div>
                  <label className={labelCls}>كلمة المرور</label>
                  <input
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    dir="ltr"
                    className={`${inputCls} text-left`}
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 cursor-pointer text-xs font-bold ${
                      isLightCard
                        ? 'border-slate-200 bg-slate-50 text-slate-700'
                        : 'border-white/10 bg-slate-950/60 text-slate-200'
                    }`}
                  >
                    <span>تذكر بيانات الدخول</span>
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

                  <label
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 cursor-pointer text-xs font-bold ${
                      isLightCard
                        ? 'border-slate-200 bg-slate-50 text-slate-700'
                        : 'border-white/10 bg-slate-950/60 text-slate-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {isStealth ? (
                        <EyeOff className="h-3.5 w-3.5 text-amber-500" />
                      ) : (
                        <Eye className="h-3.5 w-3.5 opacity-60" />
                      )}
                      <span>دخول مخفي</span>
                    </span>
                    <input
                      id="stealth"
                      type="checkbox"
                      checked={isStealth}
                      onChange={(e) => setIsStealth(e.target.checked)}
                      className="alsultan-checkbox"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl py-2.5 text-sm font-extrabold text-white shadow-md transition hover:opacity-95 disabled:opacity-60"
                  style={{ backgroundColor: accent }}
                >
                  {submitting ? 'جاري التحقق...' : 'دخول'}
                </button>
              </form>
            )}

            {/* Tab 3: Register */}
            {activeTab === 'register' && (
              <form onSubmit={handleRegisterSubmit} className="space-y-3">
                {!tenant.settings.allowRegistration ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs font-bold text-amber-600">
                    تسجيل العضويات الجديدة مغلق حالياً من إدارة الشات.
                  </div>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={labelCls}>اسم المستخدم (بالإنجليزية)</label>
                        <input
                          type="text"
                          required
                          minLength={3}
                          maxLength={32}
                          value={regUsername}
                          onChange={(e) => setRegUsername(e.target.value)}
                          placeholder="ali_2026"
                          dir="ltr"
                          className={`${inputCls} text-left`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>الاسم المستعار</label>
                        <input
                          type="text"
                          required
                          minLength={2}
                          maxLength={40}
                          value={regNick}
                          onChange={(e) => setRegNick(e.target.value)}
                          placeholder="اسمك في الشات"
                          className={inputCls}
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={labelCls}>كلمة المرور</label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="6 أحرف فأكثر"
                          dir="ltr"
                          className={`${inputCls} text-left`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>تأكيد كلمة المرور</label>
                        <input
                          type="password"
                          required
                          minLength={6}
                          value={regConfirm}
                          onChange={(e) => setRegConfirm(e.target.value)}
                          placeholder="••••••••"
                          dir="ltr"
                          className={`${inputCls} text-left`}
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-xl py-2.5 text-sm font-extrabold text-white shadow-md transition hover:opacity-95 disabled:opacity-60"
                      style={{ backgroundColor: accent }}
                    >
                      {submitting ? 'جاري التسجيل...' : 'إنشاء عضوية والدخول'}
                    </button>
                  </>
                )}
              </form>
            )}
          </div>

          {/* Live Online Roster Card (toggleable in Visual Login Designer!) */}
          {design.showOnlineCounter && (
            <div className={`lg:col-span-5 rounded-2xl border p-4 sm:p-5 flex flex-col ${cardSurfaceCls}`}>
              <div
                className={`mb-3 flex items-center justify-between border-b pb-2.5 ${
                  isLightCard ? 'border-slate-200' : 'border-white/10'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
                  </span>
                  <h2 className="text-sm font-extrabold">المتواجدون الآن</h2>
                </div>
                <span
                  data-testid="lobby-online-count"
                  className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-xs font-extrabold text-emerald-500"
                >
                  {lobby.onlineCount} متصل • {lobby.roomCount} غرف
                </span>
              </div>

              {lobby.onlinePreview.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-6 text-center opacity-70 text-xs">
                  <Users className="h-8 w-8 mb-1.5 opacity-45" />
                  <p>كن أول المتواجدين في {heroTitle} الآن!</p>
                </div>
              ) : (
                <div className="flex-1 space-y-1.5 overflow-y-auto max-h-72 pl-0.5">
                  {lobby.onlinePreview.map((m) => (
                    <div
                      key={m.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                        isLightCard
                          ? m.isFeaturedVip
                            ? 'border-amber-300 bg-amber-50'
                            : 'border-slate-200 bg-slate-50/70'
                          : m.isFeaturedVip
                            ? 'border-amber-400/40 bg-amber-500/10'
                            : 'border-white/5 bg-slate-950/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {m.avatarMediaId ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={`/api/t/${tenant.slug}/media/${m.avatarMediaId}`}
                            alt={m.nickname}
                            className="h-7 w-7 rounded-lg object-cover border border-black/10 shrink-0"
                          />
                        ) : (
                          <div
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-extrabold text-white"
                            style={{ backgroundColor: m.nickColor || '#38bdf8' }}
                          >
                            {getAvatarInitial(m.nickname)}
                          </div>
                        )}
                        <div className="flex items-center gap-1 min-w-0">
                          {m.activeNameGiftSrc && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={m.activeNameGiftSrc}
                              alt=""
                              className="h-5 w-5 shrink-0 object-contain"
                            />
                          )}
                          <p
                            className={`truncate text-xs font-extrabold ${getNickGradientClass(m.nickGradient)}`}
                            style={
                              m.nickGradient
                                ? undefined
                                : {
                                    color:
                                      isLightCard &&
                                      (m.nickColor === '#ffffff' || m.nickColor === '#f8fafc')
                                        ? '#111827'
                                        : m.nickColor || (isLightCard ? '#111827' : '#ffffff'),
                                  }
                            }
                          >
                            {m.decoratedNick}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {m.memberNumber && (
                          <span className="font-mono text-[10px] font-bold opacity-65">
                            #{m.memberNumber}
                          </span>
                        )}
                        {m.country && <CountryFlag code={m.country} size={15} />}
                        {m.platformBadge === 'super_admin' ? (
                          <Crown className="h-3.5 w-3.5 text-amber-500" />
                        ) : m.platformBadge === 'support' ? (
                          <Headphones className="h-3.5 w-3.5 text-cyan-500" />
                        ) : (
                          <Shield className="h-3 w-3" style={{ color: m.rankColor }} />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
