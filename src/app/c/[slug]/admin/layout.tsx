import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { getServerAdminContext } from '@/components/admin/admin-auth';

export const dynamic = 'force-dynamic';

export default async function TenantAdminLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const auth = await getServerAdminContext(slug);

  if (!auth.ok) {
    return (
      <div
        dir="rtl"
        className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-12 text-slate-100 font-sans overflow-x-hidden"
      >
        <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-extrabold text-white">
            {auth.status === 404 ? 'الشات غير موجود' : 'الدخول مخصص لإدارة الشات'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            {auth.message}
          </p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <Link
              href={`/c/${slug}/staff-login`}
              className="rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              دخول الإدارة
            </Link>
            <Link
              href={`/c/${slug}`}
              className="rounded-xl border border-slate-700 bg-slate-800 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
            >
              العودة إلى الشات
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-slate-950 text-slate-100 font-sans overflow-x-hidden"
    >
      {children}
    </div>
  );
}
