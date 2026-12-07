'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  Archive,
  Check,
  Copy,
  Crown,
  EyeOff,
  FileText,
  Globe,
  HardDrive,
  MessageSquare,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import type { PlatformContext } from '@/lib/auth';
import { ALL_COUNTRIES, getCountryInfo } from '@/lib/countries';
import { getNickGradientClass, NICK_GRADIENT_PRESETS } from '@/lib/name-gradients';
import PlatformNavbar from './PlatformNavbar';

interface TenantItem {
  id: number;
  slug: string;
  name: string;
  ownerUserId: number;
  status: 'active' | 'suspended' | 'archived';
  plan: string;
  maxRooms: number;
  maxOnline: number;
  maxStorageMb: number;
  createdAt: string;
  ownerUsername: string | null;
  ownerDisplayName: string | null;
  shareUrl: string;
  adminUrl: string;
  roomsCount: number;
  membersCount: number;
  onlineCount: number;
  storageBytes: number;
  storageMb: number;
}

interface PlatformUserItem {
  id: number;
  username: string;
  displayName: string;
  email: string | null;
  role: 'super_admin' | 'support' | 'owner';
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  tenantsCount: number;
}

interface AuditLogItem {
  id: number;
  tenantId: number | null;
  actorPlatformUserId: number | null;
  actorLabel: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  reason: string | null;
  createdAt: string;
  tenantSlug: string | null;
  tenantName: string | null;
}

interface OverviewKpis {
  totalTenants: number;
  activeTenants: number;
  suspendedTenants: number;
  archivedTenants: number;
  totalUsers: number;
  ownersCount: number;
  supportCount: number;
  totalMembers: number;
  totalOnline: number;
  totalMessages: number;
  totalStorageMb: number;
}

interface SuperAdminDashboardProps {
  currentUser: PlatformContext;
}

