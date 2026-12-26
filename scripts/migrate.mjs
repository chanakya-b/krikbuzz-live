// Applies migrations safely on hosted PostgreSQL, and costs almost nothing when there are none to apply.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');

/** Reads Prisma's own record. Launching its command line takes many seconds on a small instance, so only do that when needed. */
async function upToDate() {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ log: [] });
  try {
    const rows = await prisma.$queryRaw`SELECT migration_name AS name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    const applied = new Set(rows.map((r) => r.name));
    return readdirSync(path.join(root, 'prisma/migrations'), { withFileTypes: true }).every((d) => !d.isDirectory() || applied.has(d.name));
  } catch {
    return false; // a new database, or one that cannot be read: let Prisma decide and report
  } finally {
    await prisma.$disconnect();
  }
}

export async function migrate() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set.');
  if (await upToDate()) return console.log('Database schema is up to date.');
  const url = new URL(process.env.DATABASE_URL);
  // Neon's pooled address shares connections between clients, so a migration's session lock can outlive
  // the migration and block every later deploy. The same host without "-pooler" connects directly.
  if (url.hostname.endsWith('.neon.tech')) url.hostname = url.hostname.replace('-pooler.', '.');
  const { status } = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: root, stdio: 'inherit',
    // One service runs migrations, one deploy at a time, so the lock protects nothing here and can only get stuck.
    env: { ...process.env, DATABASE_URL: url.toString(), PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: '1' },
  });
  if (status !== 0) throw new Error('Migration failed.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await migrate().catch((err) => { console.error(err.message); process.exit(1); });
}
