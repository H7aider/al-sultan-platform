import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import {
  getRouteParams,
  releaseMemberMics,
  resolveMemberEffectiveRank,
} from '@/components/chat/server/chat-helpers';

type BulkAction =
  | 'mute'
  | 'unmute'
  | 'ban'
  | 'kick_guests'
  | 'grant_points'
  | 'assign_rank';

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    if (
      authCtx.platformRole !== 'super_admin' &&
      !hasPermission(authCtx, 'ADMIN_PANEL')
    ) {
      return NextResponse.json(
        { error: 'لا تملك صلاحية إدارة الأعضاء', code: 'FORBIDDEN' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: BulkAction;
      memberIds?: number[];
      minutes?: number;
      pointsDelta?: number;
      rankId?: number | null;
      reason?: string;
    };

    const action = body.action;
    if (
      action !== 'mute' &&
      action !== 'unmute' &&
      action !== 'ban' &&
      action !== 'kick_guests' &&
      action !== 'grant_points' &&
      action !== 'assign_rank'
    ) {
      return NextResponse.json({ error: 'إجراء جماعي غير صالح' }, { status: 400 });
    }

    const isSuper = authCtx.platformRole === 'super_admin';
    if ((action === 'mute' || action === 'unmute') && !isSuper && !hasPermission(authCtx, 'MUTE_USER')) {
      return NextResponse.json({ error: 'تحتاج صلاحية الكتم لتنفيذ الكتم الجماعي' }, { status: 403 });
    }
    if (action === 'ban' && !isSuper && !hasPermission(authCtx, 'BAN_USER')) {
      return NextResponse.json({ error: 'تحتاج صلاحية الحظر لتنفيذ الحظر الجماعي' }, { status: 403 });
    }
    if (action === 'kick_guests' && !isSuper && !hasPermission(authCtx, 'KICK_GLOBAL')) {
      return NextResponse.json({ error: 'تحتاج صلاحية الطرد لتنفيذ طرد الزوار' }, { status: 403 });
    }
    if (action === 'assign_rank' && !isSuper && !hasPermission(authCtx, 'CHANGE_RANK')) {
      return NextResponse.json({ error: 'تحتاج صلاحية إدارة الرتب لتعيين رتبة جماعية' }, { status: 403 });
    }

    const rawIds = Array.isArray(body.memberIds) ? body.memberIds : [];
    const uniqueIds = Array.from(
      new Set(
        rawIds
          .map((x) => Number(x))
          .filter((x) => Number.isSafeInteger(x) && x > 0 && x !== authCtx.memberId)
      )
    ).slice(0, 100);

    if (uniqueIds.length === 0) {
      return NextResponse.json({ error: 'اختر عضواً واحداً على الأقل' }, { status: 400 });
    }

    const ranks = await scope.listRanks();
    const ranksMap = new Map(ranks.map((r) => [r.id, r]));

    let targetRankWeight = 0;
    let validRankId: number | null = null;
    if (action === 'assign_rank') {
      if (body.rankId !== null && body.rankId !== undefined) {
        const r = ranksMap.get(Number(body.rankId));
        if (!r) {
          return NextResponse.json({ error: 'الرتبة المحددة غير موجودة' }, { status: 404 });
        }
        if (!isSuper && r.weight >= authCtx.rankWeight) {
          return NextResponse.json(
            { error: 'لا يمكنك تعيين رتبة مساوية أو أعلى من رتبتك' },
            { status: 403 }
          );
        }
        validRankId = r.id;
        targetRankWeight = r.weight;
      }
    }

    const minutes = Math.max(1, Math.min(43_200, Math.trunc(Number(body.minutes ?? 30))));
    const pointsDelta = Math.max(-100_000, Math.min(100_000, Math.trunc(Number(body.pointsDelta ?? 0))));
    const reason = (body.reason || '').trim().slice(0, 200) || 'إجراء إداري جماعي';

    let affected = 0;
    let skipped = 0;

    for (const id of uniqueIds) {
      const target = await scope.getMemberById(id);
      if (!target) {
        skipped += 1;
        continue;
      }
      const eff = resolveMemberEffectiveRank(target, ranksMap, null);
      if (!isSuper && eff.rankWeight >= authCtx.rankWeight) {
        skipped += 1;
        continue;
      }

      if (action === 'kick_guests') {
        if (!target.isGuest) {
          skipped += 1;
          continue;
        }
        await scope.revokeAllMemberSessions(target.id);
        await releaseMemberMics(tenant.id, target.id);
        await scope.updateMember(target.id, {
          currentRoomId: null,
          lastSeenAt: new Date(Date.now() - 240_000),
        });
        affected += 1;
      } else if (action === 'mute') {
        await scope.updateMember(target.id, {
          isMutedUntil: new Date(Date.now() + minutes * 60_000),
        });
        affected += 1;
      } else if (action === 'unmute') {
        await scope.updateMember(target.id, { isMutedUntil: null });
        affected += 1;
      } else if (action === 'ban') {
        await scope.createBan({
          targetMemberId: target.id,
          targetUsername: target.username,
          targetNickname: target.nickname,
          banIpHash: target.lastIpHash ?? null,
          banFingerprint: target.deviceFingerprint ?? null,
          banType: 'combined',
          reason,
          issuedByMemberId: authCtx.memberId,
          issuedByPlatformUserId: authCtx.platformUserId,
          expiresAt: new Date(Date.now() + minutes * 60_000),
        });
        await scope.revokeAllMemberSessions(target.id);
        await releaseMemberMics(tenant.id, target.id);
        await scope.updateMember(target.id, {
          currentRoomId: null,
          lastSeenAt: new Date(Date.now() - 240_000),
        });
        affected += 1;
      } else if (action === 'grant_points') {
        const nextPoints = Math.max(0, (target.points ?? 0) + pointsDelta);
        await scope.updateMember(target.id, { points: nextPoints });
        affected += 1;
      } else if (action === 'assign_rank') {
        if (!isSuper && targetRankWeight >= authCtx.rankWeight) {
          skipped += 1;
          continue;
        }
        await scope.updateMember(target.id, {
          rankId: validRankId,
          rankExpiresAt: null,
        });
        affected += 1;
      }
    }

    await scope.writeAuditLog({
      actorPlatformUserId: authCtx.platformUserId,
      actorMemberId: authCtx.memberId,
      actorLabel: authCtx.decoratedNick,
      action: `bulk_${action}`,
      targetType: 'member',
      targetLabel: `${affected} عضو`,
      reason,
      metadataJson: { affected, skipped, minutes, pointsDelta, rankId: validRankId },
    });

    return NextResponse.json({ ok: true, affected, skipped });
  } catch (err) {
    return authErrorResponse(err);
  }
}
