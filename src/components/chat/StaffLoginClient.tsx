'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Lock,
  Shield,
  Users,
} from 'lucide-react';
import {
  buildTenantFetchHeaders,
  getOrCreateDeviceFingerprint,
} from './fingerprint';
import { getAvatarInitial } from '@/lib/avatar-initial';
import type { TenantPublicInfo } from './types';

export interface StaffRosterItem {
  id: number;
  nickname: string;
  rankNameAr: string;
  rankColor: string;
  rankWeight: number;
  avatarMediaId: string | null;
}

interface StaffLoginClientProps {
  tenant: TenantPublicInfo;
  roster: StaffRosterItem[];
}

export function StaffLoginClient({ tenant, roster }: StaffLoginClientProps) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberStaff, setRememberStaff] = useState(true);
  const [isStealth, setIsStealth] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(`alsultan_saved_staff_${tenant.slug}`);
        if (raw) {
          const parsed = JSON.parse(raw) as { u?: string; p?: string };
          if (parsed.u) setUsername(parsed.u);
          if (parsed.p) setPassword(parsed.p);
        }
      } catch {
        // ignore
      }
    }, 0);
    return () => window.clearTimeout(t);
  }, [tenant.slug]);
  const [destination, setDestination] = useState<'chat' | 'admin'>('chat');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const logoId =
    tenant.settings.staffLoginLogoMediaId || tenant.logoMediaId;
  const title =
    tenant.settings.staffLoginTitle ||
    `بوابة دخول طاقم إدارة ${tenant.settings.chatTitle}`;
  const subtitle =
    tenant.settings.staffLoginSubtitle ||
    'مخصصة للمالك والمراقبين والسوابر المصرح لهم فقط';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(tenant.slug)}/auth/staff-login`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            username: username.trim(),
            password,
            isStealth,
            deviceFingerprint: getOrCreateDeviceFingerprint(),
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        canAdminPanel?: boolean;
      };
      if (!res.ok) {
        setErrorMsg(data.error || 'فشل تسجيل دخول الإدارة');
        return;
      }

      try {
        const key = `alsultan_saved_staff_${tenant.slug}`;
        if (rememberStaff) {
          window.localStorage.setItem(key, JSON.stringify({ u: username.trim(), p: password }));
        } else {
          window.localStorage.removeItem(key);
        }
      } catch {
        // ignore
      }

      if (destination === 'admin' && data.canAdminPanel) {
        router.push(`/c/${tenant.slug}/admin`);
      } else {
        router.push(`/c/${tenant.slug}`);
      }
      router.refresh();
    } catch {
      setErrorMsg('حدث خطأ في الاتصال، حاول مرة أخرى');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen px-4 py-8 md:py-14 flex items-center justify-center">
      <div className="w-full max-w-4xl grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-3xl border border-white/10 bg-slate-900/85 p-6 md:p-8 shadow-2xl backdrop-blur">
          <div className="mb-6 flex items-center gap-3.5">
            {logoId ? (
              <img
                src={`/api/t/${tenant.slug}/media/${logoId}`}
                alt={title}
                className="h-12 w-12 rounded-2xl object-cover border border-white/15"
              />
            ) : (
              <div
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-lg"
                style={{ backgroundColor: tenant.settings.primaryColor }}
              >
                <Lock className="h-6 w-6" />
              </div>
            )}
            <div>
              <h1 className="text-xl font-extrabold text-white">{title}</h1>
              <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-2.5 text-sm text-rose-200"
            >
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                اسم المستخدم الإداري
              </label>
              <input
                type="text"
                name="username"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="اكتب اسم المستخدم الإداري"
                dir="ltr"
                className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white focus:border-amber-500 focus:outline-none text-left"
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
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                dir="ltr"
                className="w-full rounded-xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm text-white focus:border-amber-500 focus:outline-none text-left"
              />
            </div>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-950/60 px-4 py-2.5 cursor-pointer">
              <span className="text-xs font-bold text-slate-200">
                تذكر بيانات دخول الإدارة على هذا الجهاز
              </span>
              <input
                type="checkbox"
                checked={rememberStaff}
                onChange={(e) => {
                  const next = e.target.checked;
                  setRememberStaff(next);
                  if (!next) {
                    try {
                      window.localStorage.removeItem(`alsultan_saved_staff_${tenant.slug}`);
                    } catch {
                      // ignore
                    }
                  }
                }}
                className="alsultan-checkbox"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-950/60 px-4 py-3 cursor-pointer">
              <div className="flex items-center gap-2">
                {isStealth ? (
                  <EyeOff className="h-4 w-4 text-amber-400" />
                ) : (
                  <Eye className="h-4 w-4 text-slate-400" />
                )}
                <span className="text-xs font-bold text-white">
                  الدخول بوضع مخفي
                </span>
              </div>
              <input
                type="checkbox"
                checked={isStealth}
                onChange={(e) => setIsStealth(e.target.checked)}
                className="alsultan-checkbox"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDestination('chat')}
                className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                  destination === 'chat'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-white/10 bg-slate-950/60 text-slate-400'
                }`}
              >
                الدخول إلى الشات
              </button>
              <button
                type="button"
                onClick={() => setDestination('admin')}
                className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                  destination === 'admin'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-white/10 bg-slate-950/60 text-slate-400'
                }`}
              >
                لوحة إدارة الشات
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl py-3 text-sm font-bold text-white shadow-lg transition hover:opacity-95 disabled:opacity-60"
              style={{ backgroundColor: tenant.settings.primaryColor }}
            >
              {submitting ? 'جاري التحقق...' : 'تسجيل دخول الطاقم'}
            </button>
          </form>

          <div className="mt-6 border-t border-white/10 pt-4">
            <Link
              href={`/c/${tenant.slug}`}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              <span>العودة إلى بوابة دخول {tenant.settings.chatTitle}</span>
            </Link>
          </div>
        </section>

        {tenant.settings.staffLoginShowRoster && (
          <aside className="lg:col-span-5 rounded-3xl border border-white/10 bg-slate-900/75 p-6 shadow-2xl backdrop-blur">
            <div className="mb-4 flex items-center gap-2 border-b border-white/10 pb-3">
              <Users className="h-5 w-5 text-amber-400" />
              <h2 className="text-base font-bold text-white">طاقم الإدارة المعتمد</h2>
            </div>

            {roster.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                لا يوجد مراقبون مسجلون في القائمة حالياً.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto">
                {roster.map((staff) => (
                  <div
                    key={staff.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-slate-950/60 px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {staff.avatarMediaId ? (
                        <img
                          src={`/api/t/${tenant.slug}/media/${staff.avatarMediaId}`}
                          alt={staff.nickname}
                          className="h-8 w-8 rounded-full object-cover border border-white/15 shrink-0"
                        />
                      ) : (
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                          style={{ backgroundColor: staff.rankColor }}
                        >
                          {getAvatarInitial(staff.nickname)}
                        </div>
                      )}
                      <span className="truncate text-xs font-bold text-white">
                        {staff.nickname}
                      </span>
                    </div>
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border shrink-0"
                      style={{
                        color: staff.rankColor,
                        borderColor: `${staff.rankColor}55`,
                        backgroundColor: `${staff.rankColor}15`,
                      }}
                    >
                      <Shield className="h-3 w-3" />
                      {staff.rankNameAr}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </main>
  );
}
