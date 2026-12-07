import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { rooms } from '@/db/schema';
import { authErrorResponse, hashPassword, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

/**
 * In-chat room update endpoint:
 * - Allowed for anyone with `MANAGE_ROOMS` (all rooms, full Room Manager fields)
 * - Allowed for the creator of a temporary room (`room.isTemporary && room.createdByMemberId === authCtx.memberId`)
 */
export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const roomId = Number(id);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) {
      return NextResponse.json({ error: 'معرف الغرفة غير صالح' }, { status: 400 });
    }

    const existing = await scope.getRoomById(roomId);
    if (!existing) {
      return NextResponse.json({ error: 'الغرفة غير موجودة' }, { status: 404 });
    }

    const isManager =
      authCtx.platformRole === 'super_admin' ||
      hasPermission(authCtx, 'MANAGE_ROOMS');
    const canSlowMode = isManager || hasPermission(authCtx, 'FREEZE_ROOM');
    const isTempCreator =
      existing.isTemporary &&
      existing.createdByMemberId !== null &&
      existing.createdByMemberId === authCtx.memberId;

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const bodyKeys = Object.keys(body);
    const isSlowModeOnly =
      bodyKeys.length > 0 && bodyKeys.every((k) => k === 'slowModeSeconds');

    if (!isManager && !isTempCreator && !(isSlowModeOnly && canSlowMode)) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية تعديل هذه الغرفة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const patch: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = String(body.name).replace(/<[^>]*>/g, '').trim();
      if (name.length < 2 || name.length > 80) {
        return NextResponse.json(
          { error: 'يجب أن يكون اسم الغرفة بين حرفين و80 حرفاً' },
          { status: 400 }
        );
      }
      patch.name = name;
    }

    if (body.description !== undefined) {
      patch.description =
        body.description === null
          ? null
          : String(body.description).replace(/<[^>]*>/g, '').trim().slice(0, 255) || null;
    }

    if (body.welcomeMessage !== undefined) {
      patch.welcomeMessage =
        body.welcomeMessage === null
          ? null
          : String(body.welcomeMessage).replace(/<[^>]*>/g, '').trim().slice(0, 1000) || null;
    }

    if (typeof body.password === 'string') {
      const trimmed = body.password.trim();
      if (trimmed.length > 0) {
        patch.passwordHash = await hashPassword(trimmed);
        patch.isPasswordProtected = true;
      } else if (body.clearPassword === true) {
        patch.passwordHash = null;
        patch.isPasswordProtected = false;
      }
    } else if (body.clearPassword === true || body.isPasswordProtected === false) {
      patch.passwordHash = null;
      patch.isPasswordProtected = false;
    }

    if (body.minLikes !== undefined) {
      const ml = Number(body.minLikes);
      if (!Number.isFinite(ml) || ml < 0 || ml > 100_000) {
        return NextResponse.json({ error: 'حد اللايكات غير صالح' }, { status: 400 });
      }
      patch.minLikes = Math.trunc(ml);
    }

    if (body.maxUsers !== undefined) {
      const mu = Number(body.maxUsers);
      if (!Number.isFinite(mu) || mu < 2 || mu > 500) {
        return NextResponse.json({ error: 'أقصى عدد أعضاء يجب أن يكون بين 2 و 500' }, { status: 400 });
      }
      patch.maxUsers = Math.trunc(mu);
    }

    if (body.micMinLikes !== undefined) {
      const mml = Number(body.micMinLikes);
      if (!Number.isFinite(mml) || mml < 0 || mml > 100_000) {
        return NextResponse.json({ error: 'حد لايكات المايك غير صالح' }, { status: 400 });
      }
      patch.micMinLikes = Math.trunc(mml);
    }

    if (typeof body.voiceEnabled === 'boolean') {
      patch.voiceEnabled = body.voiceEnabled;
    }

    if (body.maxMics !== undefined) {
      const mm = Number(body.maxMics);
      if (!Number.isFinite(mm) || mm < 0 || mm > 10) {
        return NextResponse.json({ error: 'عدد المايكات يجب أن يكون بين 0 و 10' }, { status: 400 });
      }
      patch.maxMics = Math.trunc(mm);
    }

    if (typeof body.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(body.color.trim())) {
      patch.color = body.color.trim();
    }

    if (canSlowMode && body.slowModeSeconds !== undefined) {
      const sm = Math.trunc(Number(body.slowModeSeconds));
      if (!Number.isFinite(sm) || sm < 0 || sm > 120) {
        return NextResponse.json(
          { error: 'الوضع البطيء يجب أن يكون بين 0 و 120 ثانية' },
          { status: 400 }
        );
      }
      patch.slowModeSeconds = sm;
    }

    if (isManager) {
      if (typeof body.isFrozen === 'boolean') patch.isFrozen = body.isFrozen;
      if (typeof body.isTemporary === 'boolean' && !existing.isDefault) {
        patch.isTemporary = body.isTemporary;
      }
      if (body.isDefault === true) {
        await db
          .update(rooms)
          .set({ isDefault: false })
          .where(eq(rooms.tenantId, tenant.id));
        patch.isDefault = true;
        await scope.updateSettings({ defaultRoomId: roomId });
      }
    }

    const updated = await scope.updateRoom(roomId, patch);
    if (!updated) {
      return NextResponse.json({ error: 'تعذر تحديث الغرفة' }, { status: 500 });
    }

    if (
      patch.slowModeSeconds !== undefined &&
      patch.slowModeSeconds !== existing.slowModeSeconds
    ) {
      const sec = Number(patch.slowModeSeconds);
      await scope.insertMessage({
        roomId,
        senderMemberId: authCtx.memberId,
        senderNickSnapshot: authCtx.decoratedNick,
        kind: 'system',
        content:
          sec > 0
            ? `🐢 تم تفعيل الوضع البطيء (${sec} ثوانٍ بين الرسائل) بواسطة ${authCtx.decoratedNick}`
            : `⚡ تم إيقاف الوضع البطيء في الغرفة بواسطة ${authCtx.decoratedNick}`,
      });
    }

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'chat_update_room',
      targetType: 'room',
      targetId: String(roomId),
      targetLabel: updated.name,
      metadataJson: { fields: Object.keys(patch) },
    });

    return NextResponse.json({
      ok: true,
      room: {
        id: updated.id,
        name: updated.name,
        description: updated.description,
        welcomeMessage: updated.welcomeMessage,
        isPasswordProtected: updated.isPasswordProtected,
        minLikes: updated.minLikes,
        maxUsers: updated.maxUsers,
        voiceEnabled: updated.voiceEnabled,
        maxMics: Math.max(0, Math.min(10, Number(updated.maxMics ?? 5))),
        micMinLikes: updated.micMinLikes,
        isTemporary: updated.isTemporary,
        isFrozen: updated.isFrozen,
        slowModeSeconds: Number(updated.slowModeSeconds ?? 0),
        isDefault: updated.isDefault,
        iconMediaId: updated.iconMediaId,
        color: updated.color,
        createdByMemberId: updated.createdByMemberId,
        lastActivityAt: updated.lastActivityAt.toISOString(),
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    const { slug, id } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const roomId = Number(id);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) {
      return NextResponse.json({ error: 'معرف الغرفة غير صالح' }, { status: 400 });
    }

    const existing = await scope.getRoomById(roomId);
    if (!existing) {
      return NextResponse.json({ error: 'الغرفة غير موجودة' }, { status: 404 });
    }
    if (existing.isDefault) {
      return NextResponse.json({ error: 'لا يمكن حذف الغرفة الافتراضية' }, { status: 400 });
    }

    const isManager =
      authCtx.platformRole === 'super_admin' ||
      hasPermission(authCtx, 'MANAGE_ROOMS');
    const isTempCreator =
      existing.isTemporary &&
      existing.createdByMemberId !== null &&
      existing.createdByMemberId === authCtx.memberId;

    if (!isManager && !isTempCreator) {
      return NextResponse.json({ error: 'لا تملك صلاحية حذف هذه الغرفة' }, { status: 403 });
    }

    await scope.deleteRoom(roomId);
    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: 'chat_delete_room',
      targetType: 'room',
      targetId: String(roomId),
      targetLabel: existing.name,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
