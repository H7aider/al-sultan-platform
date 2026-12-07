import { NextResponse } from 'next/server';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import {
  normalizePointsEconomy,
  type StoreEffectType,
} from '@/lib/points-economy';
import { getRouteParams } from '@/components/chat/server/chat-helpers';

const VALID_AMBIANCE_VALUES = new Set(['roses', 'snow', 'stars', 'party', 'night']);

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope } = authCtx;

    const [member, summary, items, purchases] = await Promise.all([
      scope.getMemberById(authCtx.memberId),
      scope.buildMemberStreakSummary(authCtx.memberId),
      scope.listStoreItems(true),
      scope.listActiveMemberPurchases(authCtx.memberId),
    ]);

    return NextResponse.json({
      points: Number(member?.points ?? 0),
      streak: {
        currentStreak: summary.currentStreak,
        longestStreak: summary.longestStreak,
        checkedInToday: summary.checkedInToday,
        todayDate: summary.todayDate,
        dailyMessagesCount: summary.dailyMessagesCount,
        dailyLikesGiven: summary.dailyLikesGiven,
        dailyWallPosts: summary.dailyWallPosts,
        missions: summary.missions,
      },
      economy: summary.economy,
      storeItems: items.map((i) => ({
        id: i.id,
        keyName: i.keyName,
        nameAr: i.nameAr,
        descriptionAr: i.descriptionAr,
        iconEmoji: i.iconEmoji,
        effectType: i.effectType as StoreEffectType,
        effectValue: i.effectValue,
        pricePoints: i.pricePoints,
        durationHours: i.durationHours,
        isActive: i.isActive,
        sortOrder: i.sortOrder,
      })),
      activePurchases: purchases.map((p) => ({
        id: p.id,
        itemId: p.itemId,
        itemNameSnapshot: p.itemNameSnapshot,
        effectType: p.effectType as StoreEffectType,
        effectValue: p.effectValue,
        pricePaid: p.pricePaid,
        expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
        createdAt: p.createdAt.toISOString(),
      })),
    });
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
    const { scope } = authCtx;

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';

    if (action === 'checkin') {
      const res = await scope.performDailyCheckin(authCtx.memberId);
      return NextResponse.json({
        ok: true,
        ...res,
        message: res.hit7Milestone
          ? `🔥 مبروك! أكملت سلسلة ${res.currentStreak} أيام متتالية وحصلت على +${res.pointsEarned} نقطة (شاملة مكافأة الـ 7 أيام)!`
          : `🔥 تم تسجيل حضورك اليومي (السلسلة: ${res.currentStreak} يوم) وحصلت على +${res.pointsEarned} نقطة!`,
      });
    }

    if (action === 'claim_mission') {
      const missionKey = body.missionKey;
      if (
        missionKey !== 'messages_5' &&
        missionKey !== 'give_like' &&
        missionKey !== 'wall_post'
      ) {
        return NextResponse.json(
          { error: 'المهمة المطلوبة غير صالحة', code: 'INVALID_MISSION' },
          { status: 400 }
        );
      }
      const res = await scope.claimDailyMission(authCtx.memberId, missionKey);
      return NextResponse.json({
        ok: true,
        ...res,
        message: `🎉 تم استلام مكافأة المهمة (+${res.pointsEarned} نقطة)!`,
      });
    }

    if (action === 'purchase') {
      const itemId = Number(body.itemId || 0);
      if (!Number.isSafeInteger(itemId) || itemId <= 0) {
        return NextResponse.json(
          { error: 'معرف المنتج غير صالح', code: 'INVALID_ITEM_ID' },
          { status: 400 }
        );
      }

      const [settings, member, item] = await Promise.all([
        scope.getSettings(),
        scope.getMemberById(authCtx.memberId),
        scope.getStoreItemById(itemId),
      ]);

      const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
      if (!economy.storeEnabled) {
        return NextResponse.json(
          { error: 'متجر المكافآت متوقف مؤقتاً من قبل الإدارة', code: 'STORE_DISABLED' },
          { status: 403 }
        );
      }
      if (!member) {
        return NextResponse.json(
          { error: 'العضوية غير موجودة', code: 'MEMBER_NOT_FOUND' },
          { status: 404 }
        );
      }
      if (!item || !item.isActive) {
        return NextResponse.json(
          { error: 'المنتج غير متاح حالياً في المتجر', code: 'ITEM_NOT_FOUND' },
          { status: 404 }
        );
      }
      if (member.points < item.pricePoints) {
        return NextResponse.json(
          {
            error: `رصيدك الحالي (${member.points} نقطة) لا يكفي لشراء "${item.nameAr}" (السعر: ${item.pricePoints} نقطة)`,
            code: 'INSUFFICIENT_POINTS',
          },
          { status: 400 }
        );
      }

      const newBalance = await scope.awardMemberPoints(member.id, -item.pricePoints);
      const effectType = item.effectType as StoreEffectType;
      const purchase = await scope.recordStorePurchase({
        memberId: member.id,
        itemId: item.id,
        itemNameSnapshot: item.nameAr,
        effectType,
        effectValue: item.effectValue,
        pricePaid: item.pricePoints,
        durationHours: item.durationHours,
      });

      const currentVipStyle =
        member.vipStyleJson && typeof member.vipStyleJson === 'object'
          ? { ...(member.vipStyleJson as Record<string, unknown>) }
          : {};
      const roomId = Number(body.roomId || member.currentRoomId || 0) || null;
      const nick = member.decoratedNick || member.nickname;

      if (effectType === 'frame') {
        await scope.updateMember(member.id, {
          isFeaturedVip: true,
          vipStyleJson: {
            ...currentVipStyle,
            frameStyle: item.effectValue || 'gold',
            storeFrameExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'nick_glow') {
        await scope.updateMember(member.id, {
          isFeaturedVip: true,
          vipStyleJson: {
            ...currentVipStyle,
            glowColor: item.effectValue || '#f59e0b',
            glowIntensity: 1,
            storeGlowExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'animated_gradient') {
        await scope.updateMember(member.id, {
          nickGradient: item.effectValue || 'gold_royal',
          vipStyleJson: {
            ...currentVipStyle,
            storeGradientKey: item.effectValue || 'gold_royal',
            storeGradientExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'vip_badge') {
        await scope.updateMember(member.id, {
          isFeaturedVip: true,
          vipStyleJson: {
            ...currentVipStyle,
            vipBadgeText: item.effectValue || item.nameAr,
            storeBadgeExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'room_applause' && roomId) {
        await scope.insertMessage({
          roomId,
          senderMemberId: member.id,
          senderNickSnapshot: nick,
          senderColorSnapshot: member.nickColor,
          kind: 'gift',
          content: `👏🎉 أطلق ${nick} موجة تصفيق واحتفال جماعي في الغرفة (${item.nameAr})!`,
          metadataJson: {
            animationStyle: 'applause',
            fromStore: true,
            itemName: item.nameAr,
          },
        });
      } else if (effectType === 'room_ambiance' && roomId) {
        const eff = VALID_AMBIANCE_VALUES.has(item.effectValue)
          ? item.effectValue
          : 'roses';
        await scope.updateRoom(roomId, { ambianceEffect: eff });
        await scope.insertMessage({
          roomId,
          senderMemberId: member.id,
          senderNickSnapshot: nick,
          senderColorSnapshot: member.nickColor,
          kind: 'system',
          content: `🌸✨ أضاء ${nick} أجواء الغرفة بمؤثر «${item.nameAr}» من متجر النقاط!`,
        });
      }

      return NextResponse.json({
        ok: true,
        newPointsBalance: newBalance ?? Math.max(0, member.points - item.pricePoints),
        purchase: purchase
          ? {
              id: purchase.id,
              itemId: purchase.itemId,
              itemNameSnapshot: purchase.itemNameSnapshot,
              effectType: purchase.effectType,
              effectValue: purchase.effectValue,
              pricePaid: purchase.pricePaid,
              expiresAt: purchase.expiresAt ? purchase.expiresAt.toISOString() : null,
              createdAt: purchase.createdAt.toISOString(),
            }
          : null,
        message: `✨ تم شراء وتفعيل «${item.nameAr}» بنجاح!`,
      });
    }

    return NextResponse.json(
      { error: 'إجراء غير معروف', code: 'INVALID_ACTION' },
      { status: 400 }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}
