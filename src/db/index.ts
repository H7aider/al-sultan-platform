import fs from 'node:fs';
import path from 'node:path';
import mysql, { type Pool } from 'mysql2/promise';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import { schema } from './schema';

function ensureEnvLoaded(): void {
  if (!process.env.TIDB_HOST) {
    const envLocalPath = path.resolve(process.cwd(), '.env.local');
    if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envLocalPath);
    }
  }
}

export function resolveTiDbPoolLimit(
  env: Record<string, string | undefined> = process.env
): number {
  const rawLimit = env.TIDB_POOL_LIMIT;
  if (rawLimit !== undefined && rawLimit.trim() !== '') {
    const parsed = Number(rawLimit);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.min(25, Math.max(1, Math.trunc(parsed)));
    }
  }
  return env.VERCEL ? 5 : 25;
}

const TRANSIENT_DB_ERROR_CODES = new Set([
  'ECONNRESET',
  'PROTOCOL_CONNECTION_LOST',
  'ETIMEDOUT',
  'EPIPE',
]);

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && TRANSIENT_DB_ERROR_CODES.has(code)) {
    return true;
  }
  const cause = (err as { cause?: unknown }).cause;
  return cause ? isTransientDbError(cause) : false;
}

export async function withDbRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientDbError(err)) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
  throw lastErr;
}

declare global {
  var __alSultanPool: Pool | undefined;
  var __alSultanDb: MySql2Database<typeof schema> | undefined;
}

function createPool(): Pool {
  ensureEnvLoaded();
  const host = process.env.TIDB_HOST || 'gateway01.ap-northeast-1.prod.aws.tidbcloud.com';
  const port = Number(process.env.TIDB_PORT || 4000);
  const user = process.env.TIDB_USER || '';
  const password = process.env.TIDB_PASSWORD || '';
  const database = process.env.TIDB_DATABASE || 'al_sultan';
  const connectionLimit = resolveTiDbPoolLimit(process.env);

  return mysql.createPool({
    host,
    port,
    user,
    password,
    database,
    connectionLimit,
    waitForConnections: true,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    charset: 'utf8mb4',
    ssl: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
  });
}

export function getPool(): Pool {
  if (!globalThis.__alSultanPool) {
    globalThis.__alSultanPool = createPool();
  }
  return globalThis.__alSultanPool;
}

export function getDb(): MySql2Database<typeof schema> {
  if (!globalThis.__alSultanDb) {
    globalThis.__alSultanDb = drizzle(getPool(), { schema, mode: 'default' });
  }
  return globalThis.__alSultanDb;
}

export const pool: Pool = getPool();
export const db: MySql2Database<typeof schema> = getDb();

export async function closeDbPool(): Promise<void> {
  if (globalThis.__alSultanPool) {
    const activePool = globalThis.__alSultanPool;
    globalThis.__alSultanPool = undefined;
    globalThis.__alSultanDb = undefined;
    await activePool.end();
  }
}
