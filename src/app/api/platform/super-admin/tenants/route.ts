import { and, desc, eq, like, or, type SQL } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers, tenants } from '@/db/schema';
import { requirePlatformAuth } from '@/lib/auth';
import { handleApiError, jsonError, jsonOk } from '../../_lib/http';
import { provisionTenantTransactional } from '../../_lib/provision';
import { fetchTenantMetricsMap } from '../../_lib/tenant-stats';
import {
  parseJsonBody,
  THEME_PRESETS,
  validateHexColor,
  validatePlan,
  validateRangeInt,
  validateTenantName,
  validateTenantSlug,
  validateThemePreset,
} from '../../_lib/validation';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    await requirePlatformAuth(req, ['super_admin']);

    const url = new URL(req.url);
    const search = url.searchParams.get('search')?.trim() ?? '';
    const statusParam = url.searchParams.get('status')?.trim() ?? 'all';

    const conditions: SQL[] = [];
    if (
      statusParam === 'active' ||
      statusParam === 'suspended' ||
      statusParam === 'archived'
    ) {
      conditions.push(eq(tenants.status, statusParam));
    }
    if (search.length > 0) {
      const q = `%${search}%`;
      const cond = or(like(tenants.name, q), like(tenants.slug, q));
      if (cond) conditions.push(cond);
    }

    const rows = await db
      .select({
        id: tenants.id,
        slug: tenants.slug,
        name: tenants.name,
        ownerUserId: tenants.ownerUserId,
        status: tenants.status,
        plan: tenants.plan,
        maxRooms: tenants.maxRooms,
        maxOnline: tenants.maxOnline,
        maxStorageMb: tenants.maxStorageMb,
        logoMediaId: tenants.logoMediaId,
        createdAt: tenants.createdAt,
        updatedAt: tenants.updatedAt,
        ownerUsername: platformUsers.username,
        ownerDisplayName: platformUsers.displayName,
      })
      .from(tenants)
      .leftJoin(platformUsers, eq(tenants.ownerUserId, platformUsers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(tenants.id));

    const metricsMap = await fetchTenantMetricsMap(rows.map((r) => r.id));

    const enriched = rows.map((row) => {
      const metrics = metricsMap.get(row.id) ?? {
        roomsCount: 0,
        membersCount: 0,
        onlineCount: 0,
        storageBytes: 0,
        storageMb: 0,
      };
      return {
        ...row,
        shareUrl: `/c/${row.slug}`,
        adminUrl: `/c/${row.slug}/admin`,
        ...metrics,
      };
    });

    return jsonOk({ ok: true, tenants: enriched });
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

    const nameRes = validateTenantName(body.name);
    if (!nameRes.ok) return nameRes.response;

    const slugRes = validateTenantSlug(body.slug);
    if (!slugRes.ok) return slugRes.response;

    const ownerIdRaw = body.ownerUserId;
    const ownerUserId =
      typeof ownerIdRaw === 'number' ? ownerIdRaw : Number(ownerIdRaw);
    if (!Number.isSafeInteger(ownerUserId) || ownerUserId <= 0) {
      return jsonError(400, 'VALIDATION_ERROR', 'يرجى تحديد حساب مدير الشات', {
        ownerUserId: 'required',
      });
    }

    const planRes = validatePlan(body.plan, 'royal');
    if (!planRes.ok) return planRes.response;

    const maxRoomsRes = validateRangeInt(
      body.maxRooms,
      'maxRooms',
      'الحد الأقصى للغرف',
      1,
      200,
      25
    );
    if (!maxRoomsRes.ok) return maxRoomsRes.response;

    const maxOnlineRes = validateRangeInt(
      body.maxOnline,
      'maxOnline',
      'الحد الأقصى للمتصلين',
      10,
      10000,
      500
    );
    if (!maxOnlineRes.ok) return maxOnlineRes.response;

    const maxStorageRes = validateRangeInt(
      body.maxStorageMb,
      'maxStorageMb',
      'مساحة التخزين (MB)',
      64,
      10240,
      512
    );
    if (!maxStorageRes.ok) return maxStorageRes.response;

    const themeRes = validateThemePreset(body.themePreset);
    if (!themeRes.ok) return themeRes.response;
    const themeDefaults = THEME_PRESETS[themeRes.data];

    const primaryRes = validateHexColor(
      body.primaryColor,
      'primaryColor',
      themeDefaults.primaryColor
    );
    if (!primaryRes.ok) return primaryRes.response;

    const accentRes = validateHexColor(
      body.accentColor,
      'accentColor',
      themeDefaults.accentColor
    );
    if (!accentRes.ok) return accentRes.response;

    const bgRes = validateHexColor(body.bgColor, 'bgColor', themeDefaults.bgColor);
    if (!bgRes.ok) return bgRes.response;

    const welcomeMessage =
      typeof body.welcomeMessage === 'string' && body.welcomeMessage.trim()
        ? body.welcomeMessage.trim().slice(0, 500)
        : null;

    const provisioned = await provisionTenantTransactional({
      name: nameRes.data,
      slug: slugRes.data,
      ownerUserId,
      plan: planRes.data,
      maxRooms: maxRoomsRes.data,
      maxOnline: maxOnlineRes.data,
      maxStorageMb: maxStorageRes.data,
      themePreset: themeRes.data,
      primaryColor: primaryRes.data,
      accentColor: accentRes.data,
      bgColor: bgRes.data,
      welcomeMessage,
      actor: auth,
    });

    return jsonOk(
      {
        ok: true,
        tenant: provisioned.tenant,
        shareUrl: provisioned.shareUrl,
        adminUrl: provisioned.adminUrl,
        defaultRoomId: provisioned.defaultRoomId,
        counts: provisioned.counts,
      },
      201
    );
  } catch (err) {
    return handleApiError(err);
  }
}
