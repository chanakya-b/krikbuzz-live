import { defineConfig } from '@playwright/test';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const db = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/krikbuzz_test?schema=e2e';
// Its own API, database schema and web build, so it never touches the development server.
export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  workers: 4,
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:3100', channel: process.env.PW_CHANNEL || undefined, trace: 'retain-on-failure' },
  // Ending a match affects everyone watching it, so that test runs after the others.
  projects: [
    { name: 'main', testIgnore: /new-match/ },
    { name: 'new-match', testMatch: /new-match/, dependencies: ['main'] },
  ],
  webServer: [
    {
      command: 'pnpm db:migrate && pnpm dev:api', cwd: root, url: 'http://localhost:4100/api/health', timeout: 60_000,
      env: {
        DATABASE_URL: db, PORT: '4100', FRONTEND_URL: 'http://localhost:3100', SIMULATOR_NORMAL_DELAY_MS: '1000', SIMULATOR_WICKET_DELAY_MS: '1500', AI_PROVIDER: '', REDIS_URL: '',
        JWT_SECRET: 'e2e-secret-that-is-at-least-32-characters', ADMIN_EMAIL: 'admin@example.test', ADMIN_PASSWORD: 'admin-e2e-password', LOG_LEVEL: 'error',
      },
    },
    {
      command: 'npx next build && npx next start -p 3100', url: 'http://localhost:3100', timeout: 120_000,
      env: { NEXT_DIST_DIR: '.next-e2e', NEXT_PUBLIC_API_URL: 'http://localhost:4100', NEXT_PUBLIC_WS_URL: 'ws://localhost:4100' },
    },
  ],
});
