'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  Check,
  Copy,
  Crown,
  ExternalLink,
  HardDrive,
  MessageSquare,
  RefreshCw,
  Settings,
  Users,
} from 'lucide-react';
import type { PlatformContext } from '@/lib/auth';
import PlatformNavbar from './PlatformNavbar';

interface OwnedTenantItem {
  id: number;
  slug: string;
  name: string;
  status: 'active' | 'suspended' | 'archived';
  plan: string;
  maxRooms: number;
  maxOnline: number;
  maxStorageMb: number;
  shareUrl: string;
  adminUrl: string;
  roomsCount: number;
  membersCount: number;
  onlineCount: number;
  storageMb: number;
}

interface OwnerDashboardProps {
  currentUser: PlatformContext;
}

export default function OwnerDashboard({ currentUser }: OwnerDashboardProps) {
  const router = useRouter();
  const [tenants, setTenants] = useState<OwnedTenantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [enteringId, setEnteringId] = useState<number | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOwned = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/platform/owner/tenants');
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر تحميل شاتاتك');
        return;
      }
      setTenants(data.tenants || []);
    } catch {
      setErrorMsg('حدث خطأ في الاتصال بالخادم');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/platform/owner/tenants');
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          setErrorMsg(data.error || 'تعذر تحميل شاتاتك');
          return;
        }
        setTenants(data.tenants || []);
      } catch {
        if (active) setErrorMsg('حدث خطأ في الاتصال بالخادم');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function handleCopyLink(slug: string) {
    const fullUrl = `${window.location.origin}/c/${slug}`;
    setErrorMsg(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard_unavailable');
      }
      await navigator.clipboard.writeText(fullUrl);
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug(null), 2000);
    } catch {
      setErrorMsg(`تعذر النسخ التلقائي — يمكنك نسخ الرابط يدوياً: ${fullUrl}`);
    }
  }

  async function handleEnterAsOwner(tenantId: number) {
    setErrorMsg(null);
    setEnteringId(tenantId);
    try {
      const res = await fetch(`/api/platform/tenants/${tenantId}/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر الدخول إلى الشات');
        return;
      }
      router.push(data.redirectUrl);
    } catch {
      setErrorMsg('حدث خطأ أثناء الاتصال بالخادم');
    } finally {
      setEnteringId(null);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <PlatformNavbar user={currentUser} activeSection="owner" />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-emerald-500/30 bg-gradient-to-l from-emerald-500/15 via-slate-900/90 to-slate-900/90 p-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-emerald-300">
              <Crown className="h-4 w-4" />
              <span>لوحة مدير الشات — إدارة الشاتات المستقلة</span>
            </div>
            <h1 className="font-display text-2xl font-extrabold text-white sm:text-3xl">
              مرحباً {currentUser.displayName}
            </h1>
            <p className="text-sm text-slate-300">
              هنا تظهر روابط الشاتات الخاصة بك مع إمكانية الدخول الفوري كمالك أو فتح لوحة الإدارة الداخلية.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadOwned()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/10"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
            {errorMsg}
          </div>
        )}

        {tenants.length === 0 ? (
          <div className="rounded-3xl border border-white/10 bg-slate-900/70 p-10 text-center space-y-3">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
              <MessageSquare className="h-7 w-7" />
            </div>
            <h2 className="font-display text-xl font-bold text-white">
              {loading
                ? 'جاري تحميل شاتاتك...'
                : 'لا يوجد شات مخصص لحسابك بعد'}
            </h2>
            {!loading && (
              <p className="max-w-md mx-auto text-sm text-slate-400">
                يمكن للمدير الأعلى للمنصة إنشاء ومنح شات جديد وربطه باسم المستخدم الخاص بك{' '}
                <code className="text-amber-300" dir="ltr">
                  @{currentUser.username}
                </code>{' '}
                ليظهر هنا فوراً.
              </p>
            )}
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            {tenants.map((tenant) => (
              <div
                key={tenant.id}
                className="rounded-3xl border border-white/10 bg-slate-900/90 p-6 [content-visibility:auto] [contain-intrinsic-size:320px] space-y-5 transition hover:border-amber-500/35"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      {tenant.name}
                    </h2>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                      <span>الباقة: {tenant.plan}</span>
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-bold ${
                      tenant.status === 'active'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {tenant.status === 'active' ? 'نشط' : 'موقوف مؤقتاً'}
                  </span>
                </div>

                {/* Shareable URL box */}
                <div className="rounded-2xl border border-amber-500/25 bg-slate-950/80 p-3.5">
                  <div className="text-[11px] font-semibold text-slate-400 mb-1.5">
                    رابط الشات المستقل الخاص بك:
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code
                      dir="ltr"
                      className="text-sm font-mono font-bold text-amber-300"
                    >
                      /c/{tenant.slug}
                    </code>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyLink(tenant.slug)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
                      >
                        {copiedSlug === tenant.slug ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                            <span>تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>نسخ الرابط</span>
                          </>
                        )}
                      </button>
                      <Link
                        href={`/c/${tenant.slug}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>فتح</span>
                      </Link>
                    </div>
                  </div>
                </div>

                {/* Stats */}
                <div className="grid grid-cols-4 gap-2 rounded-2xl border border-white/10 bg-slate-950/60 p-3 text-center text-xs">
                  <div>
                    <div className="text-slate-400 flex items-center justify-center gap-1">
                      <Activity className="h-3.5 w-3.5 text-emerald-400" />
                      <span>متصلون</span>
                    </div>
                    <div className="mt-1 font-bold text-emerald-300">
                      {tenant.onlineCount} / {tenant.maxOnline}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 flex items-center justify-center gap-1">
                      <Users className="h-3.5 w-3.5 text-sky-400" />
                      <span>الأعضاء</span>
                    </div>
                    <div className="mt-1 font-bold text-white">
                      {tenant.membersCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 flex items-center justify-center gap-1">
                      <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
                      <span>الغرف</span>
                    </div>
                    <div className="mt-1 font-bold text-white">
                      {tenant.roomsCount} / {tenant.maxRooms}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 flex items-center justify-center gap-1">
                      <HardDrive className="h-3.5 w-3.5 text-purple-400" />
                      <span>التخزين</span>
                    </div>
                    <div className="mt-1 font-bold text-white">
                      {tenant.storageMb} MB
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={
                      tenant.status !== 'active' || enteringId === tenant.id
                    }
                    onClick={() => void handleEnterAsOwner(tenant.id)}
                    className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-4 py-3 text-sm font-extrabold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-300 hover:to-amber-500 disabled:opacity-50"
                  >
                    <Crown className="h-4 w-4" />
                    <span>
                      {enteringId === tenant.id
                        ? 'جاري الدخول...'
                        : 'دخول الشات كمالك'}
                    </span>
                  </button>

                  <Link
                    href={`/c/${tenant.slug}/admin`}
                    className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-4 py-3 text-sm font-bold text-emerald-200 transition hover:bg-emerald-500/25"
                  >
                    <Settings className="h-4 w-4" />
                    <span>لوحة إدارة الشات</span>
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
