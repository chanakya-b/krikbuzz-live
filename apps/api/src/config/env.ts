import { z } from 'zod';

const blank = (v: unknown) => (v === '' ? undefined : v);
const int = (min: number, max: number, fallback: number) =>
  z.preprocess(blank, z.coerce.number().int().min(min).max(max).default(fallback));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(0, 65535, 4000),
  // One long-running server needs no pooler, and Neon's shares connections in ways that can strand a transaction.
  DATABASE_URL: z.string().min(1).transform((u) => u.replace(/-pooler(\.[^/@]*\.neon\.tech)/, '$1')),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  ADMIN_EMAIL: z.preprocess(blank, z.string().optional()),
  ADMIN_PASSWORD: z.preprocess(blank, z.string().min(8).optional()),
  /** Turns on the two public logins for evaluators. Not a secret: it is printed in the README. */
  EVALUATOR_PASSWORD: z.preprocess(blank, z.string().min(8).optional()),
  AI_PROVIDER: z.preprocess(blank, z.enum(['gemini', 'openai']).optional()),
  AI_API_KEY: z.preprocess(blank, z.string().optional()),
  AI_MODEL: z.preprocess(blank, z.string().optional()),
  AI_FALLBACK_MODEL: z.preprocess(blank, z.string().optional()),
  AI_BASE_URL: z.preprocess(blank, z.url().optional()),
  AI_REQUESTS_PER_MINUTE: int(1, 100_000, 14),
  AI_MIN_INTERVAL_MS: int(0, 600_000, 5000),
  AI_HOURLY_LIMIT: int(0, 1_000_000, 200),
  /** How long a ball may wait for an AI line before a template line stands in. */
  COMMENTARY_FALLBACK_MS: int(100, 60_000, 4000),
  REDIS_URL: z.preprocess(blank, z.string().optional()),
  // The brief requires at least one ball every 3 seconds, so neither pause can be set longer.
  SIMULATOR_NORMAL_DELAY_MS: int(50, 2900, 2500),
  SIMULATOR_WICKET_DELAY_MS: int(50, 2900, 2500),
  /** The demo must loop for ever, so an admin's stop is only a pause. */
  SIMULATOR_MAX_STOP_MS: int(100, 3_600_000, 120_000),
  RETAIN_CYCLES: int(2, 1000, 100),
});
export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    // Names and reasons only: never echo the values.
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration. ${detail}`);
  }
  return parsed.data;
}
