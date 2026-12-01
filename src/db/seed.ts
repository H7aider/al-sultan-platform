import bcrypt from 'bcryptjs';
import { and, eq, inArray } from 'drizzle-orm';
import { closeDbPool, db } from './index';
import {
  banners,
  gifts,
  platformUsers,
  roomMics,
  rooms,
  tenantMembers,
  tenantRanks,
  tenants,
  tenantSettings,
  wordFilters,
} from './schema';
import {
  decodePermissions,
  DEFAULT_RANK_TIERS,
  serializePermissionsMask,
} from '../lib/permissions';
import { normalizeArabicIdentifier, normalizeArabicText } from '../lib/arabic';

async function upsertPlatformUser(input: {
  username: string;
  displayName: string;
  email: string;
  passwordPlain: string;
  role: 'super_admin' | 'support' | 'owner';
}): Promise<number> {
  const now = new Date();
  const normalizedUsername = input.username.trim().toLowerCase();
  const [existing] = await db
    .select()
    .from(platformUsers)
    .where(eq(platformUsers.username, normalizedUsername))
    .limit(1);

  if (existing) {
    return existing.id;
  }

  const passwordHash = await bcrypt.hash(input.passwordPlain, 10);
  const [res] = await db.insert(platformUsers).values({
    username: normalizedUsername,
    displayName: input.displayName,
    email: input.email,
    passwordHash,
    role: input.role,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  return Number(res.insertId);
}

async function ensureTenant(input: {
  slug: string;
  name: string;
  ownerUserId: number;
}): Promise<number> {
  const now = new Date();
  const [existing] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.slug, input.slug))
    .limit(1);

  if (existing) {
    return existing.id;
  }

  const [res] = await db.insert(tenants).values({
    slug: input.slug,
    name: input.name,
    ownerUserId: input.ownerUserId,
    status: 'active',
    plan: 'royal',
    maxRooms: 25,
    maxOnline: 500,
    maxStorageMb: 512,
    createdAt: now,
    updatedAt: now,
  });

  return Number(res.insertId);
}

