'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Heart,
  Lock,
  Plus,
  Save,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  CHAR_LIMIT_CHANNELS_META,
  DEFAULT_CHAR_LIMITS_CONFIG,
  normalizeCharLimitsConfig,
  resolveMemberCharLimits,
  type CharLimitsConfig,
  type CharLimitTier,
} from '@/lib/char-limits';
import {
  DEFAULT_LIKE_REQUIREMENTS,
  LIKE_GATED_FEATURES_META,
  normalizeLikeRequirements,
  type LikeRequirementsConfig,
} from '@/lib/like-gates';
import { adminFetch } from '../api-client';

export function CharLimitsSimulatorPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [charLimits, setCharLimits] = useState<CharLimitsConfig>({
    ...DEFAULT_CHAR_LIMITS_CONFIG,
  });
  const [likeReqs, setLikeReqs] = useState<LikeRequirementsConfig>({
    ...DEFAULT_LIKE_REQUIREMENTS,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Interactive Dynamic Simulator State
  const [simLikes, setSimLikes] = useState<number>(100);
  const [simStoreBoost, setSimStoreBoost] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await adminFetch<{
          charLimits: CharLimitsConfig;
          likeRequirements: LikeRequirementsConfig;
        }>(`/api/t/${slug}/admin/profile-limits`);
        if (!active) return;
        setCharLimits(normalizeCharLimitsConfig(res.charLimits));
        setLikeReqs(normalizeLikeRequirements(res.likeRequirements));
      } catch (err) {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل مدير الحدود', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [onNotify, slug]);

  const simulated = useMemo(
    () =>
      resolveMemberCharLimits({
        likesCount: simLikes,
        isExempt: false,
        rawConfig: charLimits,
        bonusChars: simStoreBoost ? 150 : 0,
      }),
    [charLimits, simLikes, simStoreBoost]
  );

  const updateTier = (idx: number, field: keyof CharLimitTier, val: number) => {
    setCharLimits((prev) => ({
      ...prev,
      tiers: prev.tiers.map((t, i) => (i === idx ? { ...t, [field]: Math.max(0, Math.trunc(val || 0)) } : t)),
    }));
  };

  const addTier = () => {
    const last = charLimits.tiers[charLimits.tiers.length - 1];
    const nextLikes = last ? last.minLikes + 500 : 100;
    setCharLimits((prev) => ({
      ...prev,
      tiers: [
        ...prev.tiers,
        {
          minLikes: nextLikes,
          publicChat: Math.min(2000, (last?.publicChat ?? 250) + 50),
          privateChat: Math.min(3000, (last?.privateChat ?? 350) + 80),
          wallPost: Math.min(3000, (last?.wallPost ?? 450) + 150),
          moment: Math.min(1500, (last?.moment ?? 300) + 100),
          comment: Math.min(800, (last?.comment ?? 220) + 60),
          bio: Math.min(255, (last?.bio ?? 120) + 30),
        },
      ],
    }));
  };

  const removeTier = (idx: number) => {
    if (charLimits.tiers.length <= 1) return;
    setCharLimits((prev) => ({
      ...prev,
      tiers: prev.tiers.filter((_, i) => i !== idx),
    }));
  };

  async function handleSave() {
    setSaving(true);
    try {
      const res = await adminFetch<{
        charLimits: CharLimitsConfig;
        likeRequirements: LikeRequirementsConfig;
      }>(`/api/t/${slug}/admin/profile-limits`, {
        method: 'PUT',
        body: JSON.stringify({
          charLimits,
          likeRequirements: likeReqs,
        }),
      });
      setCharLimits(normalizeCharLimitsConfig(res.charLimits));
      setLikeReqs(normalizeLikeRequirements(res.likeRequirements));
      onNotify('تم حفظ شرائح حدود الحروف وجميع صلاحيات اللايكات بنجاح ✨', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الحفظ', 'error');
    } finally {
      setSaving(false);
    }
  }

  const categories = Array.from(new Set(LIKE_GATED_FEATURES_META.map((f) => f.categoryAr)));

  return (
    <div className="space-y-6" data-testid="admin-char-limits-simulator">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-white">
            <Sliders className="h-5 w-5 text-amber-400" />
            مدير ومحاكي الحدود القصوى للحروف وصلاحيات اللايكات
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            تحكّم ديناميكياً بعدد الحروف المسموحة في العام والخاص والحائط واللحظات والتعليقات والبايو وبكل صلاحية حسب رصيد اللايكات أو باقات المتجر.
          </p>
        </div>

        <button
          type="button"
          disabled={saving || loading}
          data-testid="save-char-limits-btn"
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? 'جاري الحفظ...' : 'حفظ جميع الحدود والصلاحيات'}</span>
        </button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
          جاري تحميل المحاكي...
        </div>
      ) : (
        <>
          {/* INTERACTIVE LIVE SIMULATOR */}
          <section
            data-testid="dynamic-char-simulator-box"
            className="rounded-2xl border border-amber-500/35 bg-gradient-to-l from-amber-500/10 via-slate-900 to-indigo-500/10 p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-amber-400" />
                <h3 className="text-base font-extrabold text-white">
                  المحاكي الديناميكي الحي — جرّب أي رصيد لايكات فوراً
                </h3>
              </div>

              <label className="inline-flex items-center gap-2 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-3 py-1.5 text-xs font-bold text-indigo-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={simStoreBoost}
                  onChange={(e) => setSimStoreBoost(e.target.checked)}
                  className="alsultan-checkbox"
                />
                <span>مع باقة المتجر (+150 حرف إضافي)</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[220px] space-y-1">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-300">رصيد اللايكات الافتراضي للعضو:</span>
                  <span className="rounded-lg bg-rose-500/20 px-2.5 py-0.5 text-rose-300 font-extrabold">
                    ❤️ {simLikes} لايك
                  </span>
                </div>
                <input
                  type="range"
                  data-testid="char-simulator-slider"
                  min={0}
                  max={2000}
                  step={10}
                  value={Math.min(2000, simLikes)}
                  onChange={(e) => setSimLikes(Number(e.target.value))}
                  className="w-full accent-amber-500 cursor-pointer"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[0, 50, 100, 250, 500, 1000, 1500].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setSimLikes(v)}
                      className={`rounded-lg px-2 py-0.5 text-[10px] font-extrabold ${
                        simLikes === v
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {v} ❤️
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="number"
                min={0}
                max={1000000}
                value={simLikes}
                onChange={(e) => setSimLikes(Math.max(0, Number(e.target.value) || 0))}
                className="w-28 rounded-xl border border-amber-400/40 bg-slate-950 px-3 py-2 text-center text-sm font-extrabold text-amber-300"
              />
            </div>

            {/* Simulated Channels Result Cards */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {CHAR_LIMIT_CHANNELS_META.map((ch) => (
                <div
                  key={ch.key}
                  data-testid={`sim-result-${ch.key}`}
                  className="rounded-xl border border-white/10 bg-slate-950/80 p-3 text-center"
                >
                  <div className="text-[11px] font-bold text-slate-400">{ch.shortAr}</div>
                  <div className="mt-1 text-xl font-black text-amber-300">
                    {simulated.limits[ch.key]}
                  </div>
                  <div className="text-[10px] text-slate-500">حرف أقصى</div>
                </div>
              ))}
            </div>

            {/* Simulated Unlocked vs Locked Features */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {LIKE_GATED_FEATURES_META.map((feat) => {
                const req = likeReqs[feat.key] ?? 0;
                const unlocked = simLikes >= req;
                return (
                  <span
                    key={feat.key}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                      unlocked
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    {unlocked ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : (
                      <Lock className="h-3 w-3" />
                    )}
                    <span>{feat.labelAr}</span>
                    {!unlocked && <span className="opacity-75">({req} ❤️)</span>}
                  </span>
                );
              })}
            </div>
          </section>

          {/* DYNAMIC CHARACTER LIMIT TIERS TABLE */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  جدول شرائح حدود الحروف حسب عدد اللايكات
                </h3>
                <p className="text-xs text-slate-400">
                  مثال: عند 100 لايك يكتب 250 حرف في العام و350 في الخاص، وعند 1000 لايك يكتب 320 في العام و450 في الخاص...
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={charLimits.enabled}
                    onChange={(e) => setCharLimits({ ...charLimits, enabled: e.target.checked })}
                    className="alsultan-checkbox"
                  />
                  <span>تفعيل حدود الحروف</span>
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={charLimits.staffUnlimited}
                    onChange={(e) =>
                      setCharLimits({ ...charLimits, staffUnlimited: e.target.checked })
                    }
                    className="alsultan-checkbox"
                  />
                  <span>الإدارة والمراقبون بلا حدود</span>
                </label>
                <button
                  type="button"
                  data-testid="add-char-tier-btn"
                  onClick={addTier}
                  className="inline-flex items-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-extrabold text-amber-200 hover:bg-amber-500/25"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>إضافة شريحة لايكات</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 px-2">من لايك ❤️</th>
                    <th className="py-2 px-2">العام</th>
                    <th className="py-2 px-2">الخاص</th>
                    <th className="py-2 px-2">الحائط</th>
                    <th className="py-2 px-2">اللحظات</th>
                    <th className="py-2 px-2">التعليقات</th>
                    <th className="py-2 px-2">الحالة</th>
                    <th className="py-2 px-2">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {charLimits.tiers.map((tier, idx) => (
                    <tr key={idx} className="hover:bg-slate-800/30">
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          value={tier.minLikes}
                          onChange={(e) => updateTier(idx, 'minLikes', Number(e.target.value))}
                          className="w-20 rounded-lg border border-rose-500/35 bg-slate-950 px-2 py-1.5 text-xs font-bold text-rose-300"
                        />
                      </td>
                      {(['publicChat', 'privateChat', 'wallPost', 'moment', 'comment', 'bio'] as const).map(
                        (field) => (
                          <td key={field} className="py-2 px-2">
                            <input
                              type="number"
                              min={20}
                              max={3000}
                              value={tier[field]}
                              onChange={(e) => updateTier(idx, field, Number(e.target.value))}
                              className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-bold text-white"
                            />
                          </td>
                        )
                      )}
                      <td className="py-2 px-2">
                        {charLimits.tiers.length > 1 && idx > 0 && (
                          <button
                            type="button"
                            onClick={() => removeTier(idx)}
                            className="rounded-lg bg-rose-500/15 p-1.5 text-rose-300 hover:bg-rose-500/25"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* ALL 18 PERMISSIONS BOUND TO LIKES */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-5">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-rose-300">
                <Heart className="h-4 w-4 fill-rose-400 text-rose-400" />
                ربط جميع خصائص وصلاحيات الشات بعدد اللايكات (18 صلاحية كاملة)
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                ضع 0 للفتح المجاني للجميع، أو رقماً محدداً للايكات المطلوبة (وتُفتح أيضاً تلقائياً لمن يشتري تذكرة الصلاحية من المتجر!).
              </p>
            </div>

            {categories.map((cat) => (
              <div key={cat} className="space-y-2.5">
                <h4 className="text-xs font-extrabold text-amber-300">{cat}</h4>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {LIKE_GATED_FEATURES_META.filter((f) => f.categoryAr === cat).map((feat) => (
                    <div
                      key={feat.key}
                      className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-1.5"
                    >
                      <div className="text-xs font-bold text-white">{feat.labelAr}</div>
                      <div className="text-[10px] text-slate-400">{feat.hintAr}</div>
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="number"
                          min={0}
                          max={1000000}
                          value={likeReqs[feat.key] ?? 0}
                          onChange={(e) =>
                            setLikeReqs((prev) => ({
                              ...prev,
                              [feat.key]: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white"
                        />
                        <span className="shrink-0 text-[11px] font-bold text-rose-400">❤️ لايك</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
