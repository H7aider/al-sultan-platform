import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers } from '@/db/schema';
import {
  buildPlatformCookie,
  signPlatformToken,
  verifyPassword,
  type PlatformRole,
} from '@/lib/auth';
import { writePlatformAuditLog } from '../../_lib/audit';
import { handleApiError, jsonError } from '../../_lib/http';
import { parseJsonBody, validatePassword } from '../../_lib/validation';

function roleRedirectPath(role: PlatformRole): string {
  if (role === 'super_admin') return '/platform/super-admin';
  if (role === 'support') return '/platform/support';
  return '/platform/owner';
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) return bodyResult.response;
    const body = bodyResult.data;

    const rawUsername = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    if (!rawUsername) {
      return jsonError(400, 'VALIDATION_ERROR', 'اسم المستخدم مطلوب', {
        username: 'required',
      });
    }

    const pwResult = validatePassword(body.password, { minLength: 1 });
    if (!pwResult.ok) {
      return jsonError(400, 'VALIDATION_ERROR', 'كلمة المرور مطلوبة', {
        password: 'required',
      });
    }

    const [user] = await db
      .select()
      .from(platformUsers)
      .where(eq(platformUsers.username, rawUsername))
      .limit(1);

    if (!user) {
      return jsonError(
        401,
        'INVALID_CREDENTIALS',
        'اسم المستخدم أو كلمة المرور غير صحيحة'
      );
    }

    if (!user.isActive) {
      return jsonError(
        401,
        'ACCOUNT_DISABLED',
        'تم تعطيل هذا الحساب من إدارة المنصة'
      );
    }

    const validPassword = await verifyPassword(pwResult.data, user.passwordHash);
    if (!validPassword) {
      return jsonError(
        401,
        'INVALID_CREDENTIALS',
        'اسم المستخدم أو كلمة المرور غير صحيحة'
      );
    }

    const now = new Date();
    await db
      .update(platformUsers)
      .set({ lastLoginAt: now, updatedAt: now })
      .where(eq(platformUsers.id, user.id));

    await writePlatformAuditLog({
      tenantId: null,
      actorPlatformUserId: user.id,
      actorLabel: user.displayName,
      action: 'platform.auth.login',
      targetType: 'platform_user',
      targetId: String(user.id),
      targetLabel: user.username,
      metadataJson: { role: user.role },
    });

    const token = await signPlatformToken({
      scope: 'platform',
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
    });

    const res = NextResponse.json({
      ok: true,
      user: {
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        email: user.email,
        role: user.role,
      },
      redirectTo: roleRedirectPath(user.role),
    });
    res.cookies.set(buildPlatformCookie(token));
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
