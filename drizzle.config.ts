import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'drizzle-kit';

const envLocalPath = path.resolve(process.cwd(), '.env.local');
if (!process.env.TIDB_HOST && fs.existsSync(envLocalPath)) {
  process.loadEnvFile(envLocalPath);
}

export default defineConfig({
  dialect: 'mysql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    host: process.env.TIDB_HOST || 'gateway01.ap-northeast-1.prod.aws.tidbcloud.com',
    port: Number(process.env.TIDB_PORT || 4000),
    user: process.env.TIDB_USER || '',
    password: process.env.TIDB_PASSWORD || '',
    database: process.env.TIDB_DATABASE || 'al_sultan',
    ssl: {
      rejectUnauthorized: true,
    },
  },
  verbose: true,
  strict: true,
});
