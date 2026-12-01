'use client';

import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Database,
  Headphones,
  LayoutDashboard,
  Lock,
  MessageSquare,
  Mic,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
  Video,
  XCircle,
  Zap,
} from 'lucide-react';
import type { PlatformRole } from '@/lib/auth';

interface LandingShowcaseProps {
  currentUser: {
    userId: number;
    username: string;
    displayName: string;
    role: PlatformRole;
  } | null;
}

const COMPARISON_ROWS = [
  {
    aspect: 'إنشاء ومنح الشاتات',
    sultan: 'إنشاء فوري خلال ثوانٍ عبر لوحة السلطان السحابية مع تجهيز تلقائي للغرف والرتب',
    jawal: 'طلب يدوي عبر واتساب والانتظار لساعات أو أيام للتسليم',
  },
  {
    aspect: 'العزل والأمان السحابي',
    sultan: 'عزل تام عبر tenant_id + جلسات مشفرة لكل شات + عزل وسائط TiDB Cloud',
    jawal: 'استضافة تقليدية مشتركة دون عزل برمجي حديث أو سجل تدقيق لحظي',
  },
  {
    aspect: 'تجربة الهاتف والواجهة',
    sultan: 'تصميم عربي RTL فائق متجاوب 3 أعمدة للحاسوب وشريط سفلي ذكي للجوال',
    jawal: 'قالب كلاسيكي ضيق بعرض ثابت (394px) وتجربة قديمة',
  },
  {
    aspect: 'الاتصالات الصوتية والمرئية',
    sultan: 'اتصالات WebRTC P2P مباشرة + 5 مايكات تفاعلية في كل غرفة مجاناً',
    jawal: 'إضافات صوتية منفصلة برسوم إضافية وتعقيد في التفعيل',
  },
  {
    aspect: 'صلاحيات الإدارة والإشراف',
    sultan: 'قائمة إشراف موسعة 4x (20+ إجراء: كشف نكات، وضع مخفي، غرف مؤقتة، تدقيق)',
    jawal: 'خيارات مراقبة محدودة وتقليدية',
  },
  {
    aspect: 'التفاعل والفعاليات',
    sultan: 'حائط اجتماعي، منصة مبدع الحائط، تقييمات 5 نجوم، مسابقات وعجلة حظ مدمجة',
    jawal: 'تحتاج تركيب إضافات خارجية مدفوعة',
  },
];

const DEMO_CHATS = [
  {
    slug: 'sultan-vip',
    name: 'شات السلطان الملكي',
    themeLabel: 'الثيم السلطاني الذهبي',
    badge: 'الأكثر تفاعلاً',
    description: 'ردهة ملكية بثيم Obsidian & Gold، غرف صوتية، ومسابقات يومية.',
    accent: 'from-amber-500/20 to-amber-600/5 border-amber-500/30',
    btnClass:
      'bg-gradient-to-l from-amber-400 to-amber-600 text-slate-950 hover:from-amber-300 hover:to-amber-500',
  },
  {
    slug: 'baghdad-nights',
    name: 'شات ليالي بغداد',
    themeLabel: 'ثيم ليالي الوردي',
    badge: 'مجتمع متجدد',
    description: 'أجواء عربية دافئة بتصميم بنوتة عصري، حائط صور، وتقييمات تفاعلية.',
    accent: 'from-rose-500/20 to-violet-600/5 border-rose-500/30',
    btnClass:
      'bg-gradient-to-l from-rose-500 to-fuchsia-600 text-white hover:from-rose-400 hover:to-fuchsia-500',
  },
];

function dashboardPath(role: PlatformRole): string {
  if (role === 'super_admin') return '/platform/super-admin';
  if (role === 'support') return '/platform/support';
  return '/platform/owner';
}

