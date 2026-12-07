'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  BarChart3,
  Ban,
  BookOpen,
  Camera,
  Crown,
  DoorOpen,
  FileText,
  Gift,
  Image as ImageIcon,
  KeyRound,
  Megaphone,
  Menu,
  MessageSquare,
  Palette,
  Search,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Smile,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { AdminActorSummary, AdminTabKey, AdminTenantSummary } from './types';
import { AnalyticsPanel } from './panels/AnalyticsPanel';
import { AnnouncementsPanel } from './panels/AnnouncementsPanel';
import { AuditLogPanel } from './panels/AuditLogPanel';
import { BannersPanel } from './panels/BannersPanel';
import { BansPanel } from './panels/BansPanel';
import { GiftsEventsPanel } from './panels/GiftsEventsPanel';
import { MembersPanel } from './panels/MembersPanel';
import { ModeratorsPanel } from './panels/ModeratorsPanel';
import { NameGiftsPanel } from './panels/NameGiftsPanel';
import { ProfileMomentsAdminPanel } from './panels/ProfileMomentsAdminPanel';
import { CharLimitsSimulatorPanel } from './panels/CharLimitsSimulatorPanel';
import { RanksPanel } from './panels/RanksPanel';
import { RoomsPanel } from './panels/RoomsPanel';
import { RulesBuilderPanel } from './panels/RulesBuilderPanel';
import { SmileysPanel } from './panels/SmileysPanel';
import { StaffLoginPanel } from './panels/StaffLoginPanel';
import { StoreEconomyPanel } from './panels/StoreEconomyPanel';
import { ThemeStudioPanel } from './panels/ThemeStudioPanel';
import { VipNamesPanel } from './panels/VipNamesPanel';
import { WallManagerPanel } from './panels/WallManagerPanel';
import { WordFiltersPanel } from './panels/WordFiltersPanel';