const PLAN_LABELS: Record<string, string> = {
  starter: 'الباقة الأساسية',
  royal: 'الباقة الملكية',
  sultan: 'باقة السلطان',
  enterprise: 'باقة المؤسسات',
};

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  active: {
    label: 'نشط',
    cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  suspended: {
    label: 'موقوف',
    cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  archived: {
    label: 'مؤرشف',
    cls: 'border-slate-500/40 bg-slate-500/15 text-slate-300',
  },
};

export default function SuperAdminDashboard({
  currentUser,
}: SuperAdminDashboardProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<
    'overview' | 'tenants' | 'users' | 'audit'
  >('tenants');

  const [kpis, setKpis] = useState<OverviewKpis | null>(null);
  const [tenants, setTenants] = useState<TenantItem[]>([]);
  const [users, setUsers] = useState<PlatformUserItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [tenantSearch, setTenantSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [visibleTenantsCount, setVisibleTenantsCount] = useState(30);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [visibleUsersCount, setVisibleUsersCount] = useState(50);
  const [auditScope, setAuditScope] = useState<'all' | 'platform' | 'tenants'>('all');

  const [activeUser, setActiveUser] = useState<PlatformContext>(currentUser);
  const [stealthEntry, setStealthEntry] = useState(false);
  const [enteringTenantId, setEnteringTenantId] = useState<number | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  // Super Admin Identity / Profile Editor Modal
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [syncingIdentity, setSyncingIdentity] = useState(false);
  const [profileDisplayName, setProfileDisplayName] = useState(currentUser.displayName);
  const [profileChatNickname, setProfileChatNickname] = useState(currentUser.displayName);
  const [profileUsername, setProfileUsername] = useState(currentUser.username);
  const [profileEmail, setProfileEmail] = useState('');
  const [profileNewPassword, setProfileNewPassword] = useState('');
  const [profileCountry, setProfileCountry] = useState('IQ');
  const [profileNickColor, setProfileNickColor] = useState('#f59e0b');
  const [profileNickGradient, setProfileNickGradient] = useState('');
  const [profileStatusBio, setProfileStatusBio] = useState('إدارة المنصة');
  const [profileSyncOnSave, setProfileSyncOnSave] = useState(true);
  const [linkedTenantsCount, setLinkedTenantsCount] = useState(0);

  // Permanent Tenant Delete Double-Confirmation Modal
  const [deletingTenant, setDeletingTenant] = useState<TenantItem | null>(null);
  const [confirmDeleteSlug, setConfirmDeleteSlug] = useState('');
  const [deletingTenantBusy, setDeletingTenantBusy] = useState(false);

  // Create Tenant Modal
  const [showCreateTenant, setShowCreateTenant] = useState(false);
  const [creatingTenant, setCreatingTenant] = useState(false);
  const [newTenantName, setNewTenantName] = useState('');
  const [newTenantSlug, setNewTenantSlug] = useState('');
  const [newTenantOwnerId, setNewTenantOwnerId] = useState('');
  const [newTenantPlan, setNewTenantPlan] = useState('royal');
  const [newTenantMaxRooms, setNewTenantMaxRooms] = useState('25');
  const [newTenantMaxOnline, setNewTenantMaxOnline] = useState('500');
  const [newTenantMaxStorage, setNewTenantMaxStorage] = useState('512');
  const [newTenantTheme, setNewTenantTheme] = useState('royal-dark');
  const [newTenantWelcome, setNewTenantWelcome] = useState('');

  // Edit Tenant Modal
  const [editingTenant, setEditingTenant] = useState<TenantItem | null>(null);
  const [editTenantName, setEditTenantName] = useState('');
  const [editTenantPlan, setEditTenantPlan] = useState('royal');
  const [editTenantStatus, setEditTenantStatus] = useState<'active' | 'suspended' | 'archived'>('active');
  const [editTenantOwnerId, setEditTenantOwnerId] = useState('');
  const [editTenantMaxRooms, setEditTenantMaxRooms] = useState('25');
  const [editTenantMaxOnline, setEditTenantMaxOnline] = useState('500');
  const [editTenantMaxStorage, setEditTenantMaxStorage] = useState('512');
  const [savingTenantEdit, setSavingTenantEdit] = useState(false);

  // Create User Modal
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'owner' | 'support'>('owner');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewRes, tenantsRes, usersRes, auditRes, profileRes] = await Promise.all([
        fetch('/api/platform/super-admin/overview'),
        fetch('/api/platform/super-admin/tenants'),
        fetch('/api/platform/super-admin/users'),
        fetch('/api/platform/super-admin/audit?limit=100'),
        fetch('/api/platform/super-admin/profile'),
      ]);

      if (overviewRes.ok) {
        const d = await overviewRes.json();
        setKpis(d.kpis);
      }
      if (tenantsRes.ok) {
        const d = await tenantsRes.json();
        setTenants(d.tenants || []);
      }
      if (usersRes.ok) {
        const d = await usersRes.json();
        setUsers(d.users || []);
      }
      if (auditRes.ok) {
        const d = await auditRes.json();
        setAuditLogs(d.logs || []);
      }
      if (profileRes.ok) {
        const d = await profileRes.json();
        if (d.user) {
          setActiveUser((prev) => ({
            ...prev,
            username: d.user.username ?? prev.username,
            displayName: d.user.displayName ?? prev.displayName,
          }));
          setProfileDisplayName(d.user.displayName ?? '');
          setProfileUsername(d.user.username ?? '');
          setProfileEmail(d.user.email ?? '');
        }
        if (d.profile) {
          setProfileChatNickname(d.profile.chatNickname ?? '');
          setProfileCountry(d.profile.country ?? 'IQ');
          setProfileNickColor(d.profile.nickColor ?? '#f59e0b');
          setProfileNickGradient(d.profile.nickGradient ?? '');
          setProfileStatusBio(d.profile.statusBio ?? 'إدارة المنصة');
        }
        setLinkedTenantsCount(Number(d.linkedTenantsCount ?? 0));
      }
    } catch {
      setFeedback({ type: 'error', text: 'تعذر تحميل بيانات لوحة الإدارة' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [overviewRes, tenantsRes, usersRes, auditRes, profileRes] = await Promise.all([
          fetch('/api/platform/super-admin/overview'),
          fetch('/api/platform/super-admin/tenants'),
          fetch('/api/platform/super-admin/users'),
          fetch('/api/platform/super-admin/audit?limit=100'),
          fetch('/api/platform/super-admin/profile'),
        ]);
        if (!active) return;

        if (overviewRes.ok) {
          const d = await overviewRes.json();
          if (active) setKpis(d.kpis);
        }
        if (tenantsRes.ok) {
          const d = await tenantsRes.json();
          if (active) setTenants(d.tenants || []);
        }
        if (usersRes.ok) {
          const d = await usersRes.json();
          if (active) setUsers(d.users || []);
        }
        if (auditRes.ok) {
          const d = await auditRes.json();
          if (active) setAuditLogs(d.logs || []);
        }
        if (profileRes.ok) {
          const d = await profileRes.json();
          if (active && d.user) {
            setActiveUser((prev) => ({
              ...prev,
              username: d.user.username ?? prev.username,
              displayName: d.user.displayName ?? prev.displayName,
            }));
            setProfileDisplayName(d.user.displayName ?? '');
            setProfileUsername(d.user.username ?? '');
            setProfileEmail(d.user.email ?? '');
          }
          if (active && d.profile) {
            setProfileChatNickname(d.profile.chatNickname ?? '');
            setProfileCountry(d.profile.country ?? 'IQ');
            setProfileNickColor(d.profile.nickColor ?? '#f59e0b');
            setProfileNickGradient(d.profile.nickGradient ?? '');
            setProfileStatusBio(d.profile.statusBio ?? 'إدارة المنصة');
          }
          if (active) {
            setLinkedTenantsCount(Number(d.linkedTenantsCount ?? 0));
          }
        }
      } catch {
        if (active) {
          setFeedback({ type: 'error', text: 'تعذر تحميل بيانات لوحة الإدارة' });
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const eligibleOwners = useMemo(
    () =>
      users.filter(
        (u) => u.isActive && (u.role === 'owner' || u.role === 'super_admin')
      ),
    [users]
  );

  const effectiveNewTenantOwnerId =
    newTenantOwnerId || (eligibleOwners[0] ? String(eligibleOwners[0].id) : '');

  const filteredTenants = useMemo(() => {
    const q = tenantSearch.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        (t.ownerDisplayName || '').toLowerCase().includes(q)
      );
    });
  }, [tenants, tenantSearch, statusFilter]);

  const visibleTenants = useMemo(
    () => filteredTenants.slice(0, visibleTenantsCount),
    [filteredTenants, visibleTenantsCount]
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userRoleFilter]);

  const visibleUsers = useMemo(
    () => filteredUsers.slice(0, visibleUsersCount),
    [filteredUsers, visibleUsersCount]
  );

  const filteredAudit = useMemo(() => {
    if (auditScope === 'platform') {
      return auditLogs.filter((l) => l.tenantId === null);
    }
    if (auditScope === 'tenants') {
      return auditLogs.filter((l) => l.tenantId !== null);
    }
    return auditLogs;
  }, [auditLogs, auditScope]);

  async function handleEnterAsSuperAdmin(tenant: TenantItem) {
    setFeedback(null);
    setEnteringTenantId(tenant.id);
    try {
      const res = await fetch(`/api/platform/tenants/${tenant.id}/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stealth: stealthEntry,
          identityMode: stealthEntry ? 'stealth' : 'official',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: data.error || 'تعذر الدخول إلى الشات',
        });
        return;
      }
      router.push(data.redirectUrl);
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ أثناء الاتصال بالخادم' });
    } finally {
      setEnteringTenantId(null);
    }
  }

  async function handleCopyShareUrl(slug: string) {
    const url = `${window.location.origin}/c/${slug}`;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard_unavailable');
      }
      await navigator.clipboard.writeText(url);
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug(null), 2000);
    } catch {
      setFeedback({
        type: 'error',
        text: `تعذر النسخ التلقائي — يمكنك نسخ الرابط يدوياً: ${url}`,
      });
    }
  }

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setCreatingTenant(true);
    try {
      const res = await fetch('/api/platform/super-admin/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newTenantName,
          slug: newTenantSlug,
          ownerUserId: Number(effectiveNewTenantOwnerId),
          plan: newTenantPlan,
          maxRooms: Number(newTenantMaxRooms),
          maxOnline: Number(newTenantMaxOnline),
          maxStorageMb: Number(newTenantMaxStorage),
          themePreset: newTenantTheme,
          welcomeMessage: newTenantWelcome || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'فشل إنشاء الشات' });
        return;
      }
      setShowCreateTenant(false);
      setNewTenantName('');
      setNewTenantSlug('');
      setNewTenantWelcome('');
      setFeedback({
        type: 'success',
        text: `تم إنشاء ومنح الشات بنجاح! الرابط المباشر: ${data.shareUrl}`,
      });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'تعذر الاتصال بالخادم' });
    } finally {
      setCreatingTenant(false);
    }
  }

  function openEditModal(t: TenantItem) {
    setEditingTenant(t);
    setEditTenantName(t.name);
    setEditTenantPlan(t.plan);
    setEditTenantStatus(t.status);
    setEditTenantOwnerId(String(t.ownerUserId));
    setEditTenantMaxRooms(String(t.maxRooms));
    setEditTenantMaxOnline(String(t.maxOnline));
    setEditTenantMaxStorage(String(t.maxStorageMb));
  }

  async function handleSaveTenantEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTenant) return;
    setSavingTenantEdit(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/platform/super-admin/tenants/${editingTenant.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: editTenantName,
            plan: editTenantPlan,
            status: editTenantStatus,
            ownerUserId: Number(editTenantOwnerId),
            maxRooms: Number(editTenantMaxRooms),
            maxOnline: Number(editTenantMaxOnline),
            maxStorageMb: Number(editTenantMaxStorage),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'تعذر حفظ التعديلات' });
        return;
      }
      setEditingTenant(null);
      setFeedback({ type: 'success', text: 'تم تحديث بيانات الشات بنجاح' });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ في الشبكة' });
    } finally {
      setSavingTenantEdit(false);
    }
  }

  async function handleToggleTenantStatus(t: TenantItem) {
    const nextStatus = t.status === 'active' ? 'suspended' : 'active';
    setFeedback(null);
    try {
      const res = await fetch(`/api/platform/super-admin/tenants/${t.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'فشل تغيير الحالة' });
        return;
      }
      setFeedback({
        type: 'success',
        text:
          nextStatus === 'active'
            ? `تم تفعيل شات ${t.name}`
            : `تم إيقاف شات ${t.name} مؤقتاً`,
      });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ في الاتصال بالخادم' });
    }
  }

  async function openProfileModal() {
    setShowProfileModal(true);
    setLoadingProfile(true);
    setProfileNewPassword('');
    try {
      const res = await fetch('/api/platform/super-admin/profile');
      if (res.ok) {
        const d = await res.json();
        if (d.user) {
          setProfileDisplayName(d.user.displayName ?? '');
          setProfileUsername(d.user.username ?? '');
          setProfileEmail(d.user.email ?? '');
        }
        if (d.profile) {
          setProfileChatNickname(d.profile.chatNickname ?? '');
          setProfileCountry(d.profile.country ?? 'IQ');
          setProfileNickColor(d.profile.nickColor ?? '#f59e0b');
          setProfileNickGradient(d.profile.nickGradient ?? '');
          setProfileStatusBio(d.profile.statusBio ?? 'إدارة المنصة');
        }
        setLinkedTenantsCount(Number(d.linkedTenantsCount ?? 0));
      }
    } finally {
      setLoadingProfile(false);
    }
  }

  async function handleSaveSuperAdminProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/platform/super-admin/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: profileDisplayName,
          chatNickname: profileChatNickname,
          username: profileUsername,
          email: profileEmail || null,
          newPassword: profileNewPassword || undefined,
          country: profileCountry,
          nickColor: profileNickColor,
          nickGradient: profileNickGradient || null,
          statusBio: profileStatusBio,
          syncAllTenants: profileSyncOnSave,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'تعذر حفظ بيانات الحساب' });
        return;
      }
      if (data.user) {
        setActiveUser((prev) => ({
          ...prev,
          username: data.user.username,
          displayName: data.user.displayName,
        }));
      }
      setProfileNewPassword('');
      setShowProfileModal(false);
      setFeedback({
        type: 'success',
        text: profileSyncOnSave
          ? `تم تحديث هويتك ومزامنتها على ${data.syncedTenantsCount ?? 0} شات بنجاح ✨`
          : 'تم تحديث بيانات حساب المدير الأعلى بنجاح ✨',
      });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'تعذر الاتصال بالخادم' });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSyncIdentityAllTenants() {
    setSyncingIdentity(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/platform/super-admin/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_all_tenants' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'تعذر المزامنة' });
        return;
      }
      setFeedback({
        type: 'success',
        text: `تم تطبيق هويتك (${data.profile?.chatNickname ?? profileChatNickname}) والعلم المختار على ${data.updatedCount ?? 0} عضوية شات حالية 👑`,
      });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ أثناء الاتصال بالخادم' });
    } finally {
      setSyncingIdentity(false);
    }
  }

  async function handlePermanentDeleteTenant(e: React.FormEvent) {
    e.preventDefault();
    if (!deletingTenant) return;
    if (confirmDeleteSlug.trim().toLowerCase() !== deletingTenant.slug.toLowerCase()) {
      setFeedback({
        type: 'error',
        text: `يرجى كتابة معرف الشات بدقة (${deletingTenant.slug}) لتأكيد الحذف النهائي`,
      });
      return;
    }
    setDeletingTenantBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/platform/super-admin/tenants/${deletingTenant.id}?permanent=1`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            permanent: true,
            confirmSlug: confirmDeleteSlug.trim(),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'فشل الحذف النهائي للشات' });
        return;
      }
      const deletedName = deletingTenant.name;
      setDeletingTenant(null);
      setConfirmDeleteSlug('');
      setFeedback({
        type: 'success',
        text: `تم حذف الشات "${deletedName}" وجميع بياناته نهائياً من قاعدة البيانات`,
      });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ في الاتصال بالخادم' });
    } finally {
      setDeletingTenantBusy(false);
    }
  }

  async function handleArchiveTenant(t: TenantItem) {
    if (!confirm(`هل تريد أرشفة الشات "${t.name}"؟ لن يظهر للزوار بعد الأرشفة.`)) {
      return;
    }
    setFeedback(null);
    try {
      const res = await fetch(`/api/platform/super-admin/tenants/${t.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'فشلت الأرشفة' });
        return;
      }
      setFeedback({ type: 'success', text: `تم أرشفة الشات ${t.name}` });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ في الاتصال بالخادم' });
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/platform/super-admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName,
          email: newEmail || null,
          password: newPassword,
          role: newRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'تعذر إنشاء الحساب' });
        return;
      }
      setShowCreateUser(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewEmail('');
      setNewPassword('');
      setFeedback({ type: 'success', text: 'تم إنشاء الحساب بنجاح' });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ في الشبكة' });
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleToggleUserActive(u: PlatformUserItem) {
    setFeedback(null);
    try {
      const res = await fetch(`/api/platform/super-admin/users/${u.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'تعذر تحديث الحساب' });
        return;
      }
      setFeedback({
        type: 'success',
        text: !u.isActive ? `تم تفعيل حساب ${u.displayName}` : `تم تعطيل حساب ${u.displayName}`,
      });
      await loadAll();
    } catch {
      setFeedback({ type: 'error', text: 'حدث خطأ في الاتصال بالخادم' });
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <PlatformNavbar
        user={activeUser}
        activeSection="super-admin"
        onEditProfile={() => void openProfileModal()}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8 space-y-6">
        {/* Top Banner */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-amber-500/30 bg-gradient-to-l from-amber-500/15 via-slate-900/90 to-slate-900/90 p-6">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-amber-300">
              <Crown className="h-4 w-4" />
              <span>القيادة المركزية — الموزع الرسمي لمنصة السلطان</span>
            </div>
            <h1 className="font-display text-2xl font-extrabold text-white sm:text-3xl">
              لوحة المدير الأعلى العام
            </h1>
            <p className="text-sm text-slate-300">
              إنشاء ومنح الشاتات السحابية، إدارة حسابات الدعم والملاك، والدخول المطلق لأي شات.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void openProfileModal()}
              data-testid="open-super-admin-profile-btn"
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-2.5 text-sm font-bold text-amber-200 transition hover:bg-amber-500/20"
            >
              <UserCog className="h-4 w-4" />
              <span>هويتي وحسابي</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/10"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!newTenantOwnerId && eligibleOwners[0]) {
                  setNewTenantOwnerId(String(eligibleOwners[0].id));
                }
                setShowCreateTenant(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-5 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-300 hover:to-amber-500"
            >
              <Plus className="h-4 w-4" />
              <span>إنشاء ومنح شات جديد</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${
              feedback.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>إجمالي الشاتات</span>
              <MessageSquare className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 font-display text-3xl font-extrabold text-white">
              {kpis?.totalTenants ?? tenants.length}
            </div>
            <div className="mt-1 text-xs text-emerald-300">
              نشط: {kpis?.activeTenants ?? 0} • موقوف: {kpis?.suspendedTenants ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>المتصلون الآن</span>
              <Activity className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 font-display text-3xl font-extrabold text-emerald-300">
              {kpis?.totalOnline ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              إجمالي الأعضاء: {kpis?.totalMembers ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>الملاك والدعم الفني</span>
              <Users className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 font-display text-3xl font-extrabold text-white">
              {kpis?.totalUsers ?? users.length}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              ملاك: {kpis?.ownersCount ?? 0} • دعم: {kpis?.supportCount ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-slate-900/75 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>المساحة والرسائل</span>
              <HardDrive className="h-4 w-4 text-purple-400" />
            </div>
            <div className="mt-2 font-display text-3xl font-extrabold text-white">
              {kpis?.totalStorageMb ?? 0} <span className="text-sm font-normal">MB</span>
            </div>
            <div className="mt-1 text-xs text-slate-400">
              إجمالي الرسائل: {kpis?.totalMessages ?? 0}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
          {[
            { key: 'tenants', label: 'إدارة الشاتات', Icon: MessageSquare },
            { key: 'users', label: 'حسابات الدعم والملاك', Icon: Users },
            { key: 'overview', label: 'نظرة عامة', Icon: ShieldCheck },
            { key: 'audit', label: 'سجل التدقيق', Icon: FileText },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() =>
                setActiveTab(tab.key as 'overview' | 'tenants' | 'users' | 'audit')
              }
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
                activeTab === tab.key
                  ? 'bg-amber-500 text-slate-950 shadow'
                  : 'border border-white/10 bg-slate-900/60 text-slate-300 hover:bg-white/5'
              }`}
            >
              <tab.Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* TAB: TENANTS */}
        {activeTab === 'tenants' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/60 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={tenantSearch}
                    onChange={(e) => {
                      setTenantSearch(e.target.value);
                      setVisibleTenantsCount(30);
                    }}
                    placeholder="ابحث بالاسم أو الرابط أو المالك..."
                    className="w-64 rounded-xl border border-white/10 bg-slate-950/80 py-2 pe-3 ps-9 text-sm text-white placeholder:text-slate-500 focus:border-amber-500/50 focus:outline-none"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setVisibleTenantsCount(30);
                  }}
                  className="rounded-xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-white focus:border-amber-500/50 focus:outline-none"
                >
                  <option value="all">جميع الحالات</option>
                  <option value="active">النشطة فقط</option>
                  <option value="suspended">الموقوفة فقط</option>
                  <option value="archived">المؤرشفة فقط</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="inline-flex items-center rounded-xl border border-white/15 bg-slate-950/80 p-1 text-xs"
                  data-testid="entry-identity-selector"
                >
                  <button
                    type="button"
                    onClick={() => setStealthEntry(false)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold transition ${
                      !stealthEntry
                        ? 'bg-amber-500 text-slate-950 shadow'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Crown className="h-3.5 w-3.5" />
                    <span>
                      {getCountryInfo(profileCountry).emoji}{' '}
                      {profileChatNickname || activeUser.displayName}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStealthEntry(true)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold transition ${
                      stealthEntry
                        ? 'bg-purple-500 text-white shadow'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>وضع مخفي (Stealth)</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="grid gap-4">
              {filteredTenants.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  لا توجد شاتات مطابقة للبحث الحالي.
                </div>
              ) : (
                <>
                  {visibleTenants.map((tenant) => {
                    const badge = STATUS_BADGES[tenant.status] ?? STATUS_BADGES.active;
                    return (
                      <div
                        key={tenant.id}
                        className="rounded-2xl border border-white/10 bg-slate-900/90 p-5 transition hover:border-amber-500/30"
                      >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h2 className="font-display text-xl font-extrabold text-white">
                              {tenant.name}
                            </h2>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                              {PLAN_LABELS[tenant.plan] ?? tenant.plan}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                            <span>
                              المالك:{' '}
                              <strong className="text-slate-200">
                                {tenant.ownerDisplayName || `#${tenant.ownerUserId}`}
                              </strong>{' '}
                              {tenant.ownerUsername ? `(@${tenant.ownerUsername})` : ''}
                            </span>
                            <span>•</span>
                            <span>
                              الغرف: <strong className="text-white">{tenant.roomsCount}</strong> /{' '}
                              {tenant.maxRooms}
                            </span>
                            <span>•</span>
                            <span>
                              الأعضاء:{' '}
                              <strong className="text-white">{tenant.membersCount}</strong>
                            </span>
                            <span>•</span>
                            <span>
                              المتصلون:{' '}
                              <strong className="text-emerald-300">
                                {tenant.onlineCount}
                              </strong>{' '}
                              / {tenant.maxOnline}
                            </span>
                            <span>•</span>
                            <span>
                              التخزين:{' '}
                              <strong className="text-white">{tenant.storageMb}</strong> /{' '}
                              {tenant.maxStorageMb} MB
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <code
                              dir="ltr"
                              className="rounded-lg border border-white/10 bg-slate-950/80 px-2.5 py-1 text-xs text-amber-300"
                            >
                              /c/{tenant.slug}
                            </code>
                            <button
                              type="button"
                              onClick={() => void handleCopyShareUrl(tenant.slug)}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10"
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
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {tenant.status === 'active' && (
                            <button
                              type="button"
                              disabled={enteringTenantId === tenant.id}
                              onClick={() => void handleEnterAsSuperAdmin(tenant)}
                              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-4 py-2.5 text-xs font-extrabold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-300 hover:to-amber-500 disabled:opacity-50"
                            >
                              <Crown className="h-4 w-4" />
                              <span>
                                {enteringTenantId === tenant.id
                                  ? 'جاري الدخول...'
                                  : 'دخول بصفتي المدير الأعلى العام'}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => openEditModal(tenant)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>تعديل</span>
                          </button>

                          {tenant.status !== 'archived' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleToggleTenantStatus(tenant)}
                                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                                  tenant.status === 'active'
                                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                                }`}
                              >
                                {tenant.status === 'active' ? (
                                  <>
                                    <PauseCircle className="h-3.5 w-3.5" />
                                    <span>إيقاف</span>
                                  </>
                                ) : (
                                  <>
                                    <PlayCircle className="h-3.5 w-3.5" />
                                    <span>تفعيل</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleArchiveTenant(tenant)}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
                              >
                                <Archive className="h-3.5 w-3.5" />
                                <span>أرشفة</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            data-testid={`permanent-delete-tenant-${tenant.slug}`}
                            onClick={() => {
                              setDeletingTenant(tenant);
                              setConfirmDeleteSlug('');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-600/20 px-3 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-600/35"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>حذف نهائي</span>
                          </button>
                        </div>
                      </div>
                    </div>
                    );
                  })}
                  {filteredTenants.length > visibleTenants.length && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/70 px-5 py-3 text-xs text-slate-300">
                      <span>
                        عرض {visibleTenants.length} من أصل {filteredTenants.length} شات
                      </span>
                      <button
                        type="button"
                        onClick={() => setVisibleTenantsCount((c) => c + 30)}
                        className="rounded-xl border border-amber-500/35 bg-amber-500/15 px-4 py-2 font-bold text-amber-200 transition hover:bg-amber-500/25"
                      >
                        عرض المزيد (30 شات إضافي)
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        )}

        {/* TAB: USERS */}
        {activeTab === 'users' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/60 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => {
                      setUserSearch(e.target.value);
                      setVisibleUsersCount(50);
                    }}
                    placeholder="بحث في المستخدمين..."
                    className="w-60 rounded-xl border border-white/10 bg-slate-950/80 py-2 pe-3 ps-9 text-sm text-white placeholder:text-slate-500 focus:border-amber-500/50 focus:outline-none"
                  />
                </div>
                <select
                  value={userRoleFilter}
                  onChange={(e) => {
                    setUserRoleFilter(e.target.value);
                    setVisibleUsersCount(50);
                  }}
                  className="rounded-xl border border-white/10 bg-slate-950/80 px-3 py-2 text-sm text-white focus:border-amber-500/50 focus:outline-none"
                >
                  <option value="all">جميع الأدوار</option>
                  <option value="owner">مدراء الشاتات (Owner)</option>
                  <option value="support">الدعم الفني (Support)</option>
                  <option value="super_admin">المدير الأعلى (Super Admin)</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setShowCreateUser(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-4 py-2 text-xs font-extrabold text-slate-950 shadow"
              >
                <Plus className="h-4 w-4" />
                <span>إضافة حساب دعم فني أو مالك</span>
              </button>
            </div>

            <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/75">
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead>
                    <tr className="border-b border-white/10 bg-slate-950/60 text-xs text-slate-400">
                      <th className="px-4 py-3">الاسم الظاهر</th>
                      <th className="px-4 py-3">اسم المستخدم</th>
                      <th className="px-4 py-3">الدور</th>
                      <th className="px-4 py-3">الشاتات</th>
                      <th className="px-4 py-3">الحالة</th>
                      <th className="px-4 py-3">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {visibleUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-semibold text-white">
                          {u.displayName}
                          {u.email && (
                            <div className="text-xs font-normal text-slate-400" dir="ltr">
                              {u.email}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-amber-300" dir="ltr">
                          @{u.username}
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-xs">
                            {u.role === 'super_admin'
                              ? 'مدير أعلى'
                              : u.role === 'support'
                              ? 'دعم فني'
                              : 'مالك شات'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{u.tenantsCount}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              u.isActive
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {u.isActive ? 'نشط' : 'معطل'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {u.id === currentUser.userId ? (
                            <span className="text-xs text-slate-500">حسابك الحالي</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleToggleUserActive(u)}
                              className={`rounded-lg border px-3 py-1 text-xs font-semibold ${
                                u.isActive
                                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                              }`}
                            >
                              {u.isActive ? 'تعطيل' : 'تفعيل'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {filteredUsers.length > visibleUsers.length && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/70 px-5 py-3 text-xs text-slate-300">
                <span>
                  عرض {visibleUsers.length} من أصل {filteredUsers.length} مستخدم
                </span>
                <button
                  type="button"
                  onClick={() => setVisibleUsersCount((c) => c + 50)}
                  className="rounded-xl border border-amber-500/35 bg-amber-500/15 px-4 py-2 font-bold text-amber-200 transition hover:bg-amber-500/25"
                >
                  عرض المزيد (50 مستخدم إضافي)
                </button>
              </div>
            )}
          </section>
        )}

        {/* TAB: OVERVIEW */}
        {activeTab === 'overview' && (
          <section className="rounded-2xl border border-white/10 bg-slate-900/75 p-6 space-y-4">
            <h2 className="font-display text-xl font-bold text-white">
              ملخص صحة المنصة السحابية
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              تعمل جميع الشاتات المستأجرة بعزل تام على قاعدة بيانات TiDB Cloud. يتم تزويد كل شات
              جديد تلقائياً بـ 6 رتب قياسية، و3 غرف دائمة مع 15 مقعد مايك، وفلاتر كلمات عربية،
              وهدايا افتراضية، وإعدادات القوانين وبوابة الإدارة.
            </p>
            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div className="rounded-xl border border-white/10 bg-slate-950/60 p-4">
                <div className="text-xs text-slate-400">الشاتات المؤرشفة</div>
                <div className="mt-1 text-xl font-bold text-slate-200">
                  {kpis?.archivedTenants ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-slate-950/60 p-4">
                <div className="text-xs text-slate-400">إجمالي الرسائل السحابية</div>
                <div className="mt-1 text-xl font-bold text-amber-300">
                  {kpis?.totalMessages ?? 0}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-slate-950/60 p-4">
                <div className="text-xs text-slate-400">حسابات الدعم الفني</div>
                <div className="mt-1 text-xl font-bold text-sky-300">
                  {kpis?.supportCount ?? 0}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* TAB: AUDIT */}
        {activeTab === 'audit' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { k: 'all', label: 'الكل' },
                { k: 'platform', label: 'أحداث المنصة' },
                { k: 'tenants', label: 'أحداث الشاتات' },
              ].map((opt) => (
                <button
                  key={opt.k}
                  type="button"
                  onClick={() =>
                    setAuditScope(opt.k as 'all' | 'platform' | 'tenants')
                  }
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-bold ${
                    auditScope === opt.k
                      ? 'bg-amber-500 text-slate-950'
                      : 'border border-white/10 bg-slate-900/70 text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900/75">
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead>
                    <tr className="border-b border-white/10 bg-slate-950/60 text-slate-400">
                      <th className="px-4 py-3">المنفذ</th>
                      <th className="px-4 py-3">الإجراء</th>
                      <th className="px-4 py-3">الشات</th>
                      <th className="px-4 py-3">الهدف / السبب</th>
                      <th className="px-4 py-3">الوقت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredAudit.map((log) => (
                      <tr key={log.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-semibold text-white">
                          {log.actorLabel}
                        </td>
                        <td className="px-4 py-3 font-mono text-amber-300" dir="ltr">
                          {log.action}
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          {log.tenantSlug ? `/c/${log.tenantSlug}` : 'المنصة الأم'}
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          {log.targetLabel || '—'}{' '}
                          {log.reason ? `(${log.reason})` : ''}
                        </td>
                        <td className="px-4 py-3 text-slate-400" dir="ltr">
                          {new Date(log.createdAt).toLocaleString('ar-SA')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* SUPER ADMIN PROFILE & IDENTITY MODAL */}
      {showProfileModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          data-testid="super-admin-profile-modal"
        >
          <div className="w-full max-w-xl rounded-3xl border border-amber-500/35 bg-slate-900 p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <Crown className="h-5 w-5 text-amber-400" />
                <h2 className="font-display text-lg font-extrabold text-white">
                  تعديل حساب وهوية المدير الأعلى
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loadingProfile ? (
              <div className="py-10 text-center text-sm text-slate-400">
                جاري تحميل بيانات الهوية...
              </div>
            ) : (
              <form onSubmit={handleSaveSuperAdminProfile} className="space-y-4">
                {/* Live Identity Preview */}
                <div className="rounded-2xl border border-amber-500/30 bg-gradient-to-l from-amber-500/10 via-slate-950/90 to-slate-950/90 p-3.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-amber-300/80">
                    <span>معاينة ظهورك داخل كل الشاتات</span>
                    <span>مرتبط بـ {linkedTenantsCount} شات</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-lg border border-amber-400/40">
                        👑
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`truncate text-sm font-extrabold ${
                              profileNickGradient
                                ? getNickGradientClass(profileNickGradient)
                                : ''
                            }`}
                            style={
                              profileNickGradient
                                ? undefined
                                : { color: profileNickColor || '#f59e0b' }
                            }
                          >
                            👑 {profileChatNickname || profileDisplayName}
                          </span>
                          <span className="text-base" title={getCountryInfo(profileCountry).nameAr}>
                            {getCountryInfo(profileCountry).emoji}
                          </span>
                        </div>
                        <div className="truncate text-xs text-slate-400">
                          {profileStatusBio || 'إدارة المنصة'}
                        </div>
                      </div>
                    </div>
                    <span className="rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300">
                      {getCountryInfo(profileCountry).nameAr}
                    </span>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-300">
                      الاسم في لوحة المنصة
                    </label>
                    <input
                      type="text"
                      required
                      value={profileDisplayName}
                      onChange={(e) => setProfileDisplayName(e.target.value)}
                      placeholder="حيدر ادارة المنصة"
                      className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-300">
                      الاسم الظاهر داخل الشاتات
                    </label>
                    <input
                      type="text"
                      required
                      value={profileChatNickname}
                      onChange={(e) => setProfileChatNickname(e.target.value)}
                      placeholder="حيدر ادارة المنصة"
                      className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-300">
                      اسم المستخدم (للدخول)
                    </label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={profileUsername}
                      onChange={(e) => setProfileUsername(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-300">
                      <Globe className="h-3.5 w-3.5 text-amber-400" />
                      <span>الدولة والعلم الرسمي</span>
                    </label>
                    <select
                      value={profileCountry}
                      onChange={(e) => setProfileCountry(e.target.value)}
                      data-testid="super-admin-country-select"
                      className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                    >
                      {ALL_COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.emoji} {c.nameAr} ({c.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-300">
                      لون الاسم الأساسي
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={profileNickColor}
                        onChange={(e) => setProfileNickColor(e.target.value)}
                        className="h-9 w-12 cursor-pointer rounded-lg border border-white/15 bg-slate-950 p-0.5"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={profileNickColor}
                        onChange={(e) => setProfileNickColor(e.target.value)}
                        className="flex-1 rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-300">
                      <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                      <span>تدرّج الاسم المتحرك</span>
                    </label>
                    <select
                      value={profileNickGradient}
                      onChange={(e) => setProfileNickGradient(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                    >
                      <option value="">بدون تدرّج (لون ثابت)</option>
                      {NICK_GRADIENT_PRESETS.map((g) => (
                        <option key={g.key} value={g.key}>
                          {g.emoji} {g.labelAr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    الحالة / الصفة (أسفل الاسم)
                  </label>
                  <input
                    type="text"
                    value={profileStatusBio}
                    onChange={(e) => setProfileStatusBio(e.target.value)}
                    placeholder="إدارة المنصة"
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-300">
                      البريد الإلكتروني (اختياري)
                    </label>
                    <input
                      type="email"
                      dir="ltr"
                      value={profileEmail}
                      onChange={(e) => setProfileEmail(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-300">
                      كلمة مرور جديدة (اتركها فارغة للإبقاء)
                    </label>
                    <input
                      type="password"
                      dir="ltr"
                      minLength={8}
                      value={profileNewPassword}
                      onChange={(e) => setProfileNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-semibold text-emerald-200">
                  <input
                    type="checkbox"
                    checked={profileSyncOnSave}
                    onChange={(e) => setProfileSyncOnSave(e.target.checked)}
                    className="rounded border-white/20"
                  />
                  <span>مزامنة الاسم والعلم واللون تلقائياً على جميع الشاتات الحالية عند الحفظ</span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
                  <button
                    type="button"
                    disabled={syncingIdentity}
                    data-testid="sync-identity-all-tenants-btn"
                    onClick={() => void handleSyncIdentityAllTenants()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3.5 py-2 text-xs font-bold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${syncingIdentity ? 'animate-spin' : ''}`} />
                    <span>
                      {syncingIdentity
                        ? 'جاري التطبيق...'
                        : 'تطبيق هويتي على كل الشاتات الحالية'}
                    </span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowProfileModal(false)}
                      className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-300"
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      disabled={savingProfile}
                      data-testid="save-super-admin-profile-btn"
                      className="rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-5 py-2 text-sm font-extrabold text-slate-950 disabled:opacity-60"
                    >
                      {savingProfile ? 'جاري الحفظ...' : 'حفظ الهوية'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* PERMANENT TENANT DELETE DOUBLE-CONFIRMATION MODAL */}
      {deletingTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          data-testid="permanent-delete-tenant-modal"
        >
          <div className="w-full max-w-md rounded-3xl border border-rose-500/50 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-rose-500/20 pb-3">
              <div className="flex items-center gap-2 text-rose-300">
                <AlertTriangle className="h-5 w-5" />
                <h2 className="font-display text-lg font-extrabold text-white">
                  حذف الشات نهائياً
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDeletingTenant(null);
                  setConfirmDeleteSlug('');
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handlePermanentDeleteTenant} className="space-y-4">
              <div className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-100">
                تحذير خطير: سيتم حذف الشات{' '}
                <strong className="text-white">{deletingTenant.name}</strong>{' '}
                (<code dir="ltr">/c/{deletingTenant.slug}</code>) وجميع غرفه ورسائله وأعضائه
                وملفاته وإعداداته <strong className="text-rose-300">نهائياً بلا إمكانية للاسترجاع</strong>.
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-300">
                  للتأكيد، اكتب معرف الرابط التالي بالضبط:{' '}
                  <code
                    dir="ltr"
                    className="rounded bg-slate-950 px-1.5 py-0.5 text-amber-300 select-all"
                  >
                    {deletingTenant.slug}
                  </code>
                </label>
                <input
                  type="text"
                  dir="ltr"
                  required
                  autoFocus
                  data-testid="confirm-delete-slug-input"
                  value={confirmDeleteSlug}
                  onChange={(e) => setConfirmDeleteSlug(e.target.value)}
                  placeholder={deletingTenant.slug}
                  className="w-full rounded-xl border border-rose-500/40 bg-slate-950 px-3 py-2.5 text-sm font-mono text-white focus:border-rose-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setDeletingTenant(null);
                    setConfirmDeleteSlug('');
                  }}
                  className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  data-testid="confirm-permanent-delete-btn"
                  disabled={
                    deletingTenantBusy ||
                    confirmDeleteSlug.trim().toLowerCase() !==
                      deletingTenant.slug.toLowerCase()
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-5 py-2 text-sm font-extrabold text-white shadow-lg shadow-rose-600/25 transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>{deletingTenantBusy ? 'جاري الحذف...' : 'حذف نهائي بلا رجعة'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE TENANT MODAL */}
      {showCreateTenant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-3xl border border-amber-500/30 bg-slate-900 p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
              <h2 className="font-display text-xl font-extrabold text-white">
                إنشاء ومنح شات جديد
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateTenant(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateTenant} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    اسم الشات
                  </label>
                  <input
                    type="text"
                    required
                    value={newTenantName}
                    onChange={(e) => setNewTenantName(e.target.value)}
                    placeholder="مثال: شات قصر الذهب"
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    معرف الرابط (Slug)
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={newTenantSlug}
                    onChange={(e) => setNewTenantSlug(e.target.value.toLowerCase())}
                    placeholder="gold-palace"
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    صاحب / مدير الشات
                  </label>
                  <select
                    required
                    value={effectiveNewTenantOwnerId}
                    onChange={(e) => setNewTenantOwnerId(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">اختر المالك...</option>
                    {eligibleOwners.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.displayName} (@{o.username})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    الباقة
                  </label>
                  <select
                    value={newTenantPlan}
                    onChange={(e) => setNewTenantPlan(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  >
                    <option value="starter">الباقة الأساسية</option>
                    <option value="royal">الباقة الملكية</option>
                    <option value="sultan">باقة السلطان</option>
                    <option value="enterprise">باقة المؤسسات</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    أقصى عدد غرف
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={newTenantMaxRooms}
                    onChange={(e) => setNewTenantMaxRooms(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    أقصى متصلين
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={newTenantMaxOnline}
                    onChange={(e) => setNewTenantMaxOnline(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    التخزين (MB)
                  </label>
                  <input
                    type="number"
                    min={64}
                    max={10240}
                    value={newTenantMaxStorage}
                    onChange={(e) => setNewTenantMaxStorage(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  الثيم الافتراضي
                </label>
                <select
                  value={newTenantTheme}
                  onChange={(e) => setNewTenantTheme(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                >
                  <option value="royal-dark">السلطاني الذهبي (Obsidian & Gold)</option>
                  <option value="rose-banoota">وردي ليالي (Banoota Rose)</option>
                  <option value="emerald-oasis">الواحة الزمردية (Emerald)</option>
                  <option value="midnight-indigo">ليل ياقوتي (Midnight Indigo)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  رسالة الترحيب (اختياري)
                </label>
                <input
                  type="text"
                  value={newTenantWelcome}
                  onChange={(e) => setNewTenantWelcome(e.target.value)}
                  placeholder="أهلاً وسهلاً بكم في شاتنا الجديد"
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateTenant(false)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={creatingTenant || eligibleOwners.length === 0}
                  className="rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-6 py-2.5 text-sm font-extrabold text-slate-950 disabled:opacity-60"
                >
                  {creatingTenant ? 'جاري التجهيز...' : 'إنشاء ومنح الشات الآن'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT TENANT MODAL */}
      {editingTenant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl border border-white/15 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
              <h2 className="font-display text-lg font-extrabold text-white">
                تعديل الشات: {editingTenant.name}
              </h2>
              <button
                type="button"
                onClick={() => setEditingTenant(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveTenantEdit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  اسم الشات
                </label>
                <input
                  type="text"
                  required
                  value={editTenantName}
                  onChange={(e) => setEditTenantName(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    الحالة
                  </label>
                  <select
                    value={editTenantStatus}
                    onChange={(e) =>
                      setEditTenantStatus(
                        e.target.value as 'active' | 'suspended' | 'archived'
                      )
                    }
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="active">نشط</option>
                    <option value="suspended">موقوف</option>
                    <option value="archived">مؤرشف</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    الباقة
                  </label>
                  <select
                    value={editTenantPlan}
                    onChange={(e) => setEditTenantPlan(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    <option value="starter">الباقة الأساسية</option>
                    <option value="royal">الباقة الملكية</option>
                    <option value="sultan">باقة السلطان</option>
                    <option value="enterprise">باقة المؤسسات</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  نقل الملكية إلى
                </label>
                <select
                  value={editTenantOwnerId}
                  onChange={(e) => setEditTenantOwnerId(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  {eligibleOwners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.displayName} (@{o.username})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    الغرف
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={editTenantMaxRooms}
                    onChange={(e) => setEditTenantMaxRooms(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    المتصلون
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={editTenantMaxOnline}
                    onChange={(e) => setEditTenantMaxOnline(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-300">
                    التخزين (MB)
                  </label>
                  <input
                    type="number"
                    min={64}
                    max={10240}
                    value={editTenantMaxStorage}
                    onChange={(e) => setEditTenantMaxStorage(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTenant(null)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingTenantEdit}
                  className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950"
                >
                  {savingTenantEdit ? 'جاري الحفظ...' : 'حفظ التغييرات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE USER MODAL */}
      {showCreateUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-white/15 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
              <h2 className="font-display text-lg font-extrabold text-white">
                إضافة عضو منصة جديد
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateUser(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  نوع الحساب
                </label>
                <select
                  value={newRole}
                  onChange={(e) =>
                    setNewRole(e.target.value as 'owner' | 'support')
                  }
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-sm text-white"
                >
                  <option value="owner">مدير شات (Owner)</option>
                  <option value="support">دعم فني للمنصة (Support)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  اسم المستخدم
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  الاسم الظاهر
                </label>
                <input
                  type="text"
                  required
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  البريد الإلكتروني (اختياري)
                </label>
                <input
                  type="email"
                  dir="ltr"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-300">
                  كلمة المرور (8 أحرف على الأقل)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  dir="ltr"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateUser(false)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950"
                >
                  {creatingUser ? 'جاري الإنشاء...' : 'إنشاء الحساب'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
