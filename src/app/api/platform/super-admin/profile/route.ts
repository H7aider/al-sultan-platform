import { eq, ne, or, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers, tenantMembers } from '@/db/schema';
import { normalizeArabicIdentifier } from '@/lib/arabic';
import {
  buildPlatformCookie,
  hashPassword,
  requirePlatformAuth,
  signPlatformToken,
} from '@/lib/auth';
import { normalizeCountryCode } from '@/lib/countries';
import { normalizeNickGradient } from '@/lib/name-gradients';
import { writePlatformAuditLog } from '../../_lib/audit';
import { handleApiError, jsonError, jsonOk } from '../../_lib/http';
import { parseJsonBody } from '../../_lib/validation';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

export interface SuperAdminIdentityProfile {
  chatNickname: string;
  country: string;
  nickColor: string;
  nickGradient: string | null;
  statusBio: string;
}

export function normalizeSuperAdminProfile(
  raw: Record<string, unknown> | null | undefined,
  fallbackDisplayName: string
): SuperAdminIdentityProfile {
  const src = raw && typeof raw === 'object' ? raw : {};
  const chatNickname =
    typeof src.chatNickname === 'string' && src.chatNickname.trim().length > 0
      ? src.chatNickname.trim().slice(0, 60)
      : (fallbackDisplayName || 'حيدر ادارة المنصة').trim().slice(0, 60);
  const country = normalizeCountryCode(
    typeof src.country === 'string' ? src.country : null,
    'IQ'
  );
  const nickColor =
    typeof src.nickColor === 'string' && HEX_COLOR_RE.test(src.nickColor.trim())
      ? src.nickColor.trim()
      : '#f59e0b';
  const nickGradient = normalizeNickGradient(src.nickGradient);
  const statusBio =
    typeof src.statusBio === 'string' && src.statusBio.trim().length > 0
      ? src.statusBio.trim().slice(0, 140)
      : 'إدارة المنصة';

  return {
    chatNickname,
    country,
    nickColor,
    nickGradient,
    statusBio,
  };
}

