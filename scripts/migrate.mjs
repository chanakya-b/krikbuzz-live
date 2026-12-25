// Applies migrations safely on hosted PostgreSQL.
import { spawnSync } from 'node:child_process';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const url = new URL(process.env.DATABASE_URL);
// Neon's pooled address shares connections between clients, so a migration's session lock can outlive
// the migration and block every later deploy. The same host without "-pooler" connects directly.
if (url.hostname.endsWith('.neon.tech')) url.hostname = url.hostname.replace('-pooler.', '.');

const { status } = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
  stdio: 'inherit',
  // One service runs migrations, one deploy at a time, so the lock protects nothing here and can only get stuck.
  env: { ...process.env, DATABASE_URL: url.toString(), PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: '1' },
});
process.exit(status ?? 1);