async function seedTenantWorkspace(cfg: {
  slug: string;
  name: string;
  ownerUserId: number;
  ownerUsername: string;
  ownerNickname: string;
  themePreset: string;
  primaryColor: string;
  accentColor: string;
  bgColor: string;
  welcomeMessage: string;
  bannerTitle: string;
  members: Array<{
    username: string;
    nickname: string;
    rankKey: 'moderator' | 'vip' | 'member';
    nickColor: string;
    country: string;
  }>;
}): Promise<void> {
  const now = new Date();
  const tenantId = await ensureTenant({
    slug: cfg.slug,
    name: cfg.name,
    ownerUserId: cfg.ownerUserId,
  });

  // 1. Default 6 ranks
  const rankMap = new Map<string, number>();
  for (const tier of DEFAULT_RANK_TIERS) {
    const [existingRank] = await db
      .select()
      .from(tenantRanks)
      .where(and(eq(tenantRanks.tenantId, tenantId), eq(tenantRanks.keyName, tier.keyName)))
      .limit(1);

    if (existingRank) {
      rankMap.set(tier.keyName, existingRank.id);
    } else {
      const [rRes] = await db.insert(tenantRanks).values({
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
      rankMap.set(tier.keyName, Number(rRes.insertId));
    }
  }

  // 2. Three permanent rooms + 5 room_mics slots each
  const defaultRooms = [
    {
      name: 'الغرفة العامة',
      description: 'الردهة الرئيسية للترحيب والدردشة العامة لجميع الأعضاء والزوار',
      welcomeMessage: cfg.welcomeMessage,
      isDefault: true,
      color: cfg.primaryColor,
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

  let defaultRoomId: number | null = null;
  for (const roomCfg of defaultRooms) {
    const [existingRoom] = await db
      .select()
      .from(rooms)
      .where(and(eq(rooms.tenantId, tenantId), eq(rooms.name, roomCfg.name)))
      .limit(1);

    let roomId: number;
    if (existingRoom) {
      roomId = existingRoom.id;
    } else {
      const [roomRes] = await db.insert(rooms).values({
        tenantId,
        name: roomCfg.name,
        description: roomCfg.description,
        welcomeMessage: roomCfg.welcomeMessage,
        isPasswordProtected: false,
        minLikes: 0,
        maxUsers: 100,
        voiceEnabled: true,
        micMinLikes: 0,
        isTemporary: false,
        isFrozen: false,
        isDefault: roomCfg.isDefault,
        color: roomCfg.color,
        lastActivityAt: now,
        createdAt: now,
      });
      roomId = Number(roomRes.insertId);
    }

    if (roomCfg.isDefault) {
      defaultRoomId = roomId;
    }

    for (let slot = 0; slot < 5; slot++) {
      const [existingSlot] = await db
        .select()
        .from(roomMics)
        .where(
          and(
            eq(roomMics.tenantId, tenantId),
            eq(roomMics.roomId, roomId),
            eq(roomMics.slotIndex, slot)
          )
        )
        .limit(1);

      if (!existingSlot) {
        await db.insert(roomMics).values({
          tenantId,
          roomId,
          slotIndex: slot,
          holderMemberId: null,
          isMutedByMod: false,
          isSpeaking: false,
          updatedAt: now,
        });
      }
    }
  }

  // 3. Tenant settings (rules + staff login config)
  const [existingSettings] = await db
    .select()
    .from(tenantSettings)
    .where(eq(tenantSettings.tenantId, tenantId))
    .limit(1);

  if (!existingSettings) {
    await db.insert(tenantSettings).values({
      tenantId,
      chatTitle: cfg.name,
      welcomeMessage: cfg.welcomeMessage,
      themePreset: cfg.themePreset,
      primaryColor: cfg.primaryColor,
      accentColor: cfg.accentColor,
      bgColor: cfg.bgColor,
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
            items: [
              'رفع الصور اللائقة فقط؛ الصور المخالفة تُحذف فوراً.',
            ],
          },
        ],
      },
      staffLoginTitle: `بوابة دخول طاقم إدارة ${cfg.name}`,
      staffLoginSubtitle: 'مخصصة للمالك والمراقبين والسوابر المصرح لهم فقط',
      staffLoginShowRoster: true,
      likeCooldownHours: 24,
      updatedAt: now,
    });
  }

  // 4. Gifts (4 per tenant)
  const defaultGifts = [
    { name: 'تاج السلطان', iconEmoji: '👑', pointsValue: 100, animationStyle: 'royal-gold' },
    { name: 'وردة جورية', iconEmoji: '🌹', pointsValue: 25, animationStyle: 'petals' },
    { name: 'قهوة عربية', iconEmoji: '☕', pointsValue: 15, animationStyle: 'warm-steam' },
    { name: 'سيارة فارهة', iconEmoji: '🏎️', pointsValue: 250, animationStyle: 'turbo' },
  ];
  for (const giftCfg of defaultGifts) {
    const [existingGift] = await db
      .select()
      .from(gifts)
      .where(and(eq(gifts.tenantId, tenantId), eq(gifts.name, giftCfg.name)))
      .limit(1);
    if (!existingGift) {
      await db.insert(gifts).values({
        tenantId,
        name: giftCfg.name,
        iconEmoji: giftCfg.iconEmoji,
        pointsValue: giftCfg.pointsValue,
        animationStyle: giftCfg.animationStyle,
        isActive: true,
        createdAt: now,
      });
    }
  }

  // 5. Arabic word filters (2 per tenant)
  const defaultFilters = [
    {
      pattern: 'سبام اعلاني',
      legacyPattern: 'سبام_اعلاني',
      matchType: 'substring' as const,
      action: 'replace' as const,
      muteDurationMinutes: null,
    },
    {
      pattern: 'احتيال مالي',
      legacyPattern: 'احتيال_مالي',
      matchType: 'substring' as const,
      action: 'block' as const,
      muteDurationMinutes: null,
    },
  ];
  for (const wf of defaultFilters) {
    const norm = normalizeArabicText(wf.pattern);
    const legacyNorm = normalizeArabicText(wf.legacyPattern);
    const [existingFilter] = await db
      .select()
      .from(wordFilters)
      .where(
        and(
          eq(wordFilters.tenantId, tenantId),
          inArray(wordFilters.normalizedPattern, [norm, legacyNorm])
        )
      )
      .limit(1);
    if (!existingFilter) {
      await db.insert(wordFilters).values({
        tenantId,
        pattern: wf.pattern,
        normalizedPattern: norm,
        matchType: wf.matchType,
        action: wf.action,
        replacement: '***',
        muteDurationMinutes: wf.muteDurationMinutes,
        isActive: true,
        createdAt: now,
      });
    } else if (
      existingFilter.pattern !== wf.pattern ||
      existingFilter.normalizedPattern !== norm
    ) {
      await db
        .update(wordFilters)
        .set({
          pattern: wf.pattern,
          normalizedPattern: norm,
        })
        .where(
          and(eq(wordFilters.tenantId, tenantId), eq(wordFilters.id, existingFilter.id))
        );
    }
  }

  // 6. Sample Banner
  const [existingBanner] = await db
    .select()
    .from(banners)
    .where(and(eq(banners.tenantId, tenantId), eq(banners.title, cfg.bannerTitle)))
    .limit(1);
  if (!existingBanner) {
    await db.insert(banners).values({
      tenantId,
      title: cfg.bannerTitle,
      placement: 'login_top',
      linkUrl: `/c/${cfg.slug}/rules`,
      sortOrder: 1,
      isActive: true,
      createdAt: now,
    });
  }

  // 7. Owner member + distinct tenant members
  const memberPasswordHash = await bcrypt.hash('MemberPass#2026', 10);
  const ownerNormUser = cfg.ownerUsername.trim().toLowerCase();
  const [existingOwnerMember] = await db
    .select()
    .from(tenantMembers)
    .where(
      and(
        eq(tenantMembers.tenantId, tenantId),
        eq(tenantMembers.usernameNormalized, ownerNormUser)
      )
    )
    .limit(1);

  if (!existingOwnerMember) {
    await db.insert(tenantMembers).values({
      tenantId,
      platformUserId: cfg.ownerUserId,
      username: ownerNormUser,
      usernameNormalized: ownerNormUser,
      nickname: cfg.ownerNickname,
      nicknameNormalized: normalizeArabicIdentifier(cfg.ownerNickname),
      decoratedNick: `👑 ${cfg.ownerNickname}`,
      passwordHash: memberPasswordHash,
      isGuest: false,
      isActive: true,
      rankId: rankMap.get('owner') ?? null,
      nickColor: '#f59e0b',
      msgColor: '#fef3c7',
      isFeaturedVip: true,
      statusBio: 'مؤسس وصاحب الشات',
      country: 'SA',
      likesCount: 150,
      points: 1000,
      currentRoomId: defaultRoomId,
      createdAt: now,
    });
  }

  for (const m of cfg.members) {
    const normUser = m.username.trim().toLowerCase();
    const [existingMem] = await db
      .select()
      .from(tenantMembers)
      .where(
        and(
          eq(tenantMembers.tenantId, tenantId),
          eq(tenantMembers.usernameNormalized, normUser)
        )
      )
      .limit(1);

    if (!existingMem) {
      await db.insert(tenantMembers).values({
        tenantId,
        username: normUser,
        usernameNormalized: normUser,
        nickname: m.nickname,
        nicknameNormalized: normalizeArabicIdentifier(m.nickname),
        decoratedNick: m.nickname,
        passwordHash: memberPasswordHash,
        isGuest: false,
        isActive: true,
        rankId: rankMap.get(m.rankKey) ?? null,
        nickColor: m.nickColor,
        msgColor: '#f1f5f9',
        isFeaturedVip: m.rankKey === 'vip',
        country: m.country,
        likesCount: m.rankKey === 'vip' ? 40 : 12,
        points: m.rankKey === 'vip' ? 250 : 50,
        currentRoomId: defaultRoomId,
        createdAt: now,
      });
    }
  }
}

async function seed(): Promise<void> {
  const superAdminId = await upsertPlatformUser({
    username: 'sultan',
    displayName: 'السلطان - المدير الأعلى',
    email: 'sultan@alsultan.chat',
    passwordPlain: 'SultanAdmin#2026',
    role: 'super_admin',
  });

  await upsertPlatformUser({
    username: 'support_ali',
    displayName: 'علي - دعم فني المنصة',
    email: 'support.ali@alsultan.chat',
    passwordPlain: 'SupportAli#2026',
    role: 'support',
  });

  const ownerFahadId = await upsertPlatformUser({
    username: 'owner_fahad',
    displayName: 'فهد العراقي',
    email: 'fahad@alsultan.chat',
    passwordPlain: 'OwnerFahad#2026',
    role: 'owner',
  });

  const ownerNoorId = await upsertPlatformUser({
    username: 'owner_noor',
    displayName: 'نور الشام',
    email: 'noor@alsultan.chat',
    passwordPlain: 'OwnerNoor#2026',
    role: 'owner',
  });

  await seedTenantWorkspace({
    slug: 'sultan-vip',
    name: 'شات السلطان الملكي',
    ownerUserId: ownerFahadId,
    ownerUsername: 'owner_fahad',
    ownerNickname: 'فهد السلطان',
    themePreset: 'royal-dark',
    primaryColor: '#d97706',
    accentColor: '#6366f1',
    bgColor: '#0f172a',
    welcomeMessage: 'أهلاً وسهلاً بكم في شات السلطان الملكي — نرحب بالجميع!',
    bannerTitle: 'مهرجان السلطان الترحيبي — مسابقات وجوائز يومية',
    members: [
      {
        username: 'mod_sultan',
        nickname: 'مراقب السلطان',
        rankKey: 'moderator',
        nickColor: '#10b981',
        country: 'SA',
      },
      {
        username: 'vip_sultan',
        nickname: 'أميرة السلطان',
        rankKey: 'vip',
        nickColor: '#ec4899',
        country: 'KW',
      },
      {
        username: 'zaid_vip',
        nickname: 'زيد الملكي',
        rankKey: 'member',
        nickColor: '#38bdf8',
        country: 'IQ',
      },
      {
        username: 'reem_chat',
        nickname: 'ريم الخليج',
        rankKey: 'member',
        nickColor: '#a78bfa',
        country: 'AE',
      },
    ],
  });

  await seedTenantWorkspace({
    slug: 'baghdad-nights',
    name: 'شات ليالي بغداد',
    ownerUserId: ownerNoorId,
    ownerUsername: 'owner_noor',
    ownerNickname: 'نور بغداد',
    themePreset: 'rose-banoota',
    primaryColor: '#e11d48',
    accentColor: '#8b5cf6',
    bgColor: '#1e1b2e',
    welcomeMessage: 'منورين شات ليالي بغداد — أحلى لمة وأرقى صحبة!',
    bannerTitle: 'ليالي بغداد الساهرة — مسابقات الحائط والمايكات',
    members: [
      {
        username: 'mod_baghdad',
        nickname: 'مراقب دجلة',
        rankKey: 'moderator',
        nickColor: '#10b981',
        country: 'IQ',
      },
      {
        username: 'vip_baghdad',
        nickname: 'وردة الفرات',
        rankKey: 'vip',
        nickColor: '#f472b6',
        country: 'IQ',
      },
      {
        username: 'karam_baghdad',
        nickname: 'كرم البغدادي',
        rankKey: 'member',
        nickColor: '#38bdf8',
        country: 'IQ',
      },
      {
        username: 'layla_nights',
        nickname: 'ليلى الشام',
        rankKey: 'member',
        nickColor: '#c084fc',
        country: 'SY',
      },
    ],
  });

  console.log(
    `[db:seed] Seed complete (superAdminId=${superAdminId}, tenants: sultan-vip, baghdad-nights).`
  );
}

seed()
  .catch((err) => {
    console.error('[db:seed] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
