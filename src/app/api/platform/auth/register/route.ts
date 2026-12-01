import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers } from '@/db/schema';
import {
  buildPlatformCookie,
  hashPassword,
  signPlatformToken,
} from '@/lib/auth';
import { writePlatformAuditLog } from '../../_lib/audit';
import { handleApiError, jsonError } from '../../_lib/http';
import {
  parseJsonBody,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../../_lib/validation';

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) return bodyResult.response;
    const body = bodyResult.data;

    // Public registration strictly forces role: 'owner' — reject privilege escalation attempts
    if (body.role !== undefined && body.role !== 'owner') {
      return jsonError(
        403,
        'FORBIDDEN_ROLE',
        'التسجيل العام متاح لحسابات مدراء الشاتات (owner) فقط'
      );
    }

    const usernameRes = validateUsername(body.username);
    if (!usernameRes.ok) return usernameRes.response;

    const displayNameRes = validateDisplayName(body.displayName);
    if (!displayNameRes.ok) return displayNameRes.response;

    const emailRes = validateEmail(body.email);
    if (!emailRes.ok) return emailRes.response;

    const passwordRes = validatePassword(body.password, { minLength: 8 });
    if (!passwordRes.ok) return passwordRes.response;

    const [dupUsername] = await db
      .select({ id: platformUsers.id })
      .from(platformUsers)
      .where(eq(platformUsers.username, usernameRes.data))
      .limit(1);

    if (dupUsername) {
      return jsonError(409, 'CONFLICT', 'اسم المستخدم مسجل مسبقاً');
    }

    if (emailRes.data !== null) {
      const [dupEmail] = await db
        .select({ id: platformUsers.id })
        .from(platformUsers)
        .where(eq(platformUsers.email, emailRes.data))
        .limit(1);

      if (dupEmail) {
        return jsonError(409, 'CONFLICT', 'البريد الإلكتروني مسجل مسبقاً');
      }
    }

    const passwordHash = await hashPassword(passwordRes.data);
    const now = new Date();

    const [insertRes] = await db.insert(platformUsers).values({
      username: usernameRes.data,
      displayName: displayNameRes.data,
      email: emailRes.data, // strictly null when omitted/empty
      passwordHash,
      role: 'owner', // unconditionally forced
      isActive: true,
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const userId = Number(insertRes.insertId);

    await writePlatformAuditLog({
      tenantId: null,
      actorPlatformUserId: userId,
      actorLabel: displayNameRes.data,
      action: 'platform.auth.register',
      targetType: 'platform_user',
      targetId: String(userId),
      targetLabel: usernameRes.data,
      metadataJson: { role: 'owner' },
    });

    const token = await signPlatformToken({
      scope: 'platform',
      userId,
      username: usernameRes.data,
      displayName: displayNameRes.data,
      role: 'owner',
    });

    const res = NextResponse.json(
      {
        ok: true,
        user: {
          userId,
          username: usernameRes.data,
          displayName: displayNameRes.data,
          email: emailRes.data,
          role: 'owner' as const,
        },
        redirectTo: '/platform/owner',
      },
      { status: 201 }
    );
    res.cookies.set(buildPlatformCookie(token));
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
