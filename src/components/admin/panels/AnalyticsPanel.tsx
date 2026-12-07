'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  DoorOpen,
  HardDrive,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
} from 'lucide-react';
import { adminFetch, formatBytesAr, formatDateAr } from '../api-client';
import type { AdminAnalyticsSummary } from '../types';

export function AnalyticsPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [data, setData] = useState<AdminAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchSummary = useCallback(async () => {
    const res = await adminFetch<{ analytics: AdminAnalyticsSummary }>(
      `/api/t/${slug}/admin/analytics`
    );
    return res.analytics;
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const analytics = await fetchSummary();
      setData(analytics);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل التحليلات', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchSummary, onNotify]);

  useEffect(() => {
    let active = true;
    fetchSummary()
      .then((analytics) => {
        if (active) setData(analytics);
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل التحليلات', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSummary, onNotify]);

  if (loading && !data) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-slate-400">
        جاري تحميل المؤشرات اللحظية من قاعدة البيانات...
      </div>
    );
  }

  if (!data) return null;

  const storagePercent =
    data.maxStorageBytes > 0
      ? Math.min(100, Math.round((data.storageUsedBytes / data.maxStorageBytes) * 100))
      : 0;

  const kpis = [
    {
      label: 'المتصلون الآن',
      value: data.onlineMembers,
      sub: `منهم ${data.stealthOnlineCount} بالوضع المخفي • الحد ${data.quotas.maxOnline}`,
      icon: Activity,
      accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
    },
    {
      label: 'إجمالي الأعضاء',
      value: data.totalMembers,
      sub: `${data.registeredCount} مسجل • ${data.guestCount} زائر`,
      icon: Users,
      accent: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
    },
    {
      label: 'الرسائل اليوم',
      value: data.messagesToday,
      sub: `الإجمالي الكلي: ${data.messagesTotal.toLocaleString('en-US')}`,
      icon: MessageSquare,
      accent: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
    },
    {
      label: 'الغرف النشطة',
      value: data.totalRooms,
      sub: `${data.permanentRooms} دائمة • ${data.tempRooms} مؤقتة • الحد ${data.quotas.maxRooms}`,
      icon: DoorOpen,
      accent: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/30',
    },
    {
      label: 'حالات الحظر النشطة',
      value: data.activeBans,
      sub: `فلاتر الكلمات المفعّلة: ${data.activeFilters}`,
      icon: Ban,
      accent: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
    },
    {
      label: 'البنرات الفعّالة',
      value: data.activeBanners,
      sub: 'إعلانات الواجهة والشات',
      icon: Sparkles,
      accent: 'text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/30',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">التحليلات اللحظية للشات</h2>
          <p className="text-sm text-slate-400">
            إحصاءات حية ومعزولة بالكامل لبيانات هذا الشات في TiDB Cloud
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          تحديث فوري
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-slate-400">{kpi.label}</span>
                <span className={`rounded-xl border p-2 ${kpi.accent}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-3 text-3xl font-extrabold text-white">
                {kpi.value.toLocaleString('en-US')}
              </div>
              <p className="mt-1.5 text-xs text-slate-400">{kpi.sub}</p>
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-5 w-5 text-amber-400" />
            <h3 className="font-bold text-white">مساحة تخزين الوسائط المعزولة</h3>
          </div>
          <span className="text-sm font-medium text-slate-300">
            {formatBytesAr(data.storageUsedBytes)} / {data.quotas.maxStorageMb} م.ب ({storagePercent}%)
          </span>
        </div>
        <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${
              storagePercent > 85
                ? 'bg-rose-500'
                : storagePercent > 60
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
            }`}
            style={{ width: `${storagePercent}%` }}
          />
        </div>
        {data.storageByKind.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {data.storageByKind.map((item) => {
              const kindLabelsAr: Record<string, string> = {
                avatar: 'صور شخصية',
                cover: 'أغلفة',
                banner: 'بنرات',
                chat: 'صور الدردشة',
                wall: 'صور الحائط',
                room: 'أيقونات الغرف',
                logo: 'شعار الشات',
                gift: 'الهدايا',
                smiley: 'السمايلات',
                announcement: 'الإعلانات',
                moment: 'اللحظات والمعرض',
              };
              return (
                <span
                  key={item.kind}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1 text-xs text-slate-300"
                >
                  {kindLabelsAr[item.kind] ?? item.kind}: {item.count} ملف ({formatBytesAr(item.bytes)})
                </span>
              );
            })}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="mb-4 font-bold text-white">أكثر الغرف تفاعلاً</h3>
          {data.topRooms.length === 0 ? (
            <p className="text-sm text-slate-400">لا توجد غرف مسجلة بعد.</p>
          ) : (
            <div className="space-y-3">
              {data.topRooms.map((room) => (
                <div
                  key={room.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/60 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: room.color }}
                    />
                    <span className="font-medium text-slate-100">{room.name}</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-400">
                    <span>{room.onlineCount} متصل</span>
                    <span className="rounded-md bg-slate-800 px-2 py-0.5 text-slate-200">
                      {room.messageCount} رسالة
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="mb-4 font-bold text-white">الأعضاء الأكثر تفاعلاً</h3>
          {data.topMembers.length === 0 ? (
            <p className="text-sm text-slate-400">لا يوجد أعضاء بعد.</p>
          ) : (
            <div className="space-y-3">
              {data.topMembers.map((m, idx) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/60 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500/20 text-xs font-bold text-amber-400">
                      {idx + 1}
                    </span>
                    <span className="font-medium text-slate-100">
                      {m.decoratedNick || m.nickname}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-300">
                    <span>❤️ {m.likesCount}</span>
                    <span>⭐ {m.points}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-3 flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-indigo-400" />
          <h3 className="font-bold text-white">أحدث عمليات التدقيق الإداري</h3>
        </div>
        {data.recentAuditLogs.length === 0 ? (
          <p className="text-sm text-slate-400">لا توجد عمليات مسجلة حتى الآن.</p>
        ) : (
          <div className="space-y-2">
            {data.recentAuditLogs.map((log) => {
              const actionLabelsAr: Record<string, string> = {
                'admin.member.update': 'تحديث بيانات عضو',
                'admin.member.delete': 'حذف عضو',
                'admin.rank.create': 'إنشاء رتبة',
                'admin.rank.update': 'تعديل رتبة',
                'admin.room.create': 'إنشاء غرفة',
                'admin.room.update': 'تعديل غرفة',
                'admin.theme.update': 'تحديث المظهر والهوية',
                create_name_gift: 'إضافة هدية اسم',
                delete_name_gift: 'حذف هدية اسم',
                award_name_gift: 'منح هدية اسم',
                freeze_room: 'تجميد/فك تجميد غرفة',
                clear_room_messages: 'مسح رسائل غرفة',
                chat_update_room: 'تعديل إعدادات غرفة',
                chat_delete_room: 'حذف غرفة',
                bulk_mute: 'كتم جماعي',
                bulk_unmute: 'فك كتم جماعي',
                bulk_ban: 'حظر جماعي',
                bulk_kick_guests: 'طرد الزوار',
                bulk_grant_points: 'منح نقاط جماعي',
                bulk_assign_rank: 'تعيين رتبة جماعي',
              };
              return (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/70 bg-slate-950/50 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-amber-300">{log.actorLabel}</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-bold text-slate-200">
                    {actionLabelsAr[log.action] ?? log.action}
                  </span>
                  {log.targetLabel && (
                    <span className="text-slate-300">← {log.targetLabel}</span>
                  )}
                </div>
                <span className="text-slate-500">{formatDateAr(log.createdAt)}</span>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
