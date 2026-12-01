import { NextResponse } from 'next/server';
import { clearPlatformCookie } from '@/lib/auth';

export async function POST(): Promise<NextResponse> {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(clearPlatformCookie());
  return res;
}
