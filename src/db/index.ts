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

  return mysql.createPool({
    host,
    port,
    user,
    password,
    database,
    connectionLimit: 25,
    waitForConnections: true,
    queueLimit: 0,
    enableKeepAlive: true,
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
