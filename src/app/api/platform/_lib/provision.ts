import { eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  auditLogs,
  banners,
  gifts,
  platformUsers,
  roomMics,
  rooms,
  tenantMembers,
  tenantNameGifts,
  tenantRanks,
  tenants,
  tenantSettings,
  wordFilters,
} from '@/db/schema';
import { normalizeArabicIdentifier, normalizeArabicText } from '@/lib/arabic';
import { DEFAULT_NAME_GIFTS_PACK } from '@/lib/default-name-gifts';
import type { PlatformContext } from '@/lib/auth';
import {
  decodePermissions,
  DEFAULT_RANK_TIERS,
  serializePermissionsMask,
} from '@/lib/permissions';
import { DalError } from '@/lib/tenant-dal';
import type { TenantPlan, ThemePresetKey } from './validation';

export interface ProvisionTenantInput {
  name: string;
  slug: string;
  ownerUserId: number;
  plan: TenantPlan;
  maxRooms: number;
  maxOnline: number;
  maxStorageMb: number;
  themePreset: ThemePresetKey;
  primaryColor: string;
  accentColor: string;
  bgColor: string;
  welcomeMessage: string | null;
  actor: PlatformContext;
}

export interface ProvisionedTenantResult {
  tenant: typeof tenants.$inferSelect;
  shareUrl: string;
  adminUrl: string;
  defaultRoomId: number;
  counts: {
    ranks: number;
    rooms: number;
    roomMics: number;
    gifts: number;
    wordFilters: number;
    banners: number;
  };
}

