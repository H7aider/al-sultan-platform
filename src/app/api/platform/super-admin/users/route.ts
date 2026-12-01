import { and, desc, eq, like, or, sql, type SQL } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers, tenants } from '@/db/schema';
import { hashPassword, requirePlatformAuth } from '@/lib/auth';
import { writePlatformAuditLog } from '../../_lib/audit';
import { handleApiError, jsonError, jsonOk } from '../../_lib/http';
import {
  parseJsonBody,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../../_lib/validation';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    await requirePlatformAuth(req, ['super_admin']);

    const url = new URL(req.url);
    const roleParam = url.searchParams.get('role')?.trim() ?? 'all';
    const search = url.searchParams.get('search')?.trim() ?? '';

    const conditions: SQL[] = [];
    if (
      roleParam === 'super_admin' ||
      roleParam === 'support' ||
      roleParam === 'owner'
    ) {
      conditions.push(eq(platformUsers.role, roleParam));
    }
    if (search.length > 0) {
      const q = `%${search}%`;
      const cond = or(
        like(platformUsers.username, q),
        like(platformUsers.displayName, q),
        like(platformUsers.email, q)
      );
      if (cond) conditions.push(cond);
    }

    const [users, tenantCounts] = await Promise.all([
      db
        .select({
          id: platformUsers.id,
          username: platformUsers.username,
          displayName: platformUsers.displayName,
          email: platformUsers.email,
          role: platformUsers.role,
          isActive: platformUsers.isActive,
          lastLoginAt: platformUsers.lastLoginAt,
          createdAt: platformUsers.createdAt,
          updatedAt: platformUsers.updatedAt,
        })
        .from(platformUsers)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(platformUsers.id)),
      db
        .select({
          ownerUserId: tenants.ownerUserId,
          cnt: sql<number>`COUNT(*)`,
        })
        .from(tenants)
        .groupBy(tenants.ownerUserId),
    ]);

    const countMap = new Map<number, number>();
    for (const row of tenantCounts) {
      countMap.set(row.ownerUserId, Number(row.cnt) || 0);
    }

    return jsonOk({
      ok: true,
      users: users.map((u) => ({
        ...u,
        tenantsCount: countMap.get(u.id) ?? 0,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin']);

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) return bodyResult.response;
    const body = bodyResult.data;

    const usernameRes = validateUsername(body.username);
    if (!usernameRes.ok) return usernameRes.response;

    const displayNameRes = validateDisplayName(body.displayName);
    if (!displayNameRes.ok) return displayNameRes.response;

    const emailRes = validateEmail(body.email);
    if (!emailRes.ok) return emailRes.response;

    const passwordRes = validatePassword(body.password, { minLength: 8 });
    if (!passwordRes.ok) return passwordRes.response;

    const roleRaw = body.role;
    if (roleRaw !== 'support' && roleRaw !== 'owner') {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'يمكن إنشاء حسابات دعم فني (support) أو مدير شات (owner) فقط',
        { role: 'invalid_value' }
      );
    }

    if (body.isActive !== undefined && typeof body.isActive !== 'boolean') {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'قيمة حالة الحساب (isActive) يجب أن تكون منطقية (true أو false)',
        { isActive: 'invalid_type' }
      );
    }

    const [dupUser] = await db
      .select({ id: platformUsers.id })
      .from(platformUsers)
      .where(eq(platformUsers.username, usernameRes.data))
      .limit(1);

    if (dupUser) {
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
      email: emailRes.data,
      passwordHash,
      role: roleRaw,
      isActive: body.isActive === undefined ? true : body.isActive,
      createdAt: now,
      updatedAt: now,
    });

    const createdId = Number(insertRes.insertId);

    await writePlatformAuditLog({
      tenantId: null,
      actorPlatformUserId: auth.userId,
      actorLabel: auth.displayName,
      action: 'platform.user.create',
      targetType: 'platform_user',
      targetId: String(createdId),
      targetLabel: usernameRes.data,
      metadataJson: { role: roleRaw },
    });

    const [createdUser] = await db
      .select({
        id: platformUsers.id,
        username: platformUsers.username,
        displayName: platformUsers.displayName,
        email: platformUsers.email,
        role: platformUsers.role,
        isActive: platformUsers.isActive,
        lastLoginAt: platformUsers.lastLoginAt,
        createdAt: platformUsers.createdAt,
        updatedAt: platformUsers.updatedAt,
      })
      .from(platformUsers)
      .where(eq(platformUsers.id, createdId))
      .limit(1);

    return jsonOk({ ok: true, user: { ...createdUser, tenantsCount: 0 } }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