async function syncSuperAdminAcrossAllTenants(
  userId: number,
  profile: SuperAdminIdentityProfile
): Promise<number> {
  const sysUsername = `__platform_super_${userId}`;
  const matchingRows = await db
    .select({ id: tenantMembers.id })
    .from(tenantMembers)
    .where(
      or(
        eq(tenantMembers.platformUserId, userId),
        eq(tenantMembers.usernameNormalized, sysUsername)
      )
    );

  if (matchingRows.length === 0) {
    return 0;
  }

  const nickNorm = normalizeArabicIdentifier(profile.chatNickname);
  await db
    .update(tenantMembers)
    .set({
      platformUserId: userId,
      nickname: profile.chatNickname,
      nicknameNormalized: nickNorm,
      decoratedNick: `👑 ${profile.chatNickname}`,
      country: profile.country,
      nickColor: profile.nickColor,
      nickGradient: profile.nickGradient,
      statusBio: profile.statusBio,
    })
    .where(
      or(
        eq(tenantMembers.platformUserId, userId),
        eq(tenantMembers.usernameNormalized, sysUsername)
      )
    );

  return matchingRows.length;
}

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin']);
    const [row] = await db
      .select({
        id: platformUsers.id,
        username: platformUsers.username,
        displayName: platformUsers.displayName,
        email: platformUsers.email,
        role: platformUsers.role,
        profileJson: platformUsers.profileJson,
      })
      .from(platformUsers)
      .where(eq(platformUsers.id, auth.userId))
      .limit(1);

    if (!row) {
      return jsonError(404, 'USER_NOT_FOUND', 'حساب المدير الأعلى غير موجود');
    }

    const [linkedStats] = await db
      .select({ count: sql<number>`count(*)` })
      .from(tenantMembers)
      .where(
        or(
          eq(tenantMembers.platformUserId, row.id),
          eq(tenantMembers.usernameNormalized, `__platform_super_${row.id}`)
        )
      );

    const profile = normalizeSuperAdminProfile(row.profileJson, row.displayName);

    return jsonOk({
      ok: true,
      user: {
        userId: row.id,
        username: row.username,
        displayName: row.displayName,
        email: row.email,
        role: row.role,
      },
      profile,
      linkedTenantsCount: Number(linkedStats?.count ?? 0),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin']);
    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) return bodyResult.response;
    const body = bodyResult.data;

    const [current] = await db
      .select()
      .from(platformUsers)
      .where(eq(platformUsers.id, auth.userId))
      .limit(1);

    if (!current) {
      return jsonError(404, 'USER_NOT_FOUND', 'الحساب غير موجود');
    }

    const nextDisplayName =
      typeof body.displayName === 'string' && body.displayName.trim().length > 0
        ? body.displayName.trim().slice(0, 120)
        : current.displayName;
    if (nextDisplayName.length < 2) {
      return jsonError(400, 'VALIDATION_ERROR', 'الاسم الظاهر قصير جداً');
    }

    let nextUsername = current.username;
    if (typeof body.username === 'string' && body.username.trim().length > 0) {
      const candidate = body.username.trim().toLowerCase();
      if (!USERNAME_RE.test(candidate)) {
        return jsonError(
          400,
          'VALIDATION_ERROR',
          'اسم المستخدم يجب أن يكون بين 3 و32 حرفاً إنجليزياً أو أرقاماً'
        );
      }
      if (candidate !== current.username.toLowerCase()) {
        const [dup] = await db
          .select({ id: platformUsers.id })
          .from(platformUsers)
          .where(
            eq(platformUsers.username, candidate)
          )
          .limit(1);
        if (dup && dup.id !== current.id) {
          return jsonError(409, 'USERNAME_TAKEN', 'اسم المستخدم مستخدم لحساب آخر');
        }
        nextUsername = candidate;
      }
    }

    let nextEmail = current.email;
    if (body.email !== undefined) {
      if (body.email === null || body.email === '') {
        nextEmail = null;
      } else if (typeof body.email === 'string') {
        const trimmedEmail = body.email.trim().toLowerCase().slice(0, 191);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
          return jsonError(400, 'VALIDATION_ERROR', 'صيغة البريد الإلكتروني غير صالحة');
        }
        const [dupEmail] = await db
          .select({ id: platformUsers.id })
          .from(platformUsers)
          .where(eq(platformUsers.email, trimmedEmail))
          .limit(1);
        if (dupEmail && dupEmail.id !== current.id) {
          return jsonError(409, 'EMAIL_TAKEN', 'البريد الإلكتروني مستخدم لحساب آخر');
        }
        nextEmail = trimmedEmail;
      }
    }

    let nextPasswordHash = current.passwordHash;
    let passwordChanged = false;
    if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
      if (body.newPassword.length < 8 || body.newPassword.length > 128) {
        return jsonError(
          400,
          'VALIDATION_ERROR',
          'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل'
        );
      }
      nextPasswordHash = await hashPassword(body.newPassword);
      passwordChanged = true;
    }

    const existingProfile = normalizeSuperAdminProfile(
      current.profileJson,
      nextDisplayName
    );
    const nextProfile = normalizeSuperAdminProfile(
      {
        ...existingProfile,
        chatNickname:
          body.chatNickname !== undefined ? body.chatNickname : existingProfile.chatNickname,
        country: body.country !== undefined ? body.country : existingProfile.country,
        nickColor: body.nickColor !== undefined ? body.nickColor : existingProfile.nickColor,
        nickGradient:
          body.nickGradient !== undefined ? body.nickGradient : existingProfile.nickGradient,
        statusBio: body.statusBio !== undefined ? body.statusBio : existingProfile.statusBio,
      },
      nextDisplayName
    );

    const now = new Date();
    await db
      .update(platformUsers)
      .set({
        username: nextUsername,
        displayName: nextDisplayName,
        email: nextEmail,
        passwordHash: nextPasswordHash,
        profileJson: nextProfile as unknown as Record<string, unknown>,
        updatedAt: now,
      })
      .where(eq(platformUsers.id, current.id));

    let syncedTenantsCount = 0;
    if (body.syncAllTenants === true) {
      syncedTenantsCount = await syncSuperAdminAcrossAllTenants(current.id, nextProfile);
    }

    await writePlatformAuditLog({
      tenantId: null,
      actorPlatformUserId: current.id,
      actorLabel: nextDisplayName,
      action: 'platform.super_admin.profile_update',
      targetType: 'platform_user',
      targetId: String(current.id),
      targetLabel: nextUsername,
      reason: body.syncAllTenants === true
        ? `تحديث هوية المدير الأعلى ومزامنتها على ${syncedTenantsCount} شات`
        : 'تحديث هوية المدير الأعلى',
      metadataJson: {
        passwordChanged,
        country: nextProfile.country,
        chatNickname: nextProfile.chatNickname,
        syncedTenantsCount,
      },
    });

    const token = await signPlatformToken({
      scope: 'platform',
      userId: current.id,
      username: nextUsername,
      displayName: nextDisplayName,
      role: current.role,
    });
    const cookieCfg = buildPlatformCookie(token);

    const res = jsonOk({
      ok: true,
      user: {
        userId: current.id,
        username: nextUsername,
        displayName: nextDisplayName,
        email: nextEmail,
        role: current.role,
      },
      profile: nextProfile,
      syncedTenantsCount,
      passwordChanged,
    });
    res.cookies.set(cookieCfg);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin']);
    const bodyResult = await parseJsonBody(req, { allowEmpty: true });
    if (!bodyResult.ok) return bodyResult.response;
    const body = bodyResult.data;

    if (body.action && body.action !== 'sync_all_tenants') {
      return jsonError(400, 'INVALID_ACTION', 'إجراء غير معروف');
    }

    const [current] = await db
      .select()
      .from(platformUsers)
      .where(eq(platformUsers.id, auth.userId))
      .limit(1);

    if (!current) {
      return jsonError(404, 'USER_NOT_FOUND', 'الحساب غير موجود');
    }

    const profile = normalizeSuperAdminProfile(current.profileJson, current.displayName);
    const updatedCount = await syncSuperAdminAcrossAllTenants(current.id, profile);

    await writePlatformAuditLog({
      tenantId: null,
      actorPlatformUserId: current.id,
      actorLabel: current.displayName,
      action: 'platform.super_admin.sync_all_tenants',
      targetType: 'platform_user',
      targetId: String(current.id),
      targetLabel: current.username,
      reason: `تطبيق هوية المدير الأعلى (${profile.chatNickname} • ${profile.country}) على ${updatedCount} عضوية شات`,
      metadataJson: { updatedCount, country: profile.country },
    });

    return jsonOk({
      ok: true,
      updatedCount,
      profile,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

// Keep unused import lint-clean if needed
void ne;