export async function provisionTenantTransactional(
  input: ProvisionTenantInput
): Promise<ProvisionedTenantResult> {
  const [owner] = await db
    .select()
    .from(platformUsers)
    .where(eq(platformUsers.id, input.ownerUserId))
    .limit(1);

  if (!owner) {
    throw new DalError('NOT_FOUND', 404, 'حساب مدير الشات المحدد غير موجود');
  }

  if (!owner.isActive) {
    throw new DalError(
      'FORBIDDEN',
      400,
      'لا يمكن منح شات لحساب معطل — قم بتفعيله أولاً'
    );
  }

  if (owner.role === 'support') {
    throw new DalError(
      'FORBIDDEN',
      400,
      'لا يمكن تعيين حساب دعم فني كمالك شات — اختر حساب مالك شات'
    );
  }

  const [existingSlug] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, input.slug))
    .limit(1);

  if (existingSlug) {
    throw new DalError('CONFLICT', 409, 'رابط الشات (slug) مستخدم مسبقاً');
  }

  const now = new Date();
  const effectiveWelcome =
    input.welcomeMessage?.trim() ||
    `أهلاً وسهلاً بكم في ${input.name} — نتمنى لكم أطيب الأوقات!`;

  return db.transaction(async (tx) => {
    // 1. Insert tenant
    const [tenantInsert] = await tx.insert(tenants).values({
      slug: input.slug,
      name: input.name,
      ownerUserId: owner.id,
      status: 'active',
      plan: input.plan,
      maxRooms: input.maxRooms,
      maxOnline: input.maxOnline,
      maxStorageMb: input.maxStorageMb,
      createdAt: now,
      updatedAt: now,
    });
    const tenantId = Number(tenantInsert.insertId);

    // 2. Insert 6 default rank tiers
    let ownerRankId: number | null = null;
    for (const tier of DEFAULT_RANK_TIERS) {
      const [rankInsert] = await tx.insert(tenantRanks).values({
        tenantId,
        keyName: tier.keyName,
        nameAr: tier.nameAr,
        weight: tier.weight,
        color: tier.color,
        badgeIcon: tier.badgeIcon,
        permissionsMask: serializePermissionsMask(tier.mask),
        permissionsJson: decodePermissions(tier.mask),
        isSystem: tier.isSystem,
        createdAt: now,
      });
      if (tier.keyName === 'owner') {
        ownerRankId = Number(rankInsert.insertId);
      }
    }

    // 3. Insert 3 permanent rooms + 5 room_mics slots (0..4) per room = 15 rows
    const defaultRooms = [
      {
        name: 'الغرفة العامة',
        description: 'الردهة الرئيسية للترحيب والدردشة العامة لجميع الأعضاء والزوار',
        welcomeMessage: effectiveWelcome,
        isDefault: true,
        color: input.primaryColor,
      },
      {
        name: 'غرفة المسابقات والفعاليات',
        description: 'مسابقات ثقافية، عجلة الحظ، وجوائز يومية للأعضاء المتفاعلين',
        welcomeMessage: 'أهلاً بكم في ساحة المسابقات والتحديات المباشرة!',
        isDefault: false,
        color: '#a855f7',
      },
      {
        name: 'ركن الصوتيات والمايكات',
        description: 'مساحة حرة للنقاش الصوتي والمايكات المباشرة',
        welcomeMessage: 'المايكات مفتوحة للجميع — التزموا بآداب الحوار',
        isDefault: false,
        color: '#10b981',
      },
    ];

    let defaultRoomId = 0;
    let totalMics = 0;

    for (const roomCfg of defaultRooms) {
      const [roomInsert] = await tx.insert(rooms).values({
        tenantId,
        name: roomCfg.name,
        description: roomCfg.description,
        welcomeMessage: roomCfg.welcomeMessage,
        isPasswordProtected: false,
        minLikes: 0,
        maxUsers: Math.min(input.maxOnline, 200),
        voiceEnabled: true,
        micMinLikes: 0,
        isTemporary: false,
        isFrozen: false,
        isDefault: roomCfg.isDefault,
        color: roomCfg.color,
        lastActivityAt: now,
        createdAt: now,
      });
      const roomId = Number(roomInsert.insertId);
      if (roomCfg.isDefault) {
        defaultRoomId = roomId;
      }

      const micValues = Array.from({ length: 5 }, (_, slotIndex) => ({
        tenantId,
        roomId,
        slotIndex,
        holderMemberId: null,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: now,
      }));
      await tx.insert(roomMics).values(micValues);
      totalMics += micValues.length;
    }

    // 4. Direct insert into tenant_settings (updateSettings only updates existing rows)
    await tx.insert(tenantSettings).values({
      tenantId,
      chatTitle: input.name,
      welcomeMessage: effectiveWelcome,
      themePreset: input.themePreset,
      primaryColor: input.primaryColor,
      accentColor: input.accentColor,
      bgColor: input.bgColor,
      allowGuests: true,
      allowRegistration: true,
      defaultRoomId,
      rulesJson: {
        sections: [
          {
            title: 'القوانين العامة للأعضاء والزوار',
            items: [
              'احترام جميع الأعضاء والزوار والالتزام بأدب الحوار.',
              'يُمنع نشر الروابط الإعلانية أو الترويج لشاتات أخرى.',
              'يُمنع انتحال شخصيات الإدارة أو الأعضاء.',
            ],
          },
          {
            title: 'قوانين المراقبين والإدارة',
            items: [
              'التدرج في الإجراءات من التنبيه إلى الكتم قبل الطرد أو الباند.',
              'تسجيل سبب واضح لكل إجراء إشرافي في سجل التدقيق.',
            ],
          },
          {
            title: 'سياسة المايكات والصوتيات',
            items: [
              'الالتزام بالهدوء وعدم التشويش أثناء استلام المايك.',
              'يحق للمراقب سحب المايك عند المخالفة.',
            ],
          },
          {
            title: 'سياسة الحائط والصور',
            items: ['رفع الصور اللائقة فقط؛ الصور المخالفة تُحذف فوراً.'],
          },
        ],
      },
      staffLoginTitle: `بوابة دخول طاقم إدارة ${input.name}`,
      staffLoginSubtitle: 'مخصصة للمالك والمراقبين والسوابر المصرح لهم فقط',
      staffLoginShowRoster: true,
      likeCooldownHours: 24,
      updatedAt: now,
    });

    // 5. 4 default gifts
    const defaultGifts = [
      {
        name: 'تاج السلطان',
        iconEmoji: '👑',
        pointsValue: 100,
        animationStyle: 'royal-gold',
      },
      {
        name: 'وردة جورية',
        iconEmoji: '🌹',
        pointsValue: 25,
        animationStyle: 'petals',
      },
      {
        name: 'قهوة عربية',
        iconEmoji: '☕',
        pointsValue: 15,
        animationStyle: 'warm-steam',
      },
      {
        name: 'سيارة فارهة',
        iconEmoji: '🏎️',
        pointsValue: 250,
        animationStyle: 'turbo',
      },
    ];
    await tx.insert(gifts).values(
      defaultGifts.map((g) => ({
        tenantId,
        name: g.name,
        iconEmoji: g.iconEmoji,
        pointsValue: g.pointsValue,
        animationStyle: g.animationStyle,
        isActive: true,
        createdAt: now,
      }))
    );

    // 5b. Default 20 luxury animated Name Gifts
    await tx.insert(tenantNameGifts).values(
      DEFAULT_NAME_GIFTS_PACK.map((ng) => ({
        tenantId,
        name: ng.name,
        mediaId: null,
        imageUrl: ng.imageUrl,
        category: ng.category,
        pricePoints: ng.pricePoints,
        builtInKey: ng.builtInKey,
        sortOrder: ng.sortOrder,
        isActive: true,
        createdAt: now,
      }))
    );

    // 6. 2 Arabic word filters
    const starterFilters = [
      {
        pattern: 'سبام اعلاني',
        matchType: 'substring' as const,
        action: 'replace' as const,
      },
      {
        pattern: 'احتيال مالي',
        matchType: 'substring' as const,
        action: 'block' as const,
      },
    ];
    await tx.insert(wordFilters).values(
      starterFilters.map((wf) => ({
        tenantId,
        pattern: wf.pattern,
        normalizedPattern: normalizeArabicText(wf.pattern),
        matchType: wf.matchType,
        action: wf.action,
        replacement: '***',
        muteDurationMinutes: null,
        isActive: true,
        createdAt: now,
      }))
    );

    // 7. 1 starter banner
    await tx.insert(banners).values({
      tenantId,
      title: `مرحباً بكم في ${input.name}`,
      placement: 'login_top',
      linkUrl: `/c/${input.slug}/rules`,
      sortOrder: 1,
      isActive: true,
      createdAt: now,
    });

    // 8. Owner tenant_members row
    const ownerUsernameNorm = owner.username.trim().toLowerCase();
    const [ownerMemberInsert] = await tx.insert(tenantMembers).values({
      tenantId,
      platformUserId: owner.id,
      username: ownerUsernameNorm,
      usernameNormalized: ownerUsernameNorm,
      nickname: owner.displayName,
      nicknameNormalized: normalizeArabicIdentifier(owner.displayName),
      decoratedNick: `👑 ${owner.displayName}`,
      isGuest: false,
      isActive: true,
      rankId: ownerRankId,
      nickColor: '#f59e0b',
      msgColor: '#fef3c7',
      isFeaturedVip: true,
      statusBio: 'مؤسس وصاحب الشات',
      country: 'SA',
      likesCount: 0,
      points: 500,
      currentRoomId: defaultRoomId,
      previousNicksJson: [owner.displayName],
      lastSeenAt: null,
      createdAt: now,
    });
    const ownerMemberId = Number(ownerMemberInsert.insertId);

    // 9. Audit log entry
    await tx.insert(auditLogs).values({
      tenantId,
      actorPlatformUserId: input.actor.userId,
      actorMemberId: null,
      actorLabel: input.actor.displayName,
      action: 'platform.tenant.create',
      targetType: 'tenant',
      targetId: String(tenantId),
      targetLabel: input.slug,
      reason: `منح شات جديد للمالك ${owner.displayName}`,
      metadataJson: {
        name: input.name,
        slug: input.slug,
        ownerUserId: owner.id,
        ownerUsername: owner.username,
        ownerMemberId,
        plan: input.plan,
        maxRooms: input.maxRooms,
        maxOnline: input.maxOnline,
        maxStorageMb: input.maxStorageMb,
      },
      createdAt: now,
    });

    const [createdTenant] = await tx
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    return {
      tenant: createdTenant,
      shareUrl: `/c/${input.slug}`,
      adminUrl: `/c/${input.slug}/admin`,
      defaultRoomId,
      counts: {
        ranks: DEFAULT_RANK_TIERS.length,
        rooms: defaultRooms.length,
        roomMics: totalMics,
        gifts: defaultGifts.length,
        wordFilters: starterFilters.length,
        banners: 1,
      },
    };
  });
}
