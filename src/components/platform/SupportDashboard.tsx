'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  Headphones,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { PlatformContext } from '@/lib/auth';
import PlatformNavbar from './PlatformNavbar';

interface SupportTenantItem {
  id: number;
  slug: string;
  name: string;
  status: string;
  plan: string;
  maxRooms: number;
  maxOnline: number;
  ownerDisplayName: string | null;
  ownerUsername: string | null;
  shareUrl: string;
  roomsCount: number;
  membersCount: number;
  onlineCount: number;
}

interface SupportDashboardProps {
  currentUser: PlatformContext;
}

export default function SupportDashboard({
  currentUser,
}: SupportDashboardProps) {
  const router = useRouter();
  const [tenants, setTenants] = useState<SupportTenantItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [enteringId, setEnteringId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTenants = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/platform/support/tenants');
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر تحميل قائمة الشاتات');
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
        const res = await fetch('/api/platform/support/tenants');
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          setErrorMsg(data.error || 'تعذر تحميل قائمة الشاتات');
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        (t.ownerDisplayName || '').toLowerCase().includes(q)
    );
  }, [tenants, search]);

  async function handleEnterAsSupport(tenantId: number) {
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
      setErrorMsg('حدث خطأ أثناء الدخول إلى الشات');
    } finally {
      setEnteringId(null);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <PlatformNavbar user={currentUser} activeSection="support" />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-sky-500/30 bg-gradient-to-l from-sky-500/15 via-slate-900/90 to-slate-900/90 p-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-500/15 px-3 py-1 text-xs font-bold text-sky-300">
              <ShieldCheck className="h-4 w-4" />
              <span>دعم فني المنصة — صلاحية مساعدة فنية موثقة</span>
            </div>
            <h1 className="font-display text-2xl font-extrabold text-white sm:text-3xl">
              بوابة فريق الدعم الفني والمساندة
            </h1>
            <p className="text-sm text-slate-300">
              استعرض الشاتات النشطة وادخل مباشرة بشارة «دعم فني المنصة» لتقديم المساعدة الفورية.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadTenants()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/10"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث الشاتات</span>
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/65 p-4">
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم الشات أو المعرف..."
              className="w-full rounded-xl border border-white/10 bg-slate-950/80 py-2.5 pe-4 ps-10 text-sm text-white placeholder:text-slate-500 focus:border-sky-500/50 focus:outline-none"
            />
          </div>
          <div className="text-xs text-slate-400">
            الشاتات النشطة المتاحة للدعم:{' '}
            <strong className="text-white">{filtered.length}</strong>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filtered.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-white/10 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
              {loading ? 'جاري تحميل الشاتات...' : 'لا توجد شاتات نشطة مطابقة للبحث.'}
            </div>
          ) : (
            filtered.map((tenant) => (
              <div
                key={tenant.id}
                className="flex flex-col justify-between rounded-2xl border border-white/10 bg-slate-900/90 p-5 [content-visibility:auto] [contain-intrinsic-size:260px] transition hover:border-sky-500/40"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="font-display text-lg font-extrabold text-white">
                        {tenant.name}
                      </h2>
                      <code
                        dir="ltr"
                        className="text-xs font-mono text-sky-300"
                      >
                        /c/{tenant.slug}
                      </code>
                    </div>
                    <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                      نشط
                    </span>
                  </div>

                  <div className="text-xs text-slate-400">
                    صاحب الشات:{' '}
                    <strong className="text-slate-200">
                      {tenant.ownerDisplayName || 'غير محدد'}
                    </strong>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/10 bg-slate-950/60 p-3 text-center text-xs">
                    <div>
                      <div className="flex items-center justify-center gap-1 text-slate-400">
                        <Activity className="h-3.5 w-3.5 text-emerald-400" />
                        <span>متصل</span>
                      </div>
                      <div className="mt-1 font-bold text-emerald-300">
                        {tenant.onlineCount}
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-center gap-1 text-slate-400">
                        <Users className="h-3.5 w-3.5 text-sky-400" />
                        <span>أعضاء</span>
                      </div>
                      <div className="mt-1 font-bold text-white">
                        {tenant.membersCount}
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-center gap-1 text-slate-400">
                        <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
                        <span>غرف</span>
                      </div>
                      <div className="mt-1 font-bold text-white">
                        {tenant.roomsCount}
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={enteringId === tenant.id}
                  onClick={() => void handleEnterAsSupport(tenant.id)}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-sky-400 to-sky-600 px-4 py-2.5 text-xs font-extrabold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:from-sky-300 hover:to-sky-500 disabled:opacity-60"
                >
                  <Headphones className="h-4 w-4" />
                  <span>
                    {enteringId === tenant.id
                      ? 'جاري تجهيز جلسة الدعم...'
                      : 'دخول كدعم فني للمنصة'}
                  </span>
                </button>
              </div>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
