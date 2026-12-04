import { and, desc, eq, gt, inArray, lt } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { memberStories, tenantMembers } from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { matchWordFilters } from '@/lib/arabic';
import { fetchTenantMedia } from '@/lib/media';
import { hasPermission } from '@/lib/permissions';
import {
  getRouteParams,
  resolveMemberEffectiveRank,
} from '@/components/chat/server/chat-helpers';
import type { StoryDTO } from '@/components/chat/types';

const ALLOWED_GRADIENTS = new Set([
  'from-amber-600 to-rose-700',
  'from-indigo-600 to-purple-800',
  'from-emerald-600 to-teal-800',
  'from-pink-600 to-fuchsia-800',
  'from-sky-600 to-blue-900',
  'from-slate-800 to-zinc-950',
]);

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const now = new Date();
    // Clean expired stories lazily
    await db
      .delete(memberStories)
      .where(
        and(eq(memberStories.tenantId, tenant.id), lt(memberStories.expiresAt, now))
      );

    const rows = await db
      .select()
      .from(memberStories)
      .where(
        and(eq(memberStories.tenantId, tenant.id), gt(memberStories.expiresAt, now))
      )
      .orderBy(desc(memberStories.id))
      .limit(40);

    if (rows.length === 0) {
      return NextResponse.json({ stories: [] });
    }

    const authorIds = Array.from(new Set(rows.map((r) => r.memberId)));
    const [membersRows, ranksList] = await Promise.all([
      db
        .select()
        .from(tenantMembers)
        .where(
          and(
            eq(tenantMembers.tenantId, tenant.id),
            inArray(tenantMembers.id, authorIds)
          )
        ),
      scope.listRanks(),
    ]);

    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));
    const memberMap = new Map(membersRows.map((m) => [m.id, m]));
    const canDeleteAny =
      authCtx.platformRole === 'super_admin' ||
      hasPermission(authCtx, 'MANAGE_WALL') ||
      hasPermission(authCtx, 'DELETE_MESSAGES');

    const stories: StoryDTO[] = rows.map((s) => {
      const author = memberMap.get(s.memberId);
      const eff = author
        ? resolveMemberEffectiveRank(author, ranksMap, null)
        : {
            rankNameAr: 'عضو',
            rankColor: '#38bdf8',
            rankBannerMediaId: null,
          };
      const views = Array.isArray(s.viewsJson) ? s.viewsJson : [];
      return {
        id: s.id,
        memberId: s.memberId,
        memberNick: author ? author.decoratedNick ?? author.nickname : `عضو #${s.memberId}`,
        memberAvatarMediaId: author?.avatarMediaId ?? null,
        memberBannerMediaId: author?.nameBannerMediaId ?? eff.rankBannerMediaId ?? null,
        memberRankNameAr: eff.rankNameAr,
        memberRankColor: eff.rankColor,
        caption: s.caption,
        mediaId: s.mediaId,
        bgGradient: s.bgGradient,
        viewsCount: views.length,
        viewedByMe: views.includes(authCtx.memberId),
        canDelete: s.memberId === authCtx.memberId || canDeleteAny,
        expiresAt: s.expiresAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
      };
    });

    return NextResponse.json({ stories });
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

    if (!hasPermission(authCtx, 'POST_STORY')) {
      return NextResponse.json(
        {
          error: 'نشر الستوري / القصة متاح فقط للرتب الحاصلة على صلاحية نشر الستوري',
          code: 'STORY_PERMISSION_REQUIRED',
        },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      caption?: string;
      mediaId?: string | null;
      bgGradient?: string;
    };

    const rawCaption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 280) : '';
    let verifiedMediaId: string | null = null;
    if (typeof body.mediaId === 'string' && body.mediaId.trim()) {
      const media = await fetchTenantMedia(scope, body.mediaId.trim());
      if (!media) {
        return NextResponse.json(
          { error: 'الصورة غير موجودة في هذا الشات', code: 'MEDIA_NOT_FOUND' },
          { status: 404 }
        );
      }
      verifiedMediaId = media.id;
    }

    if (!rawCaption && !verifiedMediaId) {
      return NextResponse.json(
        { error: 'يرجى كتابة نص القصة أو إرفاق صورة', code: 'EMPTY_STORY' },
        { status: 400 }
      );
    }

    let finalCaption = rawCaption;
    if (rawCaption) {
      const filters = await scope.listWordFilters(true);
      const wf = matchWordFilters(rawCaption, filters);
      if (wf.blocked && authCtx.platformRole !== 'super_admin') {
        return NextResponse.json(
          { error: 'نص القصة يحتوي على كلمات غير مسموح بها', code: 'WORD_FILTER_BLOCKED' },
          { status: 400 }
        );
      }
      finalCaption = wf.sanitizedText;
    }

    const bgGradient =
      typeof body.bgGradient === 'string' && ALLOWED_GRADIENTS.has(body.bgGradient)
        ? body.bgGradient
        : 'from-amber-600 to-rose-700';

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const [res] = await db.insert(memberStories).values({
      tenantId: tenant.id,
      memberId: authCtx.memberId,
      caption: finalCaption,
      mediaId: verifiedMediaId,
      bgGradient,
      viewsJson: [authCtx.memberId],
      expiresAt,
      createdAt: now,
    });

    return NextResponse.json(
      { ok: true, id: Number(res.insertId), expiresAt: expiresAt.toISOString() },
      { status: 201 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const body = (await req.json().catch(() => ({}))) as { storyId?: number };
    const storyId = Number(body.storyId || 0);
    if (!Number.isSafeInteger(storyId) || storyId <= 0) {
      return NextResponse.json({ error: 'معرف القصة غير صالح' }, { status: 400 });
    }

    const [story] = await db
      .select()
      .from(memberStories)
      .where(and(eq(memberStories.tenantId, tenant.id), eq(memberStories.id, storyId)))
      .limit(1);
    if (!story) {
      return NextResponse.json({ error: 'القصة غير موجودة' }, { status: 404 });
    }

    const views = Array.isArray(story.viewsJson) ? [...story.viewsJson] : [];
    if (!views.includes(authCtx.memberId)) {
      views.push(authCtx.memberId);
      await db
        .update(memberStories)
        .set({ viewsJson: views })
        .where(and(eq(memberStories.tenantId, tenant.id), eq(memberStories.id, storyId)));
    }

    return NextResponse.json({ ok: true, viewsCount: views.length });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { tenant } = authCtx;

    const url = new URL(req.url);
    const storyId = Number(url.searchParams.get('id') || 0);
    if (!Number.isSafeInteger(storyId) || storyId <= 0) {
      return NextResponse.json({ error: 'معرف القصة غير صالح' }, { status: 400 });
    }

    const [story] = await db
      .select()
      .from(memberStories)
      .where(and(eq(memberStories.tenantId, tenant.id), eq(memberStories.id, storyId)))
      .limit(1);
    if (!story) {
      return NextResponse.json({ error: 'القصة غير موجودة' }, { status: 404 });
    }

    const canDelete =
      story.memberId === authCtx.memberId ||
      authCtx.platformRole === 'super_admin' ||
      hasPermission(authCtx, 'MANAGE_WALL') ||
      hasPermission(authCtx, 'DELETE_MESSAGES');
    if (!canDelete) {
      return NextResponse.json({ error: 'لا تملك صلاحية حذف هذه القصة' }, { status: 403 });
    }

    await db
      .delete(memberStories)
      .where(and(eq(memberStories.tenantId, tenant.id), eq(memberStories.id, storyId)));

    return NextResponse.json({ ok: true, deletedId: storyId });
  } catch (err) {
    return authErrorResponse(err);
  }
}
