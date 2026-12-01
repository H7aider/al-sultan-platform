import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { platformUsers } from '@/db/schema';
import { requirePlatformAuth } from '@/lib/auth';
import { handleApiError, jsonOk } from '../../_lib/http';

export async function GET(req: Request): Promise<NextResponse> {
  try {
    const auth = await requirePlatformAuth(req);
    const [userRow] = await db
      .select({
        id: platformUsers.id,
        username: platformUsers.username,
        displayName: platformUsers.displayName,
        email: platformUsers.email,
        role: platformUsers.role,
        isActive: platformUsers.isActive,
        lastLoginAt: platformUsers.lastLoginAt,
        createdAt: platformUsers.createdAt,
      })
      .from(platformUsers)
      .where(eq(platformUsers.id, auth.userId))
      .limit(1);

    return jsonOk({
      ok: true,
      user: {
        userId: auth.userId,
        username: auth.username,
        displayName: auth.displayName,
        role: auth.role,
        email: userRow?.email ?? null,
        isActive: userRow?.isActive ?? true,
        lastLoginAt: userRow?.lastLoginAt ?? null,
        createdAt: userRow?.createdAt ?? null,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
