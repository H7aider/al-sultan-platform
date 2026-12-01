import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'بوابة منصة السلطان | Al-Sultan Platform',
  description:
    'لوحة تحكم منصة السلطان لإدارة الشاتات متعددة المستأجرين، الدعم الفني، وحسابات مدراء الشاتات',
};

export default function PlatformLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 relative overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(245,158,11,0.12),transparent_50%),radial-gradient(ellipse_at_bottom_left,rgba(99,102,241,0.10),transparent_50%)]"
      />
      <div className="relative z-10 min-h-screen flex flex-col">{children}</div>
    </div>
  );
}