export default function LandingShowcase({ currentUser }: LandingShowcaseProps) {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 relative overflow-x-hidden">
      {/* Ambient Obsidian & Royal Gold Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(245,158,11,0.14),transparent_50%),radial-gradient(ellipse_at_bottom_left,rgba(99,102,241,0.12),transparent_55%)]"
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-50 border-b border-white/10 bg-slate-950/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 via-amber-500 to-amber-600 text-slate-950 shadow-lg shadow-amber-500/25">
              <Crown className="h-6 w-6" />
            </div>
            <div>
              <div className="font-display text-xl font-extrabold tracking-tight text-white">
                منصة السلطان
              </div>
              <div className="text-xs text-amber-300/80">
                الجيل الجديد لاستضافة الشاتات العربية
              </div>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
            <a href="#features" className="transition hover:text-amber-300">
              المزايا الخارقة
            </a>
            <a href="#comparison" className="transition hover:text-amber-300">
              مقارنة 10x
            </a>
            <a href="#hierarchy" className="transition hover:text-amber-300">
              هرمية الصلاحيات
            </a>
            <a href="#demos" className="transition hover:text-amber-300">
              الشاتات التجريبية
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {currentUser ? (
              <Link
                href={dashboardPath(currentUser.role)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-300 hover:to-amber-500"
              >
                <LayoutDashboard className="h-4 w-4" />
                <span>لوحة تحكمك ({currentUser.displayName})</span>
              </Link>
            ) : (
              <>
                <Link
                  href="/platform/login"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <span>دخول المنصة</span>
                </Link>
                <Link
                  href="/platform/login?tab=register"
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-amber-400 to-amber-600 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-300 hover:to-amber-500"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>سجل كمدير شات</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10">
        {/* Hero Section */}
        <section className="mx-auto max-w-7xl px-4 pb-16 pt-12 sm:px-6 lg:px-8 lg:pt-20">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-7 space-y-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-4 py-1.5 text-xs font-semibold text-amber-300">
                <Zap className="h-3.5 w-3.5" />
                <span>منصة سحابية متعددة المستأجرين • تتفوق بعشرة أضعاف على المنصات التقليدية</span>
              </div>

              <h1 className="font-display text-4xl font-extrabold leading-tight tracking-tight text-white sm:text-5xl lg:text-6xl">
                أطلق{' '}
                <span className="bg-gradient-to-l from-amber-300 via-amber-400 to-yellow-200 bg-clip-text text-transparent">
                  شاتك العربي المستقل
                </span>{' '}
                بفخامة ملكية وأداء فوري
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
                منصة السلطان تمنح الموزعين ومدراء الشاتات بنية تحتية متكاملة على{' '}
                <strong className="text-white">TiDB Cloud</strong>: إصدار فوري لروابط الشاتات
                المعزولة بالكامل، اتصالات صوت وفيديو <strong className="text-white">WebRTC</strong>،
                قائمة إشراف موسعة بأربعة أضعاف المعتاد، حائط اجتماعي، وفعاليات حية — دون أي
                تسريب لبيانات المنصة الأم.
              </p>

              <div className="flex flex-wrap items-center gap-3.5">
                <Link
                  href="/platform/login"
                  className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-l from-amber-400 to-amber-600 px-6 py-3.5 text-base font-extrabold text-slate-950 shadow-xl shadow-amber-500/25 transition hover:scale-[1.01] hover:from-amber-300 hover:to-amber-500"
                >
                  <span>دخول لوحة الإدارة والمنصة</span>
                  <ArrowLeft className="h-5 w-5" />
                </Link>
                <Link
                  href="/c/sultan-vip"
                  className="inline-flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-slate-900/80 px-6 py-3.5 text-base font-bold text-amber-200 transition hover:bg-slate-800"
                >
                  <MessageSquare className="h-5 w-5 text-amber-400" />
                  <span>تجربة شات السلطان الملكي</span>
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-4 pt-4 border-t border-white/10">
                <div>
                  <div className="font-display text-2xl font-extrabold text-amber-400">
                    10x
                  </div>
                  <div className="text-xs text-slate-400">
                    سرعة وتفوق على جوال هوست
                  </div>
                </div>
                <div>
                  <div className="font-display text-2xl font-extrabold text-white">
                    4x
                  </div>
                  <div className="text-xs text-slate-400">
                    خيارات إشراف ورقابة متقدمة
                  </div>
                </div>
                <div>
                  <div className="font-display text-2xl font-extrabold text-emerald-400">
                    100%
                  </div>
                  <div className="text-xs text-slate-400">
                    عزل تام لكل شات ومرفقاته
                  </div>
                </div>
              </div>
            </div>

            {/* Luxury Workspace Preview Card */}
            <div className="lg:col-span-5">
              <div className="rounded-3xl border border-amber-500/25 bg-slate-900/80 p-5 shadow-2xl shadow-amber-500/10 backdrop-blur-xl">
                <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-rose-500" />
                    <span className="h-3 w-3 rounded-full bg-amber-400" />
                    <span className="h-3 w-3 rounded-full bg-emerald-400" />
                  </div>
                  <span
                    className="rounded-lg border border-white/10 bg-slate-950/70 px-3 py-1 text-xs font-mono text-amber-300"
                    dir="ltr"
                  >
                    /c/sultan-vip
                  </span>
                </div>

                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-slate-950/70 px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                        <Crown className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white">
                          الغرفة العامة • 5 مايكات نشطة
                        </div>
                        <div className="text-xs text-slate-400">
                          مزامنة فورية + WebRTC صوت وفيديو
                        </div>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      متصل الآن
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-3.5">
                      <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                        <ShieldAlert className="h-4 w-4" />
                        <span>إشراف 4x فوري</span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                        طرد، باند، كشف نكات، وضع مخفي، غرف مؤقتة، وتغيير رتب لحظياً.
                      </p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-3.5">
                      <div className="flex items-center gap-2 text-sky-300 text-xs font-bold">
                        <Trophy className="h-4 w-4" />
                        <span>فعاليات ومكافآت</span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                        حائط صور، منصة مبدع الحائط، تقييمات 5 نجوم، وعجلة الحظ.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-amber-500/20 bg-gradient-to-l from-amber-500/10 to-transparent p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-amber-200">
                        دخول سريع للشاتات الحية:
                      </span>
                      <div className="flex items-center gap-2">
                        <Link
                          href="/c/sultan-vip"
                          className="rounded-lg bg-amber-500/20 px-2.5 py-1 font-bold text-amber-300 hover:bg-amber-500/30"
                        >
                          sultan-vip
                        </Link>
                        <Link
                          href="/c/baghdad-nights"
                          className="rounded-lg bg-rose-500/20 px-2.5 py-1 font-bold text-rose-300 hover:bg-rose-500/30"
                        >
                          baghdad-nights
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features Grid */}
        <section
          id="features"
          className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 border-t border-white/10"
        >
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-12">
            <span className="text-xs font-bold tracking-wider text-amber-400">
              بنية إنتاجية متكاملة
            </span>
            <h2 className="font-display text-3xl font-extrabold text-white sm:text-4xl">
              كل ما تحتاجه لإدارة إمبراطورية شاتات عربية
            </h2>
            <p className="text-sm text-slate-400">
              مصممة من الصفر لتجمع بين فخامة التجربة العربية وأعلى معايير الأمان والعزل السحابي.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {[
              {
                Icon: Zap,
                title: 'إصدار فوري للشاتات (Provisioning)',
                desc: 'بضغطة زر من لوحة المدير الأعلى يتم تجهيز الشات بالرتب الست، 3 غرف دائمة، 15 مايك، الفلاتر، والهدايا.',
                color: 'text-amber-400 bg-amber-500/15',
              },
              {
                Icon: Video,
                title: 'اتصالات WebRTC صوت ومرئي',
                desc: 'مكالمات خاصة 1-on-1 عالية الوضوح مع 5 مقاعد مايك في كل غرفة وتحكم إشرافي كامل.',
                color: 'text-sky-400 bg-sky-500/15',
              },
              {
                Icon: ShieldAlert,
                title: 'صلاحيات إشرافية 4x أضعاف',
                desc: 'بينما يرى العضو العادي 4 خيارات فقط، يملك المالك والمدير الأعلى أكثر من 20 إجراء رقابي فوري.',
                color: 'text-rose-400 bg-rose-500/15',
              },
              {
                Icon: Database,
                title: 'عزل تام على TiDB Cloud',
                desc: 'عزل صارم بالـ tenant_id والكوكيز المستقلة لكل رابط /c/[slug] مع عزل الصور والوسائط المرفوعة.',
                color: 'text-emerald-400 bg-emerald-500/15',
              },
              {
                Icon: Lock,
                title: 'استقلالية واجهة الزوار (White-Label)',
                desc: 'يدخل الزوار والأعضاء إلى /c/[slug] كتطبيق شات مستقل تماماً دون كشف أي بيانات عن المنصة الأم.',
                color: 'text-indigo-400 bg-indigo-500/15',
              },
              {
                Icon: Mic,
                title: 'لوحة إدارة داخلية شاملة لصاحب الشات',
                desc: 'إدارة الأعضاء والمراقبين، الرتب، البنرات، الأسماء المميزة، حظر الكلمات، صفحة القوانين، وبوابة الإدارة.',
                color: 'text-purple-400 bg-purple-500/15',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border border-white/10 bg-slate-900/65 p-6 backdrop-blur-xl transition hover:border-amber-500/35"
              >
                <div
                  className={`inline-flex h-12 w-12 items-center justify-center rounded-xl ${item.color}`}
                >
                  <item.Icon className="h-6 w-6" />
                </div>
                <h3 className="mt-4 font-display text-lg font-bold text-white">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* 10x Comparison Table */}
        <section
          id="comparison"
          className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 border-t border-white/10"
        >
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-10">
            <span className="text-xs font-bold text-amber-400">
              لماذا منصة السلطان؟
            </span>
            <h2 className="font-display text-3xl font-extrabold text-white">
              منصة السلطان مقابل المنصات التقليدية (جوال هوست)
            </h2>
          </div>

          <div className="overflow-hidden rounded-3xl border border-white/10 bg-slate-900/75 backdrop-blur-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-white/10 bg-slate-950/70">
                    <th className="px-6 py-4 text-sm font-bold text-slate-300">
                      المعيار
                    </th>
                    <th className="px-6 py-4 text-sm font-extrabold text-amber-300">
                      منصة السلطان (10x)
                    </th>
                    <th className="px-6 py-4 text-sm font-bold text-slate-400">
                      جوال هوست والمنصات التقليدية
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 text-sm">
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.aspect} className="hover:bg-white/[0.02]">
                      <td className="px-6 py-4 font-bold text-white whitespace-nowrap">
                        {row.aspect}
                      </td>
                      <td className="px-6 py-4 text-emerald-200">
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                          <span>{row.sultan}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-slate-400">
                        <div className="flex items-start gap-2">
                          <XCircle className="h-4 w-4 shrink-0 text-rose-400/70 mt-0.5" />
                          <span>{row.jawal}</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Role Hierarchy Section */}
        <section
          id="hierarchy"
          className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 border-t border-white/10"
        >
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-10">
            <span className="text-xs font-bold text-amber-400">
              هرمية صلاحيات دقيقة
            </span>
            <h2 className="font-display text-3xl font-extrabold text-white">
              ثلاث مستويات متكاملة لإدارة المنصة والشاتات
            </h2>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="rounded-3xl border border-amber-500/35 bg-gradient-to-b from-amber-500/15 to-slate-900/80 p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500 text-slate-950">
                  <Crown className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-extrabold text-white">
                    المدير الأعلى العام (Super Admin)
                  </h3>
                  <span className="text-xs text-amber-300">الموزع الرسمي للشاتات</span>
                </div>
              </div>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-300">
                <li>• إنشاء ومنح الشاتات الجديدة وتخصيص الباقات والحدود</li>
                <li>• إدارة حسابات الدعم الفني ومدراء الشاتات</li>
                <li>• الدخول إلى أي شات بصفة «المدير الأعلى العام» غير قابل للحظر</li>
                <li>• تفعيل الوضع المخفي ومراجعة سجل التدقيق الشامل</li>
              </ul>
            </div>

            <div className="rounded-3xl border border-sky-500/35 bg-gradient-to-b from-sky-500/15 to-slate-900/80 p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-500 text-slate-950">
                  <Headphones className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-extrabold text-white">
                    أعضاء المنصة المساعدون (الدعم الفني)
                  </h3>
                  <span className="text-xs text-sky-300">الإدارة المساندة الموثقة</span>
                </div>
              </div>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-300">
                <li>• تصفح حالة الشاتات النشطة وإحصائياتها المباشرة</li>
                <li>• الدخول إلى أي شات بشارة موثقة «دعم فني المنصة»</li>
                <li>• تقديم المساندة التقنية والإشرافية الفورية لأصحاب الشاتات</li>
                <li>• صلاحيات مساندة متقدمة تحترم حدود الملكية</li>
              </ul>
            </div>

            <div className="rounded-3xl border border-emerald-500/35 bg-gradient-to-b from-emerald-500/15 to-slate-900/80 p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500 text-slate-950">
                  <Users className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-extrabold text-white">
                    مدراء الشاتات (Chat Owners)
                  </h3>
                  <span className="text-xs text-emerald-300">أصحاب الشاتات المستقلة</span>
                </div>
              </div>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-300">
                <li>• عرض رابط الشات المستقل الخاص بك ونسخه ومشاركته فوراً</li>
                <li>• دخول مباشر إلى الشات بصفتك «مالك الشات» بـ 4x خيارات إشراف</li>
                <li>• الوصول الكامل للوحة إدارة الشات الداخلية (/c/[slug]/admin)</li>
                <li>• تخصيص الثيم، الرتب، البنرات، حظر الكلمات، والقوانين</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Live Demo Chats */}
        <section
          id="demos"
          className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 border-t border-white/10"
        >
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-10">
            <span className="text-xs font-bold text-amber-400">
              معاينة حية الآن
            </span>
            <h2 className="font-display text-3xl font-extrabold text-white">
              جرّب الشاتات المنشورة على TiDB Cloud
            </h2>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {DEMO_CHATS.map((chat) => (
              <div
                key={chat.slug}
                className={`rounded-3xl border bg-gradient-to-br p-7 backdrop-blur-xl ${chat.accent}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="rounded-full border border-white/15 bg-slate-950/60 px-3 py-1 text-xs font-semibold text-white">
                    {chat.themeLabel}
                  </span>
                  <span className="text-xs font-bold text-amber-300">
                    {chat.badge}
                  </span>
                </div>
                <h3 className="mt-4 font-display text-2xl font-extrabold text-white">
                  {chat.name}
                </h3>
                <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                  {chat.description}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                  <code
                    className="rounded-xl border border-white/10 bg-slate-950/75 px-3 py-1.5 text-xs text-amber-200"
                    dir="ltr"
                  >
                    /c/{chat.slug}
                  </code>
                  <Link
                    href={`/c/${chat.slug}`}
                    className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold shadow-lg transition ${chat.btnClass}`}
                  >
                    <span>دخول الشات الآن</span>
                    <ArrowLeft className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="mx-auto max-w-5xl px-4 pb-20 pt-8 sm:px-6 lg:px-8">
          <div className="rounded-3xl border border-amber-500/30 bg-gradient-to-l from-amber-500/15 via-slate-900 to-indigo-500/15 p-8 sm:p-12 text-center">
            <h2 className="font-display text-3xl font-extrabold text-white">
              جاهز لإدارة شاتك أو الانضمام إلى منصة السلطان؟
            </h2>
            <p className="mt-3 max-w-xl mx-auto text-sm text-slate-300">
              سجّل الدخول بحسابك في المنصة أو أنشئ حساب مدير شات جديد للبدء فوراً.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                href="/platform/login"
                className="rounded-2xl bg-gradient-to-l from-amber-400 to-amber-600 px-7 py-3.5 text-sm font-extrabold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:from-amber-300 hover:to-amber-500"
              >
                تسجيل الدخول إلى المنصة
              </Link>
              <Link
                href="/platform/login?tab=register"
                className="rounded-2xl border border-white/15 bg-white/5 px-7 py-3.5 text-sm font-bold text-white transition hover:bg-white/10"
              >
                إنشاء حساب مدير شات جديد
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-white/10 bg-slate-950/90 py-8 text-center text-xs text-slate-500">
        <div className="mx-auto max-w-7xl px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <span>© 2026 منصة السلطان (Al-Sultan Platform) — جميع الحقوق محفوظة</span>
          <div className="flex items-center gap-4 text-slate-400">
            <Link href="/platform/login" className="hover:text-amber-300">
              بوابة المنصة
            </Link>
            <Link href="/c/sultan-vip" className="hover:text-amber-300">
              شات السلطان الملكي
            </Link>
            <Link href="/c/baghdad-nights" className="hover:text-amber-300">
              شات ليالي بغداد
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
