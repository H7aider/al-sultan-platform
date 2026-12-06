import { NextResponse } from 'next/server';
import {
  authErrorResponse,
  hashPassword,
  requireTenantAuth,
} from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import {
  checkTenantRoomCapacity,
  getRouteParams,
  getSanitizedRoomsWithCounts,
} from '@/components/chat/server/chat-helpers';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    await authCtx.scope.cleanupEmptyTempRooms();
    const rooms = await getSanitizedRoomsWithCounts(authCtx.scope);
    return NextResponse.json({ rooms });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const body = (await req.json().catch(() => ({}))) as {
      name?: string;
      description?: string | null;
      welcomeMessage?: string | null;
      password?: string | null;
      minLikes?: number;
      maxUsers?: number;
      voiceEnabled?: boolean;
      maxMics?: number;
      micMinLikes?: number;
      isTemporary?: boolean;
      color?: string;
    };

    const isTemporary = body.isTemporary !== undefined ? Boolean(body.isTemporary) : true;
    const canCreate = isTemporary
      ? hasPermission(authCtx, 'CREATE_TEMP_ROOM') ||
        hasPermission(authCtx, 'MANAGE_ROOMS')
      : hasPermission(authCtx, 'MANAGE_ROOMS');

    if (!canCreate) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية إنشاء غرف جديدة', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 80) {
      return NextResponse.json(
        { error: 'يجب أن يكون اسم الغرفة بين حرفين و80 حرفاً', code: 'INVALID_ROOM_NAME' },
        { status: 400 }
      );
    }

    await scope.cleanupEmptyTempRooms();
    const roomCount = await checkTenantRoomCapacity(tenant.id);
    if (roomCount >= tenant.maxRooms) {
      return NextResponse.json(
        { error: 'تم الوصول إلى الحد الأقصى لعدد الغرف المسموح بها', code: 'MAX_ROOMS_REACHED' },
        { status: 403 }
      );
    }

    const rawPassword = typeof body.password === 'string' ? body.password.trim() : '';
    const passwordHash = rawPassword.length > 0 ? await hashPassword(rawPassword) : null;
    const minLikes = Math.max(0, Math.min(100_000, Number(body.minLikes ?? 0) || 0));
    const maxUsers = Math.max(2, Math.min(500, Number(body.maxUsers ?? 50) || 50));
    const maxMics =
      body.maxMics !== undefined
        ? Math.max(0, Math.min(10, Math.trunc(Number(body.maxMics) || 0)))
        : 5;
    const micMinLikes = Math.max(0, Math.min(100_000, Number(body.micMinLikes ?? 0) || 0));
    const color =
      typeof body.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(body.color.trim())
        ? body.color.trim()
        : '#d97706';

    const created = await scope.createRoom({
      name,
      description: body.description?.trim().slice(0, 255) || null,
      welcomeMessage: body.welcomeMessage?.trim().slice(0, 500) || null,
      passwordHash,
      isPasswordProtected: Boolean(passwordHash),
      minLikes,
      maxUsers,
      voiceEnabled: body.voiceEnabled ?? true,
      maxMics,
      micMinLikes,
      isTemporary,
      isDefault: false,
      color,
      createdByMemberId: authCtx.memberId,
    });

    if (!created) {
      return NextResponse.json(
        { error: 'تعذر إنشاء الغرفة', code: 'CREATE_FAILED' },
        { status: 500 }
      );
    }

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: isTemporary ? 'create_temp_room' : 'create_room',
      targetType: 'room',
      targetId: String(created.id),
      targetLabel: created.name,
      metadataJson: { isTemporary, isPasswordProtected: created.isPasswordProtected },
    });

    return NextResponse.json(
      {
        room: {
          id: created.id,
          name: created.name,
          description: created.description,
          welcomeMessage: created.welcomeMessage,
          isPasswordProtected: created.isPasswordProtected,
          minLikes: created.minLikes,
          maxUsers: created.maxUsers,
          voiceEnabled: created.voiceEnabled,
          micMinLikes: created.micMinLikes,
          isTemporary: created.isTemporary,
          isFrozen: created.isFrozen,
          isDefault: created.isDefault,
          iconMediaId: created.iconMediaId,
          color: created.color,
          createdByMemberId: created.createdByMemberId,
          onlineCount: 0,
          lastActivityAt: created.lastActivityAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