interface NavItem {
  key: AdminTabKey;
  label: string;
  group: 'r4' | '10x';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: readonly NavItem[] = [
  // R4 Mandatory 8
  { key: 'members', label: 'سجل الأعضاء', group: 'r4', icon: Users },
  { key: 'moderators', label: 'سجل المراقبين', group: 'r4', icon: ShieldCheck },
  { key: 'ranks', label: 'إدارة الدرجات والرتب', group: 'r4', icon: Award },
  { key: 'banners', label: 'محرر صفحة الدخول والبنرات', group: 'r4', icon: ImageIcon },
  { key: 'vip-names', label: 'الأسماء المميزة VIP', group: 'r4', icon: Crown },
  { key: 'word-filters', label: 'حظر الكلمات والفلاتر', group: 'r4', icon: ShieldBan },
  { key: 'rules', label: 'منشئ صفحة القوانين', group: 'r4', icon: BookOpen },
  { key: 'smileys', label: 'السمايلات', group: 'r4', icon: Smile },
  { key: 'name-gifts', label: 'هدايا الأسماء المتحركة', group: 'r4', icon: Gift },
  { key: 'staff-login', label: 'صفحة دخول الإدارة', group: 'r4', icon: KeyRound },
  // 10x Additional
  { key: 'analytics', label: 'التحليلات اللحظية', group: '10x', icon: BarChart3 },
  { key: 'theme', label: 'استوديو المظهر والهوية', group: '10x', icon: Palette },
  { key: 'rooms', label: 'مدير الغرف', group: '10x', icon: DoorOpen },
  { key: 'wall-manager', label: 'مدير الجدار', group: '10x', icon: Sparkles },
  { key: 'profile-moments', label: 'مدير الملف الشخصي واللحظات', group: '10x', icon: Camera },
  { key: 'char-limits', label: 'محاكي حدود الحروف واللايكات', group: '10x', icon: Sliders },
  { key: 'store-economy', label: 'المتجر واقتصاد النقاط', group: '10x', icon: ShoppingBag },
  { key: 'announcements', label: 'مدير التنبيهات والإعلانات', group: '10x', icon: Megaphone },
  { key: 'bans', label: 'مركز الحظر', group: '10x', icon: Ban },
  { key: 'gifts-events', label: 'الهدايا والفعاليات', group: '10x', icon: Gift },
  { key: 'audit-logs', label: 'سجل التدقيق', group: '10x', icon: FileText },
] as const;

export function AdminShell({
  slug,
  tenant,
  actor,
}: {
  slug: string;
  tenant: AdminTenantSummary;
  actor: AdminActorSummary;
}) {
  const [activeTab, setActiveTab] = useState<AdminTabKey>('analytics');
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const actorRoleLabelAr = (roleKey: string): string => {
    const map: Record<string, string> = {
      super_admin: 'إدارة المنصة',
      support: 'الدعم الفني',
      owner: 'مالك الشات',
      super: 'سوبر مراقب',
      moderator: 'مراقب',
      vip: 'عضو مميز',
      member: 'عضو مسجّل',
    };
    return map[roleKey] ?? roleKey;
  };

  const onNotify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 4000);
  }, []);

  const normQuery = sidebarQuery.trim().toLowerCase();
  const r4Items = NAV_ITEMS.filter(
    (i) => i.group === 'r4' && (!normQuery || i.label.toLowerCase().includes(normQuery))
  );
  const tenXItems = NAV_ITEMS.filter(
    (i) => i.group === '10x' && (!normQuery || i.label.toLowerCase().includes(normQuery))
  );

  const selectTab = (key: AdminTabKey) => {
    setActiveTab(key);
    setMobileNavOpen(false);
  };

  const renderSidebarLinks = () => (
    <div className="space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          data-testid="admin-sidebar-search"
          value={sidebarQuery}
          onChange={(e) => setSidebarQuery(e.target.value)}
          placeholder="ابحث عن أداة..."
          className="w-full rounded-xl border border-slate-700/80 bg-slate-950/90 py-2 ps-9 pe-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
        />
      </div>

      {r4Items.length === 0 && tenXItems.length === 0 ? (
        <p className="py-4 text-center text-xs text-slate-400">
          لا توجد أداة مطابقة للبحث
        </p>
      ) : (
      <div className="space-y-5">
      {r4Items.length > 0 && (
      <div>
        <div className="mb-2 px-3 text-[11px] font-bold tracking-wider text-amber-400">
          وحدات الإدارة الأساسية
        </div>
        <div className="space-y-1">
          {r4Items.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => selectTab(item.key)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-amber-500 text-slate-950 font-bold shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      )}

      {tenXItems.length > 0 && (
      <div>
        <div className="mb-2 px-3 text-[11px] font-bold tracking-wider text-indigo-400">
          أدوات التحكم المتقدمة
        </div>
        <div className="space-y-1">
          {tenXItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => selectTab(item.key)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-indigo-500 text-white font-bold shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      )}
      </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top White-Label Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="فتح القائمة"
              className="rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-200 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold text-white sm:text-lg">
                لوحة إدارة {tenant.name}
              </h1>
              <p className="text-xs text-slate-400">
                المشرف: <span className="text-amber-300 font-semibold">{actor.label}</span> •{' '}
                <span>{actorRoleLabelAr(actor.roleKey)}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link
              href={`/c/${slug}/rules`}
              className="hidden sm:inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-slate-300 hover:bg-slate-800"
            >
              <BookOpen className="h-3.5 w-3.5" />
              القوانين
            </Link>
            <Link
              href={`/c/${slug}/staff-login`}
              className="hidden sm:inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-slate-300 hover:bg-slate-800"
            >
              <KeyRound className="h-3.5 w-3.5" />
              دخول الإدارة
            </Link>
            <Link
              href={`/c/${slug}`}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 font-bold text-slate-950 hover:bg-amber-400"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              العودة إلى الشات
            </Link>
          </div>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-72 max-w-[85vw] overflow-y-auto border-e border-slate-800 bg-slate-950 p-4 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
              <span className="font-bold text-white">أقسام لوحة الإدارة</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarLinks()}
          </div>
          <div
            className="flex-1 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content Layout */}
      <div className="mx-auto flex max-w-7xl gap-6 px-4 py-6">
        <aside className="hidden w-68 shrink-0 lg:block">
          <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            {renderSidebarLinks()}
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          {toast && (
            <div
              role="status"
              className={`mb-5 rounded-2xl border px-4 py-3 text-sm font-medium ${
                toast.type === 'error'
                  ? 'border-rose-500/40 bg-rose-950/70 text-rose-200'
                  : 'border-emerald-500/40 bg-emerald-950/70 text-emerald-200'
              }`}
            >
              {toast.msg}
            </div>
          )}

          {activeTab === 'analytics' && <AnalyticsPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'members' && <MembersPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'moderators' && <ModeratorsPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'ranks' && <RanksPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'banners' && <BannersPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'vip-names' && <VipNamesPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'word-filters' && <WordFiltersPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'rules' && <RulesBuilderPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'smileys' && <SmileysPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'name-gifts' && <NameGiftsPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'staff-login' && <StaffLoginPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'theme' && <ThemeStudioPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'rooms' && <RoomsPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'wall-manager' && <WallManagerPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'profile-moments' && (
            <ProfileMomentsAdminPanel slug={slug} onNotify={onNotify} />
          )}
          {activeTab === 'char-limits' && (
            <CharLimitsSimulatorPanel slug={slug} onNotify={onNotify} />
          )}
          {activeTab === 'store-economy' && <StoreEconomyPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'announcements' && <AnnouncementsPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'bans' && <BansPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'gifts-events' && <GiftsEventsPanel slug={slug} onNotify={onNotify} />}
          {activeTab === 'audit-logs' && <AuditLogPanel slug={slug} onNotify={onNotify} />}
        </main>
      </div>
    </div>
  );
}
