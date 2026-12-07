import { NextResponse } from 'next/server';
import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import {
  memberMomentBlocks,
  memberMomentComments,
  memberMomentLikes,
  memberMoments,
  tenantMembers,
  wallPosts,
} from '@/db/schema';
import { matchWordFilters } from '@/lib/arabic';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { checkLikeRequirement } from '@/lib/like-gates';
import { fetchTenantMedia } from '@/lib/media';
import { hasPermission } from '@/lib/permissions';
import { getRouteParams } from '@/components/chat/server/chat-helpers';
import { resolveSocialAuthorsMap } from '@/components/social/server/social-helpers';
import type {
  BlockedMomentViewerDTO,
  MemberGalleryItemDTO,
  MemberMomentCommentDTO,
  MemberMomentDTO,
} from '@/components/chat/types';

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId: rawMemberId } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const targetMemberId = Number(rawMemberId);
    if (!Number.isSafeInteger(targetMemberId) || targetMemberId <= 0) {
      return NextResponse.json({ error: 'معرف العضو غير صالح' }, { status: 400 });
    }

    const isSelf = authCtx.memberId === targetMemberId;
    const isStaffBypass =
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 100 ||
      hasPermission(authCtx, 'ADMIN_PANEL');

    // Check if owner of these moments blocked this viewer
    if (!isSelf && !isStaffBypass) {
      const [blockedRow] = await db
        .select({ id: memberMomentBlocks.id })
        .from(memberMomentBlocks)
        .where(
          and(
            eq(memberMomentBlocks.tenantId, tenant.id),
            eq(memberMomentBlocks.ownerMemberId, targetMemberId),
            eq(memberMomentBlocks.blockedMemberId, authCtx.memberId)
          )
        )
        .limit(1);
      if (blockedRow) {
        return NextResponse.json({
          isBlockedViewer: true,
          moments: [],
          gallery: [],
          blockedUsers: [],
          canPost: false,
          lockReason: null,
        });
      }
    }

    const [momentRows, wallMediaRows, viewerMember, settings] = await Promise.all([
      db
        .select()
        .from(memberMoments)
        .where(
          and(
            eq(memberMoments.tenantId, tenant.id),
            eq(memberMoments.authorMemberId, targetMemberId)
          )
        )
        .orderBy(desc(memberMoments.id))
        .limit(40),
      db
        .select({
          id: wallPosts.id,
          mediaId: wallPosts.mediaId,
          content: wallPosts.content,
          createdAt: wallPosts.createdAt,
        })
        .from(wallPosts)
        .where(
          and(
            eq(wallPosts.tenantId, tenant.id),
            eq(wallPosts.authorMemberId, targetMemberId),
            eq(wallPosts.isDeleted, false),
            isNotNull(wallPosts.mediaId)
          )
        )
        .orderBy(desc(wallPosts.id))
        .limit(40),
      isSelf ? scope.getMemberById(authCtx.memberId) : Promise.resolve(null),
      isSelf ? scope.getSettings() : Promise.resolve(null),
    ]);

    const momentIds = momentRows.map((m) => m.id);
    const [myLikesRows, commentRows, blockRows] = await Promise.all([
      momentIds.length > 0
        ? db
            .select({ momentId: memberMomentLikes.momentId })
            .from(memberMomentLikes)
            .where(
              and(
                eq(memberMomentLikes.tenantId, tenant.id),
                eq(memberMomentLikes.memberId, authCtx.memberId),
                inArray(memberMomentLikes.momentId, momentIds)
              )
            )
        : Promise.resolve([]),
      momentIds.length > 0
        ? db
            .select()
            .from(memberMomentComments)
            .where(
              and(
                eq(memberMomentComments.tenantId, tenant.id),
                inArray(memberMomentComments.momentId, momentIds)
              )
            )
            .orderBy(asc(memberMomentComments.id))
            .limit(300)
        : Promise.resolve([]),
      isSelf
        ? db
            .select()
            .from(memberMomentBlocks)
            .where(
              and(
                eq(memberMomentBlocks.tenantId, tenant.id),
                eq(memberMomentBlocks.ownerMemberId, targetMemberId)
              )
            )
            .orderBy(desc(memberMomentBlocks.id))
            .limit(100)
        : Promise.resolve([]),
    ]);

    const likedSet = new Set(myLikesRows.map((l) => l.momentId));
    const authorIdsToResolve = Array.from(
      new Set([
        ...commentRows.map((c) => c.authorMemberId),
        ...blockRows.map((b) => b.blockedMemberId),
      ])
    );
    const authorsMap = await resolveSocialAuthorsMap(tenant.id, authorIdsToResolve);

    const canModerate =
      authCtx.platformRole === 'super_admin' ||
      authCtx.rankWeight >= 50 ||
      hasPermission(authCtx, 'DELETE_MESSAGES');

    const commentsByMoment = new Map<number, MemberMomentCommentDTO[]>();
    for (const c of commentRows) {
      const author = authorsMap.get(c.authorMemberId);
      const list = commentsByMoment.get(c.momentId) ?? [];
      list.push({
        id: c.id,
        momentId: c.momentId,
        authorMemberId: c.authorMemberId,
        authorNickname: author?.decoratedNick ?? 'عضو',
        authorAvatarMediaId: author?.avatarMediaId ?? null,
        authorNickColor: author?.nickColor ?? '#38bdf8',
        authorRankNameAr: author?.rankNameAr ?? 'عضو',
        content: c.content,
        canDelete:
          isSelf || canModerate || c.authorMemberId === authCtx.memberId,
        createdAt: c.createdAt.toISOString(),
      });
      commentsByMoment.set(c.momentId, list);
    }

    const momentsDto: MemberMomentDTO[] = momentRows.map((m) => ({
      id: m.id,
      authorMemberId: m.authorMemberId,
      caption: m.caption ?? null,
      mediaId: m.mediaId ?? null,
      mediaType: m.mediaType ?? null,
      likesCount: m.likesCount,
      commentsCount: m.commentsCount,
      likedByMe: likedSet.has(m.id),
      canDelete: isSelf || canModerate,
      comments: commentsByMoment.get(m.id) ?? [],
      createdAt: m.createdAt.toISOString(),
    }));

    const galleryItems: MemberGalleryItemDTO[] = [];
    for (const m of momentRows) {
      if (m.mediaId) {
        galleryItems.push({
          id: `moment-${m.id}`,
          source: 'moment',
          mediaId: m.mediaId,
          mediaType: m.mediaType === 'video' ? 'video' : 'image',
          caption: m.caption ?? null,
          createdAt: m.createdAt.toISOString(),
        });
      }
    }
    for (const wp of wallMediaRows) {
      if (wp.mediaId) {
        galleryItems.push({
          id: `wall-${wp.id}`,
          source: 'wall',
          mediaId: wp.mediaId,
          mediaType: 'image',
          caption: wp.content ? wp.content.slice(0, 180) : null,
          createdAt: wp.createdAt.toISOString(),
        });
      }
    }
    galleryItems.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    const blockedUsers: BlockedMomentViewerDTO[] = blockRows.map((b) => {
      const u = authorsMap.get(b.blockedMemberId);
      return {
        memberId: b.blockedMemberId,
        nickname: u?.decoratedNick ?? `عضو #${b.blockedMemberId}`,
        avatarMediaId: u?.avatarMediaId ?? null,
        blockedAt: b.createdAt.toISOString(),
      };
    });

    // Check if viewer (when viewing self) can post moments
    let canPost = false;
    let lockReason: string | null = null;
    if (isSelf) {
      if (authCtx.isGuest) {
        lockReason =
          'مشاركة اللحظات والمعرض متاحة للأعضاء المسجّلين — سجّل عضويتك مجاناً لتوثّق لحظاتك!';
      } else {
        const gate = checkLikeRequirement({
          actor: authCtx,
          currentLikes: viewerMember?.likesCount ?? 0,
          rawRequirements: settings?.likeRequirementsJson,
          feature: 'wallPost',
        });
        if (!gate.allowed) {
          const remaining = Math.max(0, gate.required - gate.current);
          lockReason = `نشر اللحظات يتطلب ${gate.required} لايك على الأقل — لديك الآن ${gate.current} ❤️ (متبقي ${remaining} لايكات فقط!)`;
        } else {
          canPost = true;
        }
      }
    }

    // Check if viewer has blocked the target (when viewing someone else? No, check if target is in viewer's own block list!)
    let isTargetBlockedByMe = false;
    if (!isSelf) {
      const [myBlock] = await db
        .select({ id: memberMomentBlocks.id })
        .from(memberMomentBlocks)
        .where(
          and(
            eq(memberMomentBlocks.tenantId, tenant.id),
            eq(memberMomentBlocks.ownerMemberId, authCtx.memberId),
            eq(memberMomentBlocks.blockedMemberId, targetMemberId)
          )
        )
        .limit(1);
      isTargetBlockedByMe = Boolean(myBlock);
    }

    return NextResponse.json({
      isBlockedViewer: false,
      isTargetBlockedByMe,
      moments: momentsDto,
      gallery: galleryItems,
      blockedUsers,
      canPost,
      lockReason,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string; memberId: string }> }
) {
  try {
    const { slug, memberId: rawMemberId } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const targetMemberId = Number(rawMemberId);
    if (targetMemberId !== authCtx.memberId) {
      return NextResponse.json(
        { error: 'يمكنك نشر اللحظات في ملفك الشخصي فقط', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    if (authCtx.isGuest) {
      return NextResponse.json(
        {
          error:
            'مشاركة اللحظات متاحة للأعضاء المسجّلين فقط — سجّل عضويتك مجاناً للاستمتاع بمساحة لحظاتك ومعرضك!',
          code: 'GUEST_NOT_ALLOWED',
        },
        { status: 403 }
      );
    }

    const member = await scope.getMemberById(authCtx.memberId);
    if (!member) {
      return NextResponse.json({ error: 'العضوية غير موجودة' }, { status: 404 });
    }
    if (member.isMutedUntil && member.isMutedUntil > new Date()) {
      return NextResponse.json(
        { error: 'أنت مكتوم مؤقتاً ولا يمكنك نشر لحظات حالياً', code: 'MEMBER_MUTED' },
        { status: 403 }
      );
    }

    const settings = await scope.getSettings();
    const gate = checkLikeRequirement({
      actor: authCtx,
      currentLikes: member.likesCount,
      rawRequirements: settings?.likeRequirementsJson,
      feature: 'wallPost',
    });
    if (!gate.allowed) {
      const remaining = Math.max(0, gate.required - gate.current);
      return NextResponse.json(
        {
          error: `نشر اللحظات يتطلب ${gate.required} لايك — لديك ${gate.current} ❤️ (متبقي ${remaining} لايكات فقط!)`,
          code: 'MIN_LIKES_REQUIRED',
          details: gate,
        },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      caption?: string | null;
      mediaId?: string | null;
    };
    const rawCaption = typeof body.caption === 'string' ? body.caption.trim() : '';
    if (rawCaption.length > 1000) {
      return NextResponse.json(
        { error: 'وصف اللحظة طويل جداً (الحد الأقصى 1000 حرف)' },
        { status: 400 }
      );
    }

    let verifiedMediaId: string | null = null;
    let mediaType: 'image' | 'video' | null = null;
    if (body.mediaId) {
      const media = await fetchTenantMedia(scope, body.mediaId);
      if (!media) {
        return NextResponse.json({ error: 'الملف المرفق غير موجود' }, { status: 404 });
      }
      verifiedMediaId = media.id;
      mediaType = media.mimeType.startsWith('video/') ? 'video' : 'image';
    }

    if (!rawCaption && !verifiedMediaId) {
      return NextResponse.json(
        { error: 'أضف صورة أو فيديو أو كتابة لمشاركة لحظتك' },
        { status: 400 }
      );
    }

    let finalCaption: string | null = rawCaption || null;
    if (finalCaption) {
      const filters = await scope.listWordFilters();
      const matched = matchWordFilters(finalCaption, filters);
      if (matched.matched) {
        if (matched.blocked) {
          return NextResponse.json(
            { error: 'يحتوي النص على كلمات غير مسموح بها' },
            { status: 400 }
          );
        }
        finalCaption = matched.sanitizedText;
      }
    }

    const now = new Date();
    const [inserted] = await db.insert(memberMoments).values({
      tenantId: tenant.id,
      authorMemberId: authCtx.memberId,
      caption: finalCaption,
      mediaId: verifiedMediaId,
      mediaType,
      likesCount: 0,
      commentsCount: 0,
      createdAt: now,
    });

    await scope.touchActivity(authCtx.memberId);

    const created: MemberMomentDTO = {
      id: Number(inserted.insertId),
      authorMemberId: authCtx.memberId,
      caption: finalCaption,
      mediaId: verifiedMediaId,
      mediaType,
      likesCount: 0,
      commentsCount: 0,
      likedByMe: false,
      canDelete: true,
      comments: [],
      createdAt: now.toISOString(),
    };

    // Update member lastActivityAt cleanly
    await db
      .update(tenantMembers)
      .set({ lastActivityAt: now })
      .where(
        and(eq(tenantMembers.tenantId, tenant.id), eq(tenantMembers.id, authCtx.memberId))
      );

    return NextResponse.json({ ok: true, moment: created }, { status: 201 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
