'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Crown, Search, Sparkles } from 'lucide-react';
import { adminFetch } from '../api-client';
import type { AdminMemberItem, VipStyleConfig } from '../types';

const VIP_FRAMES: Array<{ key: NonNullable<VipStyleConfig['frameStyle']>; label: string }> = [
  { key: 'royal', label: 'إطار ملكي ذهبي' },
  { key: 'gold', label: 'بريق ذهبي ناعم' },
  { key: 'neon', label: 'توهج نيون متألق' },
  { key: 'rose', label: 'وردي رومانسي' },
  { key: 'none', label: 'بدون إطار' },
];

export function VipNamesPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [members, setMembers] = useState<AdminMemberItem[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AdminMemberItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [decoratedNick, setDecoratedNick] = useState('');
  const [isFeaturedVip, setIsFeaturedVip] = useState(true);
  const [nickColor, setNickColor] = useState('#f59e0b');
  const [gradientFrom, setGradientFrom] = useState('#f59e0b');
  const [gradientTo, setGradientTo] = useState('#ec4899');
  const [glowColor, setGlowColor] = useState('#f59e0b');
  const [glowIntensity, setGlowIntensity] = useState(10);
  const [vipBadgeText, setVipBadgeText] = useState('VIP ملكي');
  const [vipBadgeIcon, setVipBadgeIcon] = useState('👑');
  const [frameStyle, setFrameStyle] = useState<NonNullable<VipStyleConfig['frameStyle']>>('royal');
  const [decorationPrefix, setDecorationPrefix] = useState('꧁ ');
  const [decorationSuffix, setDecorationSuffix] = useState(' ꧂');

  const selectMember = useCallback((m: AdminMemberItem) => {
    setSelected(m);
    setDecoratedNick(m.decoratedNick || m.nickname);
    setIsFeaturedVip(m.isFeaturedVip);
    setNickColor(m.nickColor || '#f59e0b');
    const style = m.vipStyleJson ?? {};
    setGradientFrom(style.gradientFrom || '#f59e0b');
    setGradientTo(style.gradientTo || '#ec4899');
    setGlowColor(style.glowColor || '#f59e0b');
    setGlowIntensity(typeof style.glowIntensity === 'number' ? style.glowIntensity : 10);
    setVipBadgeText(style.vipBadgeText || 'VIP');
    setVipBadgeIcon(style.vipBadgeIcon || '👑');
    setFrameStyle(style.frameStyle || 'royal');
    setDecorationPrefix(style.decorationPrefix || '');
    setDecorationSuffix(style.decorationSuffix || '');
  }, []);

  const fetchVipMembers = useCallback(async () => {
    const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    const res = await adminFetch<{ members: AdminMemberItem[] }>(
      `/api/t/${slug}/admin/vip-names${qs}`
    );
    return res.members;
  }, [slug, search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchVipMembers();
      setMembers(list);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'تعذر تحميل قائمة الأسماء المميزة',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [fetchVipMembers, onNotify]);

  const didInitRef = useRef(false);

  useEffect(() => {
    let active = true;
    fetchVipMembers()
      .then((list) => {
        if (!active) return;
        setMembers(list);
        if (!didInitRef.current && list.length > 0) {
          didInitRef.current = true;
          const firstVip = list.find((m) => m.isFeaturedVip) ?? list[0];
          selectMember(firstVip);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(
            err instanceof Error ? err.message : 'تعذر تحميل قائمة الأسماء المميزة',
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
  }, [fetchVipMembers, selectMember, onNotify]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      const res = await adminFetch<{ member: AdminMemberItem }>(
        `/api/t/${slug}/admin/vip-names/${selected.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            decoratedNick,
            isFeaturedVip,
            nickColor,
            vipStyleJson: {
              gradientFrom,
              gradientTo,
              glowColor,
              glowIntensity,
              vipBadgeText,
              vipBadgeIcon,
              frameStyle,
              pinToTop: isFeaturedVip,
              decorationPrefix,
              decorationSuffix,
            },
          }),
        }
      );
      onNotify(`تم حفظ تمييز "${selected.nickname}" بنجاح`, 'success');
      if (res.member) setSelected(res.member);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ التنسيق', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white">استوديو الأسماء المميزة VIP</h2>
        <p className="text-sm text-slate-400">
          تثبيت الأسماء المميزة في أعلى قائمة المتصلين مع زخارف، تدرجات لونية، وتوهج مباشر
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن عضو لتمييز اسمه..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 ps-10 pe-3 text-sm text-white"
            />
          </div>
          <div className="max-h-[480px] space-y-2 overflow-y-auto pe-1">
            {loading ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center text-sm text-slate-400">
                جاري التحميل...
              </div>
            ) : (
              members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => selectMember(m)}
                  className={`flex w-full items-center justify-between rounded-2xl border p-3.5 text-start transition ${
                    selected?.id === m.id
                      ? 'border-amber-500 bg-slate-900'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-1.5 font-bold text-white">
                      {m.isFeaturedVip && <Crown className="h-4 w-4 text-amber-400" />}
                      <span>{m.decoratedNick || m.nickname}</span>
                    </div>
                    <div className="text-xs text-slate-400">@{m.username}</div>
                  </div>
                  {m.isFeaturedVip && (
                    <span className="rounded-lg bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                      مثبّت VIP
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>

        <form
          onSubmit={handleSave}
          className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7"
        >
          {!selected ? (
            <p className="text-sm text-slate-400">اختر عضواً من القائمة لتصميم اسمه المميز.</p>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-700 bg-slate-950 p-5 text-center">
                <div className="mb-2 text-xs text-slate-400">معاينة حية في قائمة المتصلين</div>
                <div
                  className="inline-flex items-center gap-2 rounded-2xl border px-5 py-2.5 text-lg font-extrabold"
                  style={{
                    borderColor: frameStyle === 'none' ? 'transparent' : glowColor,
                    boxShadow:
                      glowIntensity > 0
                        ? `0 0 ${glowIntensity}px ${glowColor}66`
                        : undefined,
                    background:
                      frameStyle === 'royal'
                        ? 'linear-gradient(135deg, rgba(245,158,11,0.18), rgba(15,23,42,0.9))'
                        : undefined,
                  }}
                >
                  <span>{vipBadgeIcon}</span>
                  <span
                    style={{
                      backgroundImage: `linear-gradient(90deg, ${gradientFrom}, ${gradientTo})`,
                      WebkitBackgroundClip: 'text',
                      color: 'transparent',
                    }}
                  >
                    {decorationPrefix}
                    {decoratedNick || selected.nickname}
                    {decorationSuffix}
                  </span>
                  {vipBadgeText && (
                    <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs text-amber-300">
                      {vipBadgeText}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    الاسم المزخرف
                  </label>
                  <input
                    value={decoratedNick}
                    onChange={(e) => setDecoratedNick(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    نمط الإطار
                  </label>
                  <select
                    value={frameStyle}
                    onChange={(e) =>
                      setFrameStyle(e.target.value as NonNullable<VipStyleConfig['frameStyle']>)
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  >
                    {VIP_FRAMES.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    زخرفة البداية
                  </label>
                  <input
                    value={decorationPrefix}
                    onChange={(e) => setDecorationPrefix(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    زخرفة النهاية
                  </label>
                  <input
                    value={decorationSuffix}
                    onChange={(e) => setDecorationSuffix(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    نص شارة VIP
                  </label>
                  <input
                    value={vipBadgeText}
                    onChange={(e) => setVipBadgeText(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    أيقونة الشارة (إيموجي)
                  </label>
                  <input
                    value={vipBadgeIcon}
                    onChange={(e) => setVipBadgeIcon(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    تدرج البداية
                  </label>
                  <input
                    type="color"
                    value={gradientFrom}
                    onChange={(e) => setGradientFrom(e.target.value)}
                    className="h-9 w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    تدرج النهاية
                  </label>
                  <input
                    type="color"
                    value={gradientTo}
                    onChange={(e) => setGradientTo(e.target.value)}
                    className="h-9 w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    لون التوهج
                  </label>
                  <input
                    type="color"
                    value={glowColor}
                    onChange={(e) => setGlowColor(e.target.value)}
                    className="h-9 w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    شدة التوهج ({glowIntensity}px)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    value={glowIntensity}
                    onChange={(e) => setGlowIntensity(Number(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm font-medium text-slate-200">
                <input
                  type="checkbox"
                  checked={isFeaturedVip}
                  onChange={(e) => setIsFeaturedVip(e.target.checked)}
                />
                <Sparkles className="h-4 w-4 text-amber-400" />
                <span>تفعيل التثبيت كاسم مميز VIP أعلى قائمة المتصلين</span>
              </label>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-amber-500 px-6 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {saving ? 'جاري الحفظ...' : 'حفظ تمييز العضو'}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
