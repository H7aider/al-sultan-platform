import { and, eq, ne } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers, tenants } from '@/db/schema';
import { hashPassword, requirePlatformAuth } from '@/lib/auth';
import { writePlatformAuditLog } from '../../../_lib/audit';
import { handleApiError, jsonError, jsonOk } from '../../../_lib/http';
import {
  parseJsonBody,
  parsePositiveIntId,
  validateDisplayName,
  validateEmail,
  validatePassword,
} from '../../../_lib/validation';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req, ['super_admin']);
    const { id: rawId } = await context.params;
    const targetId = parsePositiveIntId(rawId);
    if (!targetId) {
      return jsonError(400, 'INVALID_USER_ID', 'معرف المستخدم غير صالح');
    }

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) return bodyResult.response;
    const body = bodyResult.data;

    const [existing] = await db
      .select()
      .from(platformUsers)
      .where(eq(platformUsers.id, targetId))
      .limit(1);

    if (!existing) {
      return jsonError(404, 'NOT_FOUND', 'المستخدم غير موجود');
    }

    // Strictly validate boolean type for isActive BEFORE self-deactivation guard
    if (body.isActive !== undefined && typeof body.isActive !== 'boolean') {
      return jsonError(
        400,
        'VALIDATION_ERROR',
        'قيمة حالة الحساب (isActive) يجب أن تكون منطقية (true أو false)',
        { isActive: 'invalid_type' }
      );
    }

    // Prevent self-deactivation of the calling super_admin
    if (targetId === auth.userId && body.isActive === false) {
      return jsonError(
        403,
        'SELF_DEACTIVATION_FORBIDDEN',
        'لا يمكنك تعطيل حسابك الشخصي أثناء تسجيل الدخول'
      );
    }

    if (
      targetId === auth.userId &&
      body.role !== undefined &&
      body.role !== 'super_admin'
    ) {
      return jsonError(
        403,
        'SELF_DEMOTION_FORBIDDEN',
        'لا يمكنك تخفيض رتبة حسابك الشخصي'
      );
    }

    const patch: Partial<typeof platformUsers.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.displayName !== undefined) {
      const res = validateDisplayName(body.displayName);
      if (!res.ok) return res.response;
      patch.displayName = res.data;
    }

    if (body.email !== undefined) {
      const res = validateEmail(body.email);
      if (!res.ok) return res.response;
      if (res.data !== null) {
        const [dup] = await db
          .select({ id: platformUsers.id })
          .from(platformUsers)
          .where(
            and(
              eq(platformUsers.email, res.data),
              ne(platformUsers.id, targetId)
            )
          )
          .limit(1);
        if (dup) {
          return jsonError(409, 'CONFLICT', 'البريد الإلكتروني مسجل لحساب آخر');
        }
      }
      patch.email = res.data;
    }

    if (body.role !== undefined) {
      if (
        body.role !== 'support' &&
        body.role !== 'owner' &&
        !(existing.role === 'super_admin' && body.role === 'super_admin')
      ) {
        return jsonError(
          400,
          'VALIDATION_ERROR',
          'الدور المسموح به هو support أو owner فقط'
        );
      }

      if (existing.role === 'owner' && body.role === 'support') {
        const [ownedActiveTenant] = await db
          .select({ id: tenants.id })
          .from(tenants)
          .where(
            and(
              eq(tenants.ownerUserId, targetId),
              ne(tenants.status, 'archived')
            )
          )
          .limit(1);

        if (ownedActiveTenant) {
          return jsonError(
            409,
            'OWNER_HAS_ACTIVE_TENANTS',
            'لا يمكن تغيير دور المالك إلى دعم فني قبل نقل ملكية شاتاته النشطة'
          );
        }
      }

      patch.role = body.role;
    }

    if (body.isActive !== undefined) {
      patch.isActive = body.isActive;
    }

    if (typeof body.password === 'string' && body.password.length > 0) {
      const pwRes = validatePassword(body.password, { minLength: 8 });
      if (!pwRes.ok) return pwRes.response;
      patch.passwordHash = await hashPassword(pwRes.data);
    }

    await db
      .update(platformUsers)
      .set(patch)
      .where(eq(platformUsers.id, targetId));

    await writePlatformAuditLog({
      tenantId: null,
      actorPlatformUserId: auth.userId,
      actorLabel: auth.displayName,
      action: 'platform.user.update',
      targetType: 'platform_user',
      targetId: String(targetId),
      targetLabel: existing.username,
      metadataJson: {
        updatedFields: Object.keys(patch).filter(
          (k) => k !== 'updatedAt' && k !== 'passwordHash'
        ),
        passwordReset: Boolean(patch.passwordHash),
      },
    });

    const [updated] = await db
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
      .where(eq(platformUsers.id, targetId))
      .limit(1);

    return jsonOk({ ok: true, user: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
