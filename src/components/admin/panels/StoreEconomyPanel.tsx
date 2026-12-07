'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Coins,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { PointsEconomyConfig, StoreEffectType } from '@/lib/points-economy';
import { DEFAULT_POINTS_ECONOMY } from '@/lib/points-economy';
import { adminFetch } from '../api-client';

interface AdminStoreItem {
  id: number;
  keyName: string;
  nameAr: string;
  descriptionAr: string;
  iconEmoji: string;
  effectType: StoreEffectType;
  effectValue: string;
  pricePoints: number;
  durationHours: number;
  isActive: boolean;
  sortOrder: number;
}

const EFFECT_TYPE_OPTIONS: Array<{
  value: StoreEffectType;
  labelAr: string;
  defaultVal: string;
  valHint: string;
}> = [
  {
    value: 'frame',
    labelAr: 'إطار وهالة للصورة والرسائل',
    defaultVal: 'gold',
    valHint: 'gold / neon / rose',
  },
  {
    value: 'nick_glow',
    labelAr: 'توهج وزخرفة الاسم',
    defaultVal: '#f59e0b',
    valHint: 'لون التوهج مثل #f59e0b أو #ec4899',
  },
  {
    value: 'animated_gradient',
    labelAr: 'اسم متدرّج متحرك فاخر (Animated Gradient)',
    defaultVal: 'gold_royal',
    valHint: 'gold_royal / violet_aurora / emerald_sky / ruby_fire / ocean_pearl / sunset_crown',
  },
  {
    value: 'royal_entrance',
    labelAr: 'تصريح الدخول الملكي للغرف',
    defaultVal: 'royal',
    valHint: 'royal',
  },
  {
    value: 'royal_entrance_sound',
    labelAr: 'دخول ملكي فاخر بإطار وصوت 🎺',
    defaultVal: 'royal_chime',
    valHint: 'royal_chime',
  },
  {
    value: 'permission_pass',
    labelAr: 'تذكرة فتح صلاحية (مايك / لحظات / خاص / VIP شامل) 🎟️',
    defaultVal: 'mic',
    valHint: 'mic / moments / sendPm / wallPost / voiceCall / videoCall / all_vip (يمكن فصل عدة مفاتيح بفاصلة)',
  },
  {
    value: 'char_boost',
    labelAr: 'باقة زيادة حد الحروف (+N حرف إضافي) ✍️',
    defaultVal: '150',
    valHint: 'عدد الحروف الإضافية مثل 150 أو 250',
  },
  {
    value: 'vip_badge',
    labelAr: 'شارة تميّز VIP خاصة',
    defaultVal: 'نجم التميز',
    valHint: 'نص الشارة الظاهر للعضو',
  },
  {
    value: 'room_applause',
    labelAr: 'موجة تصفيق واحتفال للغرفة (فوري)',
    defaultVal: 'applause',
    valHint: 'applause',
  },
  {
    value: 'room_ambiance',
    labelAr: 'مؤثر أجواء للغرفة (فوري)',
    defaultVal: 'roses',
    valHint: 'roses / snow / stars / party / night',
  },
];

