'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Crown,
  Headphones,
  Home,
  LayoutDashboard,
  LogOut,
  Pencil,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { PlatformRole } from '@/lib/auth';

interface PlatformNavbarProps {
  user: {
    userId: number;
    username: string;
    displayName: string;
    role: PlatformRole;
  };
  activeSection: 'super-admin' | 'support' | 'owner';
  onEditProfile?: () => void;
}

const ROLE_META: Record<
  PlatformRole,
  { labelAr: string; badgeClass: string; Icon: typeof Crown }
> = {
  super_admin: {
    labelAr: 'المدير الأعلى العام',
    badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    Icon: Crown,
  },
  support: {
    labelAr: 'دعم فني المنصة',
    badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    Icon: Headphones,
  },
  owner: {
    labelAr: 'مدير / مالك شات',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    Icon: UserCheck,
  },
};

export default function PlatformNavbar({
  user,
  activeSection,
  onEditProfile,
}: PlatformNavbarProps) {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const meta = ROLE_META[user.role];
  const RoleIcon = meta.Icon;

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch('/api/platform/auth/logout', { method: 'POST' });
    } finally {
      router.push('/platform/login');
      router.refresh();
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-slate-950/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-xl px-2 py-1 transition hover:bg-white/5"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-slate-950 shadow-lg shadow-amber-500/20">
              <Crown className="h-5 w-5" />
            </div>
            <div>
              <div className="font-display text-lg font-extrabold tracking-tight text-white">
                منصة السلطان
              </div>
              <div className="text-[11px] text-amber-300/80">
                Al-Sultan Cloud Portal
              </div>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-1.5 ms-4">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-slate-300 transition hover:bg-white/5 hover:text-white"
            >
              <Home className="h-4 w-4" />
              <span>الرئيسية</span>
            </Link>
            {user.role === 'super_admin' && (
              <Link
                href="/platform/super-admin"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  activeSection === 'super-admin'
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                <span>إدارة المنصة</span>
              </Link>
            )}
            {(user.role === 'super_admin' || user.role === 'support') && (
              <Link
                href="/platform/support"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  activeSection === 'support'
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <Headphones className="h-4 w-4" />
                <span>الدعم الفني</span>
              </Link>
            )}
            {(user.role === 'super_admin' || user.role === 'owner') && (
              <Link
                href="/platform/owner"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  activeSection === 'owner'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <LayoutDashboard className="h-4 w-4" />
                <span>شاتاتي</span>
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {onEditProfile ? (
            <button
              type="button"
              onClick={onEditProfile}
              data-testid="navbar-edit-profile-btn"
              title="تعديل بيانات وهوية حساب المدير الأعلى"
              className="group flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-slate-900/80 px-3 py-1.5 text-start transition hover:border-amber-400/60 hover:bg-amber-500/10"
            >
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
              >
                <RoleIcon className="h-3.5 w-3.5" />
                <span>{meta.labelAr}</span>
              </span>
              <div className="text-start">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                  <span>{user.displayName}</span>
                  <Pencil className="h-3 w-3 text-amber-300 opacity-75 transition group-hover:opacity-100" />
                </div>
                <div className="text-[11px] text-slate-400" dir="ltr">
                  @{user.username}
                </div>
              </div>
            </button>
          ) : (
            <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-slate-900/70 px-3 py-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
              >
                <RoleIcon className="h-3.5 w-3.5" />
                <span>{meta.labelAr}</span>
              </span>
              <div className="text-start">
                <div className="text-sm font-semibold text-white">
                  {user.displayName}
                </div>
                <div className="text-[11px] text-slate-400" dir="ltr">
                  @{user.username}
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <LogOut className="h-4 w-4" />
            <span>{loggingOut ? 'جاري الخروج...' : 'تسجيل الخروج'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
