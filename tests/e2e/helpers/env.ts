import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function loadLocalEnvIfNeeded(): void {
  if (process.env.TIDB_PASSWORD && process.env.TIDB_USER) return;
  const envLocalPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envLocalPath)) return;
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envLocalPath);
    return;
  }
  const raw = fs.readFileSync(envLocalPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadLocalEnvIfNeeded();

export const BASE_URL = (
  process.env.E2E_BASE_URL || 'http://127.0.0.1:3000'
).replace(/\/+$/, '');

export function isHttpsTarget(): boolean {
  return BASE_URL.toLowerCase().startsWith('https://');
}

const RUN_TOKEN = `${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
let seqCounter = 0;

export function uniqueId(prefix = 'e2e'): string {
  seqCounter += 1;
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'e2e';
  return `${cleanPrefix}_${RUN_TOKEN}_${seqCounter}`;
}

export function uniqueSlug(prefix = 'e2e'): string {
  seqCounter += 1;
  const cleanPrefix =
    prefix
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/^-+|-+$/g, '') || 'e2e';
  const rand = randomBytes(3).toString('hex');
  return `${cleanPrefix}-${Date.now().toString(36)}-${seqCounter}-${rand}`.slice(
    0,
    56
  );
}

export interface PlatformCredential {
  username: string;
  password: string;
  role: 'super_admin' | 'support' | 'owner';
  displayName: string;
}

export const SEEDED_PLATFORM_USERS = {
  superAdmin: {
    username: process.env.E2E_SUPER_ADMIN_USER || 'sultan',
    password: process.env.E2E_SUPER_ADMIN_PASS || 'SultanAdmin#2026',
    role: 'super_admin' as const,
    displayName: 'السلطان - المدير الأعلى',
  },
  support: {
    username: process.env.E2E_SUPPORT_USER || 'support_ali',
    password: process.env.E2E_SUPPORT_PASS || 'SupportAli#2026',
    role: 'support' as const,
    displayName: 'علي - دعم فني المنصة',
  },
  ownerFahad: {
    username: process.env.E2E_OWNER_FAHAD_USER || 'owner_fahad',
    password: process.env.E2E_OWNER_FAHAD_PASS || 'OwnerFahad#2026',
    role: 'owner' as const,
    displayName: 'فهد العراقي',
  },
  ownerNoor: {
    username: process.env.E2E_OWNER_NOOR_USER || 'owner_noor',
    password: process.env.E2E_OWNER_NOOR_PASS || 'OwnerNoor#2026',
    role: 'owner' as const,
    displayName: 'نور الشام',
  },
};

export const SEEDED_MEMBER_PASSWORD =
  process.env.E2E_MEMBER_PASSWORD || 'MemberPass#2026';

export const SEEDED_TENANTS = {
  sultanVip: {
    slug: 'sultan-vip',
    name: 'شات السلطان الملكي',
    ownerUsername: SEEDED_PLATFORM_USERS.ownerFahad.username,
    moderatorUsername: 'mod_sultan',
    vipUsername: 'vip_sultan',
    memberZaidUsername: 'zaid_vip',
    memberReemUsername: 'reem_chat',
  },
  baghdadNights: {
    slug: 'baghdad-nights',
    name: 'شات ليالي بغداد',
    ownerUsername: SEEDED_PLATFORM_USERS.ownerNoor.username,
    moderatorUsername: 'mod_baghdad',
    vipUsername: 'vip_baghdad',
    memberKaramUsername: 'karam_baghdad',
    memberLaylaUsername: 'layla_nights',
  },
} as const;

export const PLATFORM_COOKIE_NAME = 'alsultan_platform_session';

export function tenantCookieName(slug: string): string {
  return `alsultan_tenant_${slug.trim().toLowerCase()}`;
}

export const FORBIDDEN_SECRET_PATTERNS: readonly string[] = Array.from(
  new Set(
    [
      process.env.E2E_TIDB_PASSWORD || process.env.TIDB_PASSWORD || '',
      process.env.E2E_TIDB_USER || process.env.TIDB_USER || '',
      'TIDB_PASSWORD=',
      'AUTH_SECRET=',
      'at Object.<anonymous>',
    ].filter(Boolean)
  )
);