export function StoreEconomyPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [subTab, setSubTab] = useState<'economy' | 'store'>('economy');
  const [loading, setLoading] = useState(true);
  const [savingEconomy, setSavingEconomy] = useState(false);
  const [busy, setBusy] = useState(false);

  const [economy, setEconomy] = useState<PointsEconomyConfig>(DEFAULT_POINTS_ECONOMY);
  const [items, setItems] = useState<AdminStoreItem[]>([]);

  // New item form
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newIcon, setNewIcon] = useState('✨');
  const [newEffectType, setNewEffectType] = useState<StoreEffectType>('frame');
  const [newEffectValue, setNewEffectValue] = useState('gold');
  const [newPrice, setNewPrice] = useState(60);
  const [newDuration, setNewDuration] = useState(24);

  // Inline editing
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState(50);
  const [editDuration, setEditDuration] = useState(24);

  const fetchAll = useCallback(async () => {
    return adminFetch<{
      pointsEconomy: PointsEconomyConfig;
      items: AdminStoreItem[];
    }>(`/api/t/${slug}/admin/store`);
  }, [slug]);

  const reload = useCallback(async () => {
    try {
      const data = await fetchAll();
      setEconomy(data.pointsEconomy);
      setItems(data.items);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'تعذر تحميل إعدادات المتجر والنقاط',
        'error'
      );
    }
  }, [fetchAll, onNotify]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then((data) => {
        if (!active) return;
        setEconomy(data.pointsEconomy);
        setItems(data.items);
      })
      .catch((err) => {
        if (active) {
          onNotify(
            err instanceof Error ? err.message : 'تعذر تحميل إعدادات المتجر والنقاط',
            'error'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAll, onNotify]);

  async function handleSaveEconomy(e: React.FormEvent) {
    e.preventDefault();
    setSavingEconomy(true);
    try {
      const res = await adminFetch<{ ok: boolean; pointsEconomy: PointsEconomyConfig }>(
        `/api/t/${slug}/admin/store`,
        {
          method: 'PATCH',
          body: JSON.stringify(economy),
        }
      );
      setEconomy(res.pointsEconomy);
      onNotify('تم حفظ قواعد اقتصاد النقاط بنجاح ✅', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ القواعد', 'error');
    } finally {
      setSavingEconomy(false);
    }
  }

  async function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) {
      onNotify('يرجى إدخال اسم المنتج', 'error');
      return;
    }
    setBusy(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/store`, {
        method: 'POST',
        body: JSON.stringify({
          nameAr: newName.trim(),
          descriptionAr: newDesc.trim(),
          iconEmoji: newIcon.trim() || '✨',
          effectType: newEffectType,
          effectValue: newEffectValue.trim() || 'gold',
          pricePoints: newPrice,
          durationHours:
            newEffectType === 'room_applause' || newEffectType === 'room_ambiance'
              ? 0
              : newDuration,
        }),
      });
      setNewName('');
      setNewDesc('');
      onNotify('تمت إضافة المنتج إلى المتجر بنجاح ✅', 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إضافة المنتج', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(item: AdminStoreItem) {
    setBusy(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/store/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !item.isActive }),
      });
      onNotify(item.isActive ? 'تم إخفاء المنتج من المتجر' : 'تم تفعيل المنتج في المتجر', 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث حالة المنتج', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(itemId: number) {
    setBusy(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/store/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          nameAr: editName.trim(),
          pricePoints: editPrice,
          durationHours: editDuration,
        }),
      });
      setEditingId(null);
      onNotify('تم تحديث بيانات المنتج ✅', 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث المنتج', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteItem(item: AdminStoreItem) {
    if (!window.confirm(`هل تريد حذف "${item.nameAr}" من المتجر نهائياً؟`)) return;
    setBusy(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/store/${item.id}`, {
        method: 'DELETE',
      });
      onNotify('تم حذف المنتج من المتجر', 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف المنتج', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreDefaults() {
    setBusy(true);
    try {
      const res = await adminFetch<{ ok: boolean; restored: number }>(
        `/api/t/${slug}/admin/store`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'restore_defaults' }),
        }
      );
      onNotify(
        res.restored > 0
          ? `تمت استعادة ${res.restored} منتجات افتراضية بنجاح ✅`
          : 'جميع المنتجات الافتراضية موجودة بالفعل',
        'success'
      );
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر استعادة المنتجات', 'error');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-8 text-center text-sm text-slate-400">
        جاري تحميل محرك النقاط والمتجر...
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="admin-store-economy-panel">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/80 p-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-white">
            <ShoppingBag className="h-5 w-5 text-amber-400" />
            <span>المتجر واقتصاد النقاط والحضور اليومي</span>
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            تحكم بقواعد كسب النقاط (الحضور اليومي، المهام، ولايكات الجدار والأعضاء) وأدِر منتجات وأسعار متجر المكافآت.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('economy')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === 'economy'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Coins className="h-3.5 w-3.5" />
            <span>قواعد كسب النقاط</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('store')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              subTab === 'store'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>منتجات المتجر ({items.length})</span>
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Points Economy Rules */}
      {subTab === 'economy' && (
        <form
          onSubmit={handleSaveEconomy}
          className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/75 p-5"
        >
          {/* Master Toggles */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-amber-400/25 bg-slate-950/70 px-4 py-3">
              <div>
                <div className="text-sm font-extrabold text-amber-300">
                  تفعيل سلسلة الحضور اليومي والمهام
                </div>
                <div className="text-[11px] text-slate-400">
                  يتيح للزوار والأعضاء تسجيل الحضور اليومي وإنجاز المهام لربح النقاط
                </div>
              </div>
              <input
                type="checkbox"
                checked={economy.streakEnabled}
                onChange={(e) =>
                  setEconomy((p) => ({ ...p, streakEnabled: e.target.checked }))
                }
                className="h-5 w-5 accent-amber-500"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-indigo-400/25 bg-slate-950/70 px-4 py-3">
              <div>
                <div className="text-sm font-extrabold text-indigo-300">
                  تفعيل متجر المكافآت بالنقاط
                </div>
                <div className="text-[11px] text-slate-400">
                  يسمح للأعضاء باستبدال نقاطهم بإطارات وهالات ودخول ملكي ومؤثرات
                </div>
              </div>
              <input
                type="checkbox"
                checked={economy.storeEnabled}
                onChange={(e) =>
                  setEconomy((p) => ({ ...p, storeEnabled: e.target.checked }))
                }
                className="h-5 w-5 accent-amber-500"
              />
            </label>
          </div>

          {/* Wall Likes & Member Likes -> Points (Explicit User Request!) */}
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4 space-y-3">
            <h3 className="text-xs font-extrabold text-emerald-300">
              ⭐ تحويل الإعجابات (اللايكات) إلى نقاط تلقائياً
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-slate-950/80 p-3.5 space-y-2.5">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">
                    منح نقاط لصاحب المنشور عند كل لايك على الحائط
                  </span>
                  <input
                    type="checkbox"
                    checked={economy.wallLikePointsEnabled}
                    onChange={(e) =>
                      setEconomy((p) => ({
                        ...p,
                        wallLikePointsEnabled: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">عدد النقاط لكل لايك حائط:</span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    disabled={!economy.wallLikePointsEnabled}
                    value={economy.pointsPerWallLike}
                    onChange={(e) =>
                      setEconomy((p) => ({
                        ...p,
                        pointsPerWallLike: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-24 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white outline-none focus:border-emerald-400 disabled:opacity-40"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-slate-950/80 p-3.5 space-y-2.5">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">
                    منح نقاط للعضو عند استلام لايك شخصي
                  </span>
                  <input
                    type="checkbox"
                    checked={economy.memberLikePointsEnabled}
                    onChange={(e) =>
                      setEconomy((p) => ({
                        ...p,
                        memberLikePointsEnabled: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">عدد النقاط لكل لايك عضو:</span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    disabled={!economy.memberLikePointsEnabled}
                    value={economy.pointsPerMemberLike}
                    onChange={(e) =>
                      setEconomy((p) => ({
                        ...p,
                        pointsPerMemberLike: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-24 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white outline-none focus:border-emerald-400 disabled:opacity-40"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Unified Smart Economy: Points -> Likes Exchange (Anti-Inflation) + Reactions + Star of the Day */}
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold text-amber-300">
                🔄 مكتب تحويل النقاط إلى لايكات (الربط الذكي بين النقاط واللايكات والصلاحيات)
              </h3>
              <label className="inline-flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="economy-points-to-like-toggle"
                  checked={economy.pointsToLikeEnabled}
                  onChange={(e) =>
                    setEconomy((p) => ({ ...p, pointsToLikeEnabled: e.target.checked }))
                  }
                  className="alsultan-checkbox"
                />
                <span>تفعيل شراء اللايكات بالنقاط</span>
              </label>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block rounded-xl border border-white/10 bg-slate-950/75 p-3">
                <span className="text-[11px] font-bold text-slate-300">
                  سعر اللايك الواحد (بالنقاط)
                </span>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  data-testid="economy-points-per-like-input"
                  value={economy.pointsPerPurchasedLike}
                  onChange={(e) =>
                    setEconomy((p) => ({
                      ...p,
                      pointsPerPurchasedLike: Math.max(1, Number(e.target.value) || 10),
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-amber-300"
                />
                <span className="mt-1 block text-[10px] text-slate-400">
                  مثال: 10 نقاط = 1 لايك
                </span>
              </label>

              <label className="block rounded-xl border border-white/10 bg-slate-950/75 p-3">
                <span className="text-[11px] font-bold text-slate-300">
                  الحد اليومي لشراء اللايكات (0 = مفتوح)
                </span>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={economy.maxPurchasedLikesPerDay}
                  onChange={(e) =>
                    setEconomy((p) => ({
                      ...p,
                      maxPurchasedLikesPerDay: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-amber-300"
                />
                <span className="mt-1 block text-[10px] text-slate-400">
                  حماية ضد التضخم (اللايك المشترى لا يعيد توليد نقاط)
                </span>
              </label>

              <div className="rounded-xl border border-white/10 bg-slate-950/75 p-3 space-y-2">
                <label className="flex items-center justify-between text-[11px] font-bold text-slate-300 cursor-pointer">
                  <span>نقاط التفاعل بالرياكشنات 🔥</span>
                  <input
                    type="checkbox"
                    checked={economy.reactionPointsEnabled}
                    onChange={(e) =>
                      setEconomy((p) => ({ ...p, reactionPointsEnabled: e.target.checked }))
                    }
                    className="alsultan-checkbox"
                  />
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  disabled={!economy.reactionPointsEnabled}
                  value={economy.pointsPerReaction}
                  onChange={(e) =>
                    setEconomy((p) => ({
                      ...p,
                      pointsPerReaction: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-emerald-300 disabled:opacity-40"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
              <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-2.5">
                <span className="text-[11px] font-bold text-amber-300">🥇 جائزة نجم اليوم #1</span>
                <input
                  type="number"
                  min={0}
                  value={economy.honorTop1Points}
                  onChange={(e) =>
                    setEconomy((p) => ({ ...p, honorTop1Points: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="mt-1 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1 text-xs font-bold text-white"
                />
              </label>
              <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-2.5">
                <span className="text-[11px] font-bold text-slate-300">🥈 جائزة نجم اليوم #2</span>
                <input
                  type="number"
                  min={0}
                  value={economy.honorTop2Points}
                  onChange={(e) =>
                    setEconomy((p) => ({ ...p, honorTop2Points: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="mt-1 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1 text-xs font-bold text-white"
                />
              </label>
              <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-2.5">
                <span className="text-[11px] font-bold text-orange-300">🥉 جائزة نجم اليوم #3</span>
                <input
                  type="number"
                  min={0}
                  value={economy.honorTop3Points}
                  onChange={(e) =>
                    setEconomy((p) => ({ ...p, honorTop3Points: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="mt-1 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1 text-xs font-bold text-white"
                />
              </label>
            </div>
          </div>

          {/* Numeric Rewards Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3">
              <span className="text-[11px] font-bold text-slate-300">نقاط الحضور اليومي</span>
              <input
                type="number"
                min={0}
                max={5000}
                value={economy.dailyCheckinPoints}
                onChange={(e) =>
                  setEconomy((p) => ({
                    ...p,
                    dailyCheckinPoints: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-amber-300 outline-none focus:border-amber-400"
              />
            </label>

            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3">
              <span className="text-[11px] font-bold text-slate-300">بونص 7 أيام متتالية</span>
              <input
                type="number"
                min={0}
                max={20000}
                value={economy.streak7BonusPoints}
                onChange={(e) =>
                  setEconomy((p) => ({
                    ...p,
                    streak7BonusPoints: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-amber-300 outline-none focus:border-amber-400"
              />
            </label>

            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3">
              <span className="text-[11px] font-bold text-slate-300">مكافأة كل مهمة يومية</span>
              <input
                type="number"
                min={0}
                max={5000}
                value={economy.dailyMissionPoints}
                onChange={(e) =>
                  setEconomy((p) => ({
                    ...p,
                    dailyMissionPoints: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-amber-300 outline-none focus:border-amber-400"
              />
            </label>

            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3">
              <span className="text-[11px] font-bold text-slate-300">نقاط نشر منشور حائط</span>
              <input
                type="number"
                min={0}
                max={1000}
                value={economy.wallPostPoints}
                onChange={(e) =>
                  setEconomy((p) => ({
                    ...p,
                    wallPostPoints: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-amber-300 outline-none focus:border-amber-400"
              />
            </label>

            <label className="block rounded-xl border border-white/10 bg-slate-950/60 p-3">
              <span className="text-[11px] font-bold text-slate-300">نقاط الفوز بالمسابقة</span>
              <input
                type="number"
                min={0}
                max={20000}
                value={economy.quizWinPoints}
                onChange={(e) =>
                  setEconomy((p) => ({
                    ...p,
                    quizWinPoints: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-sm font-bold text-amber-300 outline-none focus:border-amber-400"
              />
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingEconomy}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              <span>{savingEconomy ? 'جاري الحفظ...' : 'حفظ قواعد النقاط'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Sub-tab 2: Store Catalog Management */}
      {subTab === 'store' && (
        <div className="space-y-4">
          {/* Add New Store Item Form */}
          <form
            onSubmit={handleCreateItem}
            className="rounded-2xl border border-white/10 bg-slate-900/75 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">إضافة منتج جديد للمتجر</h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRestoreDefaults()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>استعادة المنتجات الافتراضية</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="اسم المنتج (مثال: هالة ماسية)"
                className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
              />
              <input
                type="text"
                value={newIcon}
                onChange={(e) => setNewIcon(e.target.value)}
                placeholder="إيموجي الأيقونة (👑)"
                className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
              />
              <select
                value={newEffectType}
                onChange={(e) => {
                  const val = e.target.value as StoreEffectType;
                  setNewEffectType(val);
                  const meta = EFFECT_TYPE_OPTIONS.find((o) => o.value === val);
                  if (meta) setNewEffectValue(meta.defaultVal);
                }}
                className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
              >
                {EFFECT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.labelAr}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newEffectValue}
                onChange={(e) => setNewEffectValue(e.target.value)}
                placeholder={
                  EFFECT_TYPE_OPTIONS.find((o) => o.value === newEffectType)?.valHint ||
                  'قيمة التأثير'
                }
                className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <input
                type="text"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="وصف مختصر يظهر للعضو..."
                className="sm:col-span-2 rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
              />
              <input
                type="number"
                min={0}
                max={1000000}
                value={newPrice}
                onChange={(e) => setNewPrice(Math.max(0, Number(e.target.value) || 0))}
                placeholder="السعر بالنقاط"
                className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs font-bold text-amber-300 outline-none focus:border-amber-400"
              />
              <input
                type="number"
                min={0}
                max={8760}
                value={newDuration}
                onChange={(e) => setNewDuration(Math.max(0, Number(e.target.value) || 0))}
                placeholder="المدة بالساعات (0 = فوري)"
                className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                <span>إضافة للمتجر</span>
              </button>
            </div>
          </form>

          {/* Existing Items List */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {items.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-4 transition ${
                    item.isActive
                      ? 'border-white/10 bg-slate-900/75'
                      : 'border-white/5 bg-slate-950/60 opacity-65'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-xl">
                        {item.iconEmoji}
                      </span>
                      <div className="min-w-0">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full rounded-lg border border-amber-400/50 bg-slate-950 px-2 py-1 text-xs font-bold text-white"
                          />
                        ) : (
                          <h4 className="text-sm font-extrabold text-white truncate">
                            {item.nameAr}
                          </h4>
                        )}
                        <p className="mt-0.5 text-[11px] text-slate-400 line-clamp-2">
                          {item.descriptionAr || item.effectType}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveEdit(item.id)}
                            className="rounded-lg bg-emerald-500 p-1.5 text-slate-950 hover:bg-emerald-400"
                            title="حفظ"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg bg-slate-700 p-1.5 text-white hover:bg-slate-600"
                            title="إلغاء"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(item.id);
                              setEditName(item.nameAr);
                              setEditPrice(item.pricePoints);
                              setEditDuration(item.durationHours);
                            }}
                            className="rounded-lg bg-white/10 p-1.5 text-slate-200 hover:bg-white/20"
                            title="تعديل السعر والمدة"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteItem(item)}
                            className="rounded-lg bg-rose-500/15 p-1.5 text-rose-300 hover:bg-rose-500/25"
                            title="حذف"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-xs">
                    {isEditing ? (
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 text-[11px] text-slate-300">
                          <span>السعر:</span>
                          <input
                            type="number"
                            min={0}
                            value={editPrice}
                            onChange={(e) => setEditPrice(Math.max(0, Number(e.target.value) || 0))}
                            className="w-20 rounded-md border border-white/15 bg-slate-950 px-2 py-1 text-xs font-bold text-amber-300"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-[11px] text-slate-300">
                          <span>ساعات:</span>
                          <input
                            type="number"
                            min={0}
                            value={editDuration}
                            onChange={(e) =>
                              setEditDuration(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-16 rounded-md border border-white/15 bg-slate-950 px-2 py-1 text-xs text-white"
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-amber-500/20 px-2 py-0.5 font-extrabold text-amber-300">
                          ⭐ {item.pricePoints} نقطة
                        </span>
                        <span className="rounded-lg bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">
                          {item.durationHours > 0 ? `المدة: ${item.durationHours} ساعة` : 'تأثير فوري'}
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleActive(item)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                        item.isActive
                          ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                      }`}
                    >
                      {item.isActive ? 'مفعّل في المتجر' : 'مخفي'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
