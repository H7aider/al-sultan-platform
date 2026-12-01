import { NextResponse } from 'next/server';
import { AuthError, authErrorResponse } from '@/lib/auth';
import { DalError } from '@/lib/tenant-dal';

export function jsonOk<T>(data: T, status = 200): NextResponse<T> {
  return NextResponse.json(data, { status });
}

export function jsonError(
  status: number,
  code: string,
  error: string,
  details?: Record<string, unknown>
): NextResponse {
  return NextResponse.json(
    {
      error,
      code,
      details: details ?? null,
    },
    { status }
  );
}

export function extractDuplicateEntryMessage(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as {
    code?: unknown;
    errno?: unknown;
    message?: unknown;
    cause?: { code?: unknown; errno?: unknown; message?: unknown };
  };
  const code = e.code ?? e.cause?.code;
  const errno = e.errno ?? e.cause?.errno;
  if (code === 'ER_DUP_ENTRY' || errno === 1062) {
    const msg = String(e.message ?? e.cause?.message ?? '');
    if (msg.includes('uq_platform_users_username')) {
      return 'اسم المستخدم مسجل مسبقاً';
    }
    if (msg.includes('uq_platform_users_email')) {
      return 'البريد الإلكتروني مسجل مسبقاً';
    }
    if (msg.includes('uq_tenants_slug')) {
      return 'رابط الشات (slug) مستخدم مسبقاً';
    }
    return 'البيانات المدخلة مسجلة مسبقاً';
  }
  return null;
}

export function handleApiError(err: unknown): NextResponse {
  const dupMsg = extractDuplicateEntryMessage(err);
  if (dupMsg) {
    return jsonError(409, 'CONFLICT', dupMsg);
  }
  if (err instanceof AuthError || err instanceof DalError) {
    const res = authErrorResponse(err);
    return new NextResponse(res.body, {
      status: res.status,
      headers: res.headers,
    });
  }
  console.error('[platform-api] Unexpected error:', err);
  return jsonError(500, 'INTERNAL_ERROR', 'حدث خطأ داخلي في الخادم');
}
