import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import {
  memberLikes,
  memberStreaks,
  messages,
  tenantMembers,
} from '@/db/schema';
import { authErrorResponse, requireTenantAuth } from '@/lib/auth';
import { resolveMemberCharLimits } from '@/lib/char-limits';
import {
  getCharBonusFromPurchases,
  hasStoreUnlockForFeature,
  isExemptFromLikeGates,
  LIKE_GATED_FEATURES_META,
  normalizeLikeRequirements,
} from '@/lib/like-gates';
import {
  normalizePointsEconomy,
  type StoreEffectType,
} from '@/lib/points-economy';
import {
  getRouteParams,
  serializeNameGiftRow,
} from '@/components/chat/server/chat-helpers';
import type { DailyHonorEntryDTO } from '@/components/chat/types';

const VALID_AMBIANCE_VALUES = new Set(['roses', 'snow', 'stars', 'party', 'night']);

function todayDateKeyUtc3(): string {
  const shifted = new Date(Date.now() + 3 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

async function computeAndRewardDailyHonorBoard(
  tenantId: number,
  economy: ReturnType<typeof normalizePointsEconomy>,
  todayKey: string
): Promise<DailyHonorEntryDTO[]> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const [likesTodayRows, msgsTodayRows] = await Promise.all([
    db
      .select({
        memberId: memberLikes.targetMemberId,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(memberLikes)
      .where(
        and(eq(memberLikes.tenantId, tenantId), gte(memberLikes.createdAt, startOfDay))
      )
      .groupBy(memberLikes.targetMemberId)
      .limit(30),
    db
      .select({
        memberId: messages.senderMemberId,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.tenantId, tenantId),
          eq(messages.kind, 'text'),
          eq(messages.isDeleted, false),
          gte(messages.createdAt, startOfDay)
        )
      )
      .groupBy(messages.senderMemberId)
      .limit(30),
  ]);

  const scores = new Map<number, { likes: number; msgs: number; score: number }>();
  for (const r of likesTodayRows) {
    const mid = Number(r.memberId);
    const c = Number(r.cnt ?? 0);
    const cur = scores.get(mid) ?? { likes: 0, msgs: 0, score: 0 };
    cur.likes += c;
    cur.score += c * 5;
    scores.set(mid, cur);
  }
  for (const r of msgsTodayRows) {
    const mid = Number(r.memberId);
    const c = Number(r.cnt ?? 0);
    const cur = scores.get(mid) ?? { likes: 0, msgs: 0, score: 0 };
    cur.msgs += c;
    cur.score += c;
    scores.set(mid, cur);
  }

  const rankedIds = Array.from(scores.entries())
    .filter(([, s]) => s.score > 0)
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 3);

  if (rankedIds.length === 0) return [];

  const memberIds = rankedIds.map(([id]) => id);
  const memberRows = await db
    .select({
      id: tenantMembers.id,
      nickname: tenantMembers.nickname,
      decoratedNick: tenantMembers.decoratedNick,
      avatarMediaId: tenantMembers.avatarMediaId,
      nickColor: tenantMembers.nickColor,
    })
    .from(tenantMembers)
    .where(and(eq(tenantMembers.tenantId, tenantId), inArray(tenantMembers.id, memberIds)));
  const memberMap = new Map(memberRows.map((m) => [m.id, m]));

  // Award daily Star of the Day bonus points once per day to top 3 cleanly
  const rankBonuses = [
    economy.honorTop1Points,
    economy.honorTop2Points,
    economy.honorTop3Points,
  ];
  const entries: DailyHonorEntryDTO[] = [];
  for (let i = 0; i < rankedIds.length; i++) {
    const [mid, stat] = rankedIds[i];
    const m = memberMap.get(mid);
    if (!m) continue;
    const rankNum = (i + 1) as 1 | 2 | 3;
    const bonusPts = rankBonuses[i] ?? 0;

    if (bonusPts > 0) {
      const [streakRow] = await db
        .select({
          id: memberStreaks.id,
          lastHonorRewardDate: memberStreaks.lastHonorRewardDate,
        })
        .from(memberStreaks)
        .where(and(eq(memberStreaks.tenantId, tenantId), eq(memberStreaks.memberId, mid)))
        .limit(1);

      if (streakRow && streakRow.lastHonorRewardDate !== todayKey) {
        await db
          .update(memberStreaks)
          .set({ lastHonorRewardDate: todayKey, updatedAt: new Date() })
          .where(eq(memberStreaks.id, streakRow.id));
        await db
          .update(tenantMembers)
          .set({ points: sql`${tenantMembers.points} + ${bonusPts}` })
          .where(and(eq(tenantMembers.tenantId, tenantId), eq(tenantMembers.id, mid)));
      }
    }

    entries.push({
      rank: rankNum,
      memberId: m.id,
      nickname: m.nickname,
      decoratedNick: m.decoratedNick ?? m.nickname,
      avatarMediaId: m.avatarMediaId ?? null,
      nickColor: m.nickColor || '#f59e0b',
      score: stat.score,
      likesToday: stat.likes,
      messagesToday: stat.msgs,
    });
  }

  return entries;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await getRouteParams(context);
    const authCtx = await requireTenantAuth(req, slug);
    const { scope, tenant } = authCtx;

    const todayKey = todayDateKeyUtc3();

    const [member, summary, items, purchases, settings, nameGiftRows, streakRow] =
      await Promise.all([
        scope.getMemberById(authCtx.memberId),
        scope.buildMemberStreakSummary(authCtx.memberId),
        scope.listStoreItems(true),
        scope.listActivePurchasesForMember(authCtx.memberId),
        scope.getSettings(),
        scope.listNameGifts(true),
        db
          .select({
            dailyLikesBought: memberStreaks.dailyLikesBought,
            likesBoughtDate: memberStreaks.likesBoughtDate,
          })
          .from(memberStreaks)
          .where(
            and(
              eq(memberStreaks.tenantId, tenant.id),
              eq(memberStreaks.memberId, authCtx.memberId)
            )
          )
          .limit(1)
          .then((r) => r[0] ?? null),
      ]);

    const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
    const likesCount = Number(member?.likesCount ?? 0);
    const isExempt = isExemptFromLikeGates(authCtx);
    const bonusChars = getCharBonusFromPurchases(purchases);
    const charLimitsSummary = resolveMemberCharLimits({
      likesCount,
      isExempt,
      rawConfig: settings?.charLimitsJson,
      bonusChars,
    });

    // Find closest next locked permission for motivational progress bar!
    const likeReqs = normalizeLikeRequirements(settings?.likeRequirementsJson);
    const lockedPerms = LIKE_GATED_FEATURES_META.map((feat) => ({
      key: feat.key,
      labelAr: feat.labelAr,
      requiredLikes: likeReqs[feat.key] ?? 0,
      unlockedByStore: hasStoreUnlockForFeature(purchases, feat.key),
    }))
      .filter(
        (f) =>
          !isExempt &&
          f.requiredLikes > 0 &&
          likesCount < f.requiredLikes &&
          !f.unlockedByStore
      )
      .sort((a, b) => a.requiredLikes - b.requiredLikes);

    const nextPermissionUnlock = lockedPerms[0]
      ? {
          key: lockedPerms[0].key,
          labelAr: lockedPerms[0].labelAr,
          requiredLikes: lockedPerms[0].requiredLikes,
          currentLikes: likesCount,
          remainingLikes: Math.max(0, lockedPerms[0].requiredLikes - likesCount),
        }
      : null;

    const dailyLikesBoughtToday =
      streakRow && streakRow.likesBoughtDate === todayKey
        ? Number(streakRow.dailyLikesBought ?? 0)
        : 0;
    const remainingLikesCanBuyToday =
      economy.maxPurchasedLikesPerDay > 0
        ? Math.max(0, economy.maxPurchasedLikesPerDay - dailyLikesBoughtToday)
        : 99999;

    const purchasableNameGifts = nameGiftRows
      .filter((g) => Number(g.pricePoints ?? 0) > 0)
      .map((g) => serializeNameGiftRow(g, tenant.slug));

    const honorBoard = await computeAndRewardDailyHonorBoard(tenant.id, economy, todayKey);

    return NextResponse.json({
      points: Number(member?.points ?? 0),
      likesCount,
      dailyLikesBoughtToday,
      remainingLikesCanBuyToday,
      charLimitsSummary,
      nextPermissionUnlock,
      honorBoard,
      purchasableNameGifts,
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
      economy,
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
    const { scope, tenant } = authCtx;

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

    // UNIFIED ECONOMY: Exchange Points -> Likes (Self OR Gift to a Friend! Zero inflation loop!)
    if (action === 'exchange_points_to_likes') {
      const likesQty = Math.trunc(Number(body.likesQty ?? body.quantity ?? 0));
      if (!Number.isSafeInteger(likesQty) || likesQty < 1 || likesQty > 500) {
        return NextResponse.json(
          { error: 'الكمية يجب أن تكون بين 1 و 500 لايك', code: 'INVALID_QTY' },
          { status: 400 }
        );
      }
      const [settings, buyer] = await Promise.all([
        scope.getSettings(),
        scope.getMemberById(authCtx.memberId),
      ]);
      const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
      if (!economy.storeEnabled || !economy.pointsToLikeEnabled) {
        return NextResponse.json(
          { error: 'تحويل النقاط إلى لايكات متوقف حالياً من إدارة الشات', code: 'EXCHANGE_DISABLED' },
          { status: 403 }
        );
      }
      if (!buyer) {
        return NextResponse.json({ error: 'العضوية غير موجودة' }, { status: 404 });
      }

      const rawTargetId = Number(body.targetMemberId || 0);
      const isGifting = Number.isSafeInteger(rawTargetId) && rawTargetId > 0 && rawTargetId !== buyer.id;
      const recipient = isGifting ? await scope.getMemberById(rawTargetId) : buyer;
      if (!recipient || !recipient.isActive) {
        return NextResponse.json({ error: 'العضو المستلم غير موجود' }, { status: 404 });
      }

      const todayKey = todayDateKeyUtc3();
      const [streakRow] = await db
        .select()
        .from(memberStreaks)
        .where(
          and(eq(memberStreaks.tenantId, tenant.id), eq(memberStreaks.memberId, buyer.id))
        )
        .limit(1);
      const alreadyBought =
        streakRow && streakRow.likesBoughtDate === todayKey
          ? Number(streakRow.dailyLikesBought ?? 0)
          : 0;
      if (
        economy.maxPurchasedLikesPerDay > 0 &&
        alreadyBought + likesQty > economy.maxPurchasedLikesPerDay
      ) {
        const left = Math.max(0, economy.maxPurchasedLikesPerDay - alreadyBought);
        return NextResponse.json(
          {
            error: `الحد اليومي لتحويل النقاط إلى لايكات هو ${economy.maxPurchasedLikesPerDay} لايك (المتبقي لك اليوم: ${left} لايك)`,
            code: 'DAILY_EXCHANGE_CAP',
          },
          { status: 400 }
        );
      }

      const costPoints = likesQty * economy.pointsPerPurchasedLike;
      if (buyer.points < costPoints) {
        return NextResponse.json(
          {
            error: `رصيدك (${buyer.points} نقطة) لا يكفي — تحتاج ${costPoints} نقطة لشراء ${likesQty} لايك (${economy.pointsPerPurchasedLike} نقطة/لايك)`,
            code: 'INSUFFICIENT_POINTS',
          },
          { status: 400 }
        );
      }

      // Deduct buyer points & increment recipient likesCount directly (NO reverse points bonus -> anti-inflation!)
      const newPointsBalance = await scope.awardMemberPoints(buyer.id, -costPoints);
      await db
        .update(tenantMembers)
        .set({ likesCount: sql`${tenantMembers.likesCount} + ${likesQty}` })
        .where(and(eq(tenantMembers.tenantId, tenant.id), eq(tenantMembers.id, recipient.id)));

      const now = new Date();
      if (streakRow) {
        await db
          .update(memberStreaks)
          .set({
            dailyLikesBought: alreadyBought + likesQty,
            likesBoughtDate: todayKey,
            updatedAt: now,
          })
          .where(eq(memberStreaks.id, streakRow.id));
      } else {
        await db.insert(memberStreaks).values({
          tenantId: tenant.id,
          memberId: buyer.id,
          currentStreak: 0,
          longestStreak: 0,
          dailyLikesBought: likesQty,
          likesBoughtDate: todayKey,
          updatedAt: now,
        });
      }

      const roomId = Number(body.roomId || buyer.currentRoomId || 0) || null;
      if (isGifting && roomId) {
        const buyerNick = buyer.decoratedNick || buyer.nickname;
        const recNick = recipient.decoratedNick || recipient.nickname;
        await scope.insertMessage({
          roomId,
          senderMemberId: buyer.id,
          senderNickSnapshot: buyerNick,
          senderColorSnapshot: buyer.nickColor,
          kind: 'gift',
          content: `❤️✨ أهدى ${buyerNick} باقة ${likesQty} لايك من المتجر إلى ${recNick}!`,
        });
      }

      return NextResponse.json({
        ok: true,
        newPointsBalance: newPointsBalance ?? Math.max(0, buyer.points - costPoints),
        newLikesCount: recipient.likesCount + likesQty,
        likesAdded: likesQty,
        costPoints,
        message: isGifting
          ? `❤️ تم إهداء ${likesQty} لايك إلى ${recipient.decoratedNick || recipient.nickname} بنجاح مقابل ${costPoints} نقطة!`
          : `❤️ تم تحويل ${costPoints} نقطة إلى +${likesQty} لايك في رصيدك بنجاح!`,
      });
    }

    // BUY OR GIFT LUXURY ANIMATED NAME GIFT WITH POINTS
    if (action === 'buy_name_gift') {
      const nameGiftId = Number(body.nameGiftId || 0);
      if (!Number.isSafeInteger(nameGiftId) || nameGiftId <= 0) {
        return NextResponse.json({ error: 'معرف الهدية غير صالح' }, { status: 400 });
      }
      const [settings, buyer, gift] = await Promise.all([
        scope.getSettings(),
        scope.getMemberById(authCtx.memberId),
        scope.getNameGiftById(nameGiftId),
      ]);
      const economy = normalizePointsEconomy(settings?.pointsEconomyJson);
      if (!economy.storeEnabled) {
        return NextResponse.json({ error: 'المتجر متوقف مؤقتاً' }, { status: 403 });
      }
      if (!buyer || !gift || !gift.isActive || Number(gift.pricePoints ?? 0) <= 0) {
        return NextResponse.json({ error: 'هذه الهدية غير متاحة للشراء بالنقاط حالياً' }, { status: 404 });
      }
      const price = Number(gift.pricePoints ?? 0);
      if (buyer.points < price) {
        return NextResponse.json(
          { error: `رصيدك (${buyer.points} نقطة) لا يكفي لشراء "${gift.name}" (${price} نقطة)` },
          { status: 400 }
        );
      }
      const rawTargetId = Number(body.targetMemberId || 0);
      const isGifting = Number.isSafeInteger(rawTargetId) && rawTargetId > 0 && rawTargetId !== buyer.id;
      const recipient = isGifting ? await scope.getMemberById(rawTargetId) : buyer;
      if (!recipient || !recipient.isActive) {
        return NextResponse.json({ error: 'العضو المستلم غير موجود' }, { status: 404 });
      }

      const newBalance = await scope.awardMemberPoints(buyer.id, -price);
      await scope.updateMember(recipient.id, { activeNameGiftId: gift.id });

      const roomId = Number(body.roomId || buyer.currentRoomId || 0) || null;
      if (roomId) {
        const dto = serializeNameGiftRow(gift, tenant.slug);
        const buyerNick = buyer.decoratedNick || buyer.nickname;
        const recNick = recipient.decoratedNick || recipient.nickname;
        await scope.insertMessage({
          roomId,
          senderMemberId: buyer.id,
          senderNickSnapshot: buyerNick,
          senderColorSnapshot: buyer.nickColor,
          kind: 'gift',
          content: isGifting
            ? `✨ أهدى ${buyerNick} هدية الاسم الراقية «${gift.name}» إلى ${recNick}!`
            : `✨ تزيّن ${buyerNick} بهدية الاسم المتحركة «${gift.name}» من متجر النقاط!`,
          metadataJson: { nameGiftSrc: dto.src, nameGiftId: gift.id, fromStore: true },
        });
      }

      return NextResponse.json({
        ok: true,
        newPointsBalance: newBalance ?? Math.max(0, buyer.points - price),
        message: isGifting
          ? `✨ تم إهداء هدية الاسم «${gift.name}» إلى ${recipient.decoratedNick || recipient.nickname} بنجاح!`
          : `✨ تم شراء وتفعيل هدية الاسم «${gift.name}» أمام اسمك بنجاح!`,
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

      const [settings, buyer, item] = await Promise.all([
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
      if (!buyer) {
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
      if (buyer.points < item.pricePoints) {
        return NextResponse.json(
          {
            error: `رصيدك الحالي (${buyer.points} نقطة) لا يكفي لشراء "${item.nameAr}" (السعر: ${item.pricePoints} نقطة)`,
            code: 'INSUFFICIENT_POINTS',
          },
          { status: 400 }
        );
      }

      const rawTargetId = Number(body.targetMemberId || 0);
      const isGifting = Number.isSafeInteger(rawTargetId) && rawTargetId > 0 && rawTargetId !== buyer.id;
      const recipient = isGifting ? await scope.getMemberById(rawTargetId) : buyer;
      if (!recipient || !recipient.isActive) {
        return NextResponse.json({ error: 'العضو المستلم غير موجود' }, { status: 404 });
      }

      const newBalance = await scope.awardMemberPoints(buyer.id, -item.pricePoints);
      const effectType = item.effectType as StoreEffectType;
      const purchase = await scope.recordStorePurchase({
        memberId: recipient.id,
        itemId: item.id,
        itemNameSnapshot: item.nameAr,
        effectType,
        effectValue: item.effectValue,
        pricePaid: item.pricePoints,
        durationHours: item.durationHours,
      });

      const currentVipStyle =
        recipient.vipStyleJson && typeof recipient.vipStyleJson === 'object'
          ? { ...(recipient.vipStyleJson as Record<string, unknown>) }
          : {};
      const roomId = Number(body.roomId || buyer.currentRoomId || 0) || null;
      const buyerNick = buyer.decoratedNick || buyer.nickname;
      const recNick = recipient.decoratedNick || recipient.nickname;

      if (effectType === 'frame') {
        await scope.updateMember(recipient.id, {
          isFeaturedVip: true,
          vipStyleJson: {
            ...currentVipStyle,
            frameStyle: item.effectValue || 'gold',
            storeFrameExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'nick_glow') {
        await scope.updateMember(recipient.id, {
          isFeaturedVip: true,
          vipStyleJson: {
            ...currentVipStyle,
            glowColor: item.effectValue || '#f59e0b',
            glowIntensity: 1,
            storeGlowExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'animated_gradient') {
        await scope.updateMember(recipient.id, {
          nickGradient: item.effectValue || 'gold_royal',
          vipStyleJson: {
            ...currentVipStyle,
            storeGradientKey: item.effectValue || 'gold_royal',
            storeGradientExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'vip_badge') {
        await scope.updateMember(recipient.id, {
          isFeaturedVip: true,
          vipStyleJson: {
            ...currentVipStyle,
            vipBadgeText: item.effectValue || item.nameAr,
            storeBadgeExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'royal_entrance_sound') {
        await scope.updateMember(recipient.id, {
          isFeaturedVip: true,
          vipStyleJson: {
            ...currentVipStyle,
            royalSoundEntrance: true,
            royalSoundExpiresAt: purchase?.expiresAt?.toISOString() ?? null,
          },
        });
      } else if (effectType === 'room_applause' && roomId) {
        await scope.insertMessage({
          roomId,
          senderMemberId: buyer.id,
          senderNickSnapshot: buyerNick,
          senderColorSnapshot: buyer.nickColor,
          kind: 'gift',
          content: `👏🎉 أطلق ${buyerNick} موجة تصفيق واحتفال جماعي في الغرفة (${item.nameAr})!`,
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
          senderMemberId: buyer.id,
          senderNickSnapshot: buyerNick,
          senderColorSnapshot: buyer.nickColor,
          kind: 'system',
          content: `🌸✨ أضاء ${buyerNick} أجواء الغرفة بمؤثر «${item.nameAr}» من متجر النقاط!`,
        });
      }

      if (isGifting && roomId && effectType !== 'room_applause' && effectType !== 'room_ambiance') {
        await scope.insertMessage({
          roomId,
          senderMemberId: buyer.id,
          senderNickSnapshot: buyerNick,
          senderColorSnapshot: buyer.nickColor,
          kind: 'gift',
          content: `🎁✨ أهدى ${buyerNick} منتج المتجر «${item.nameAr}» إلى ${recNick}!`,
        });
      }

      return NextResponse.json({
        ok: true,
        newPointsBalance: newBalance ?? Math.max(0, buyer.points - item.pricePoints),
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
        message: isGifting
          ? `🎁 تم إهداء «${item.nameAr}» إلى ${recNick} وتفعيله له بنجاح!`
          : `✨ تم شراء وتفعيل «${item.nameAr}» بنجاح!`,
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
