import { expect, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import {
  BASE_URL,
  PLATFORM_COOKIE_NAME,
  SEEDED_PLATFORM_USERS,
  tenantCookieName,
  uniqueId,
  uniqueSlug,
  type PlatformCredential,
} from './env';

export interface PlatformUserDTO {
  userId?: number;
  id?: number;
  username: string;
  displayName: string;
  email?: string | null;
  role: 'super_admin' | 'support' | 'owner';
  isActive?: boolean;
}

export interface PlatformLoginResult {
  ok: boolean;
  user: PlatformUserDTO;
  redirectTo: string;
}

export interface ProvisionedTenantDTO {
  id: number;
  slug: string;
  name: string;
  ownerUserId: number;
  status: 'active' | 'suspended' | 'archived';
  plan: string;
  maxRooms: number;
  maxOnline: number;
  maxStorageMb: number;
}

export interface ProvisionTenantResult {
  ok: boolean;
  tenant: ProvisionedTenantDTO;
  shareUrl: string;
  adminUrl: string;
  defaultRoomId: number;
  counts?: Record<string, number>;
}

export interface OverrideEnterResult {
  ok: boolean;
  redirectUrl: string;
  adminUrl: string | null;
  tenant: { id: number; slug: string; name: string };
  entryRole: string;
  roleKey: string;
  rankWeight: number;
  isPlatformOverride: boolean;
  isStealth: boolean;
}

export interface TenantSelfDTO {
  tenantId: number;
  slug: string;
  sessionId: string;
  memberId: number;
  username: string;
  nickname: string;
  decoratedNick: string;
  roleKey: string;
  rankNameAr: string;
  rankColor: string;
  rankBadgeIcon: string;
  rankWeight: number;
  permissionsMask: string;
  permissions: string[];
  isStealth: boolean;
  isGuest: boolean;
  isMutedUntil: string | null;
  isPlatformOverride: boolean;
  platformUserId: number | null;
  platformRole: 'super_admin' | 'support' | 'owner' | null;
  avatarMediaId: string | null;
  coverMediaId: string | null;
  nickColor: string;
  msgColor: string;
  msgBg: string | null;
  statusBio: string | null;
  country: string;
  pmDisabled: boolean;
  alertsDisabled: boolean;
  likesCount: number;
  points: number;
  currentRoomId: number | null;
}

export interface TenantAuthRawResponse {
  ok: boolean;
  slug: string;
  memberId: number;
  username?: string;
  nickname: string;
  roleKey: string;
  rankWeight: number;
  defaultRoomId?: number | null;
  isStealth?: boolean;
  canAdminPanel?: boolean;
  token: string;
}

export interface TenantAuthResult extends TenantAuthRawResponse {
  self: TenantSelfDTO;
}

export function extractSetCookieValue(
  response: APIResponse,
  cookieName: string
): string | null {
  const headers = response.headersArray();
  for (const h of headers) {
    if (h.name.toLowerCase() === 'set-cookie') {
      const match = new RegExp(`(?:^|,)\\s*${escapeRegex(cookieName)}=([^;]+)`).exec(
        h.value
      );
      if (match?.[1]) {
        const raw = match[1].trim();
        try {
          return decodeURIComponent(raw);
        } catch {
          return raw;
        }
      }
    }
  }
  return null;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tenantHeaders(
  token?: string,
  fingerprint = `e2e-fp-${uniqueId('fp')}`,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    'x-device-fingerprint': fingerprint,
    ...extra,
  };
  if (token) {
    headers['authorization'] = `Bearer ${token}`;
    const hasExplicitCookie = Object.keys(extra).some(
      (k) => k.toLowerCase() === 'cookie'
    );
    if (!hasExplicitCookie) {
      headers['cookie'] = '';
    }
  }
  return headers;
}

export async function apiPlatformLogin(
  request: APIRequestContext,
  creds: Pick<PlatformCredential, 'username' | 'password'> = SEEDED_PLATFORM_USERS.superAdmin
): Promise<{ result: PlatformLoginResult; cookieValue: string | null }> {
  const res = await request.post(`${BASE_URL}/api/platform/auth/login`, {
    data: {
      username: creds.username,
      password: creds.password,
    },
  });
  expect(res.status(), `Platform login failed for ${creds.username}`).toBe(200);
  const result = (await res.json()) as PlatformLoginResult;
  const cookieValue = extractSetCookieValue(res, PLATFORM_COOKIE_NAME);
  return { result, cookieValue };
}

export async function apiPlatformLogout(request: APIRequestContext): Promise<void> {
  const res = await request.post(`${BASE_URL}/api/platform/auth/logout`);
  expect(res.status()).toBe(200);
}

export async function createPlatformUserViaSuperAdmin(
  request: APIRequestContext,
  input: {
    role: 'owner' | 'support';
    username?: string;
    displayName?: string;
    email?: string | null;
    password?: string;
  }
): Promise<{
  user: PlatformUserDTO & { id: number };
  username: string;
  password: string;
}> {
  const username = input.username ?? uniqueId(input.role === 'support' ? 'sup' : 'own').slice(0, 28);
  const password = input.password ?? 'PlatformPass#2026';
  const displayName =
    input.displayName ??
    (input.role === 'support' ? `دعم ${username}` : `مالك ${username}`);

  const res = await request.post(`${BASE_URL}/api/platform/super-admin/users`, {
    data: {
      role: input.role,
      username,
      displayName,
      email: input.email ?? `${username}@e2e.alsultan.test`,
      password,
    },
  });
  expect(res.status(), `Create platform user failed (${username})`).toBe(201);
  const body = (await res.json()) as { ok: boolean; user: PlatformUserDTO & { id: number } };
  return { user: body.user, username, password };
}

export async function provisionTenantViaSuperAdmin(
  request: APIRequestContext,
  input: {
    name?: string;
    slug?: string;
    ownerUserId?: number;
    plan?: 'starter' | 'royal' | 'sultan' | 'enterprise';
    maxRooms?: number;
    maxOnline?: number;
    maxStorageMb?: number;
    themePreset?: 'royal-dark' | 'rose-banoota' | 'emerald-oasis' | 'midnight-indigo';
    welcomeMessage?: string | null;
  } = {}
): Promise<ProvisionTenantResult> {
  let ownerUserId = input.ownerUserId;
  if (!ownerUserId) {
    const usersRes = await request.get(`${BASE_URL}/api/platform/super-admin/users?role=owner`);
    expect(usersRes.status()).toBe(200);
    const usersData = (await usersRes.json()) as {
      users: Array<{ id: number; username: string; isActive: boolean }>;
    };
    const activeOwner =
      usersData.users.find((u) => u.username === SEEDED_PLATFORM_USERS.ownerFahad.username) ??
      usersData.users.find((u) => u.isActive);
    if (!activeOwner) {
      throw new Error('No active owner user found for tenant provisioning');
    }
    ownerUserId = activeOwner.id;
  }

  const slug = input.slug ?? uniqueSlug('chat');
  const name = input.name ?? `شات اختبار ${slug.slice(-6)}`;

  const res = await request.post(`${BASE_URL}/api/platform/super-admin/tenants`, {
    data: {
      name,
      slug,
      ownerUserId,
      plan: input.plan ?? 'royal',
      maxRooms: input.maxRooms ?? 25,
      maxOnline: input.maxOnline ?? 500,
      maxStorageMb: input.maxStorageMb ?? 512,
      themePreset: input.themePreset ?? 'royal-dark',
      welcomeMessage: input.welcomeMessage ?? `مرحباً بكم في ${name}`,
    },
  });
  expect(res.status(), `Provision tenant failed for slug=${slug}`).toBe(201);
  return (await res.json()) as ProvisionTenantResult;
}

export async function apiOverrideEnterTenant(
  request: APIRequestContext,
  tenantId: number,
  options: { stealth?: boolean; useOverrideEndpoint?: boolean } = {}
): Promise<{ result: OverrideEnterResult; cookieValue: string | null }> {
  const path = options.useOverrideEndpoint
    ? `${BASE_URL}/api/platform/tenants/${tenantId}/override-enter`
    : `${BASE_URL}/api/platform/tenants/${tenantId}/enter`;

  const res = await request.post(path, {
    data: options.stealth !== undefined ? { stealth: options.stealth } : {},
  });
  expect(res.status(), `Tenant enter failed for tenantId=${tenantId}`).toBe(200);
  const result = (await res.json()) as OverrideEnterResult;
  const cookieValue = extractSetCookieValue(res, tenantCookieName(result.tenant.slug));
  return { result, cookieValue };
}

async function hydrateTenantSelf(
  request: APIRequestContext,
  slug: string,
  raw: TenantAuthRawResponse,
  fingerprint: string
): Promise<TenantAuthResult> {
  expect(typeof raw.token, `Missing token in tenant auth response for ${slug}`).toBe('string');
  expect(raw.token.length, `Empty token in tenant auth response for ${slug}`).toBeGreaterThan(0);

  const meRes = await request.get(
    `${BASE_URL}/api/t/${encodeURIComponent(slug)}/auth/me`,
    {
      headers: tenantHeaders(raw.token, fingerprint),
    }
  );
  expect(
    meRes.ok(),
    `Hydrating /auth/me failed for ${slug} (status=${meRes.status()})`
  ).toBe(true);
  const meJson = (await meRes.json()) as { self?: TenantSelfDTO };
  expect(meJson.self, `Missing self in /auth/me response for ${slug}`).toBeDefined();

  return {
    ...raw,
    self: meJson.self as TenantSelfDTO,
  };
}

export async function apiTenantGuest(
  request: APIRequestContext,
  slug: string,
  nickname: string,
  options: { country?: string; deviceFingerprint?: string } = {}
): Promise<TenantAuthResult> {
  const fp = options.deviceFingerprint ?? `e2e-fp-${uniqueId('guest')}`;
  const res = await request.post(
    `${BASE_URL}/api/t/${encodeURIComponent(slug)}/auth/guest`,
    {
      headers: tenantHeaders(undefined, fp),
      data: {
        nickname,
        country: options.country ?? 'SA',
        deviceFingerprint: fp,
      },
    }
  );
  expect(res.status(), `Guest login failed for ${slug}/${nickname}`).toBe(201);
  const raw = (await res.json()) as TenantAuthRawResponse;
  return hydrateTenantSelf(request, slug, raw, fp);
}

export async function apiTenantRegister(
  request: APIRequestContext,
  slug: string,
  input: {
    username?: string;
    nickname?: string;
    password?: string;
    country?: string;
    deviceFingerprint?: string;
  } = {}
): Promise<TenantAuthResult & { username: string; password: string }> {
  const username = input.username ?? uniqueId('mem').slice(0, 28);
  const nickname = input.nickname ?? `عضو_${username.slice(-6)}`;
  const password = input.password ?? 'MemberPass#2026';
  const fp = input.deviceFingerprint ?? `e2e-fp-${uniqueId('reg')}`;

  const res = await request.post(
    `${BASE_URL}/api/t/${encodeURIComponent(slug)}/auth/register`,
    {
      headers: tenantHeaders(undefined, fp),
      data: {
        username,
        nickname,
        password,
        country: input.country ?? 'SA',
        deviceFingerprint: fp,
      },
    }
  );
  expect(res.status(), `Tenant register failed for ${slug}/${username}`).toBe(201);
  const raw = (await res.json()) as TenantAuthRawResponse;
  const hydrated = await hydrateTenantSelf(request, slug, raw, fp);
  return { ...hydrated, username, password };
}

export async function apiTenantLogin(
  request: APIRequestContext,
  slug: string,
  input: {
    username: string;
    password: string;
    isStealth?: boolean;
    deviceFingerprint?: string;
  }
): Promise<TenantAuthResult> {
  const fp = input.deviceFingerprint ?? `e2e-fp-${uniqueId('login')}`;
  const res = await request.post(
    `${BASE_URL}/api/t/${encodeURIComponent(slug)}/auth/login`,
    {
      headers: tenantHeaders(undefined, fp),
      data: {
        username: input.username,
        password: input.password,
        isStealth: Boolean(input.isStealth),
        deviceFingerprint: fp,
      },
    }
  );
  expect(res.status(), `Tenant login failed for ${slug}/${input.username}`).toBe(200);
  const raw = (await res.json()) as TenantAuthRawResponse;
  return hydrateTenantSelf(request, slug, raw, fp);
}

export async function apiTenantStaffLogin(
  request: APIRequestContext,
  slug: string,
  input: {
    username: string;
    password: string;
    isStealth?: boolean;
    deviceFingerprint?: string;
  }
): Promise<TenantAuthResult> {
  const fp = input.deviceFingerprint ?? `e2e-fp-${uniqueId('staff')}`;
  const res = await request.post(
    `${BASE_URL}/api/t/${encodeURIComponent(slug)}/auth/staff-login`,
    {
      headers: tenantHeaders(undefined, fp),
      data: {
        username: input.username,
        password: input.password,
        isStealth: Boolean(input.isStealth),
        deviceFingerprint: fp,
      },
    }
  );
  expect(res.status(), `Staff login failed for ${slug}/${input.username}`).toBe(200);
  const raw = (await res.json()) as TenantAuthRawResponse;
  return hydrateTenantSelf(request, slug, raw, fp);
}

export async function uiPlatformLogin(
  page: Page,
  creds: Pick<PlatformCredential, 'username' | 'password'>
): Promise<void> {
  await page.goto('/platform/login');
  await page.locator('input[name="username"]').fill(creds.username);
  await page.locator('input[name="password"]').fill(creds.password);
  await page.getByRole('button', { name: 'دخول إلى البوابة' }).click();
  await page.waitForURL(/\/platform\/(super-admin|support|owner)/, {
    timeout: 20_000,
  });
}

export async function uiTenantGuestLogin(
  page: Page,
  slug: string,
  nickname: string
): Promise<void> {
  await page.goto(`/c/${encodeURIComponent(slug)}`);
  const guestTab = page.getByTestId('tab-guest');
  if (await guestTab.isVisible()) {
    await guestTab.click();
  }
  await page
    .getByPlaceholder('أدخل اسمك المستعار في الدردشة...')
    .fill(nickname);
  await page.getByRole('button', { name: 'دخول كزائر' }).click();
  await page.getByTestId('chat-composer-input').waitFor({ state: 'visible', timeout: 20_000 });
}

export async function uiTenantMemberLogin(
  page: Page,
  slug: string,
  username: string,
  password: string,
  options: { stealth?: boolean } = {}
): Promise<void> {
  await page.goto(`/c/${encodeURIComponent(slug)}`);
  await page.getByTestId('tab-login').click();
  await page.getByPlaceholder('username').fill(username);
  await page.getByPlaceholder('••••••••').fill(password);
  if (options.stealth) {
    await page.locator('#stealth').check();
  }
  await page.locator('form').getByRole('button', { name: 'دخول الأعضاء' }).click();
  await page.getByTestId('chat-composer-input').waitFor({ state: 'visible', timeout: 20_000 });
}

export async function uiTenantRegister(
  page: Page,
  slug: string,
  input: { username: string; nickname: string; password: string }
): Promise<void> {
  await page.goto(`/c/${encodeURIComponent(slug)}`);
  await page.getByTestId('tab-register').click();
  await page.getByPlaceholder('ali_2026').fill(input.username);
  await page.getByPlaceholder('أبو سلطان').fill(input.nickname);
  await page.getByPlaceholder('6 أحرف فأكثر').fill(input.password);
  await page.getByPlaceholder('••••••••').fill(input.password);
  await page.getByRole('button', { name: 'إنشاء حساب والدخول' }).click();
  await page.getByTestId('chat-composer-input').waitFor({ state: 'visible', timeout: 20_000 });
}

export async function uiTenantStaffLogin(
  page: Page,
  slug: string,
  username: string,
  password: string,
  options: { stealth?: boolean; destination?: 'chat' | 'admin' } = {}
): Promise<void> {
  await page.goto(`/c/${encodeURIComponent(slug)}/staff-login`);
  await page.getByPlaceholder('staff_username').fill(username);
  await page.getByPlaceholder('••••••••').fill(password);
  if (options.stealth) {
    await page.getByLabel('الدخول بوضع مخفي (#stealth)').check();
  }
  if (options.destination === 'admin') {
    await page.getByRole('button', { name: 'لوحة إدارة الشات' }).click();
  } else {
    await page.getByRole('button', { name: 'الدخول إلى الشات' }).click();
  }
  await page.getByRole('button', { name: 'تسجيل دخول الطاقم' }).click();
  if (options.destination === 'admin') {
    await page.waitForURL(new RegExp(`/c/${escapeRegex(slug)}/admin`), {
      timeout: 20_000,
    });
  } else {
    await page.getByTestId('chat-composer-input').waitFor({ state: 'visible', timeout: 20_000 });
  }
}
