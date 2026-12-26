import { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type { Env } from './config/env';
import { logger } from './config/logger';
import { MemoryRateLimiter, RedisRateLimiter, type RateLimiter } from './config/rateLimiter';
import { DEMO_ID } from './database/bootstrap';
import { CommentaryQueue } from './modules/ai/commentary';
import { createProvider, type AiProvider } from './modules/ai/provider';
import { SummaryService } from './modules/ai/summary';
import { BallService } from './modules/scoring/ballService';
import { EventBus } from './modules/websocket/bus';
import { WebSocketHub } from './modules/websocket/hub';
import { Simulator } from './simulator/simulator';

/** Everything one server instance needs. Tests build several side by side. */
export interface Context {
  env: Env;
  logger: Logger;
  prisma: PrismaClient;
  bus: EventBus;
  ai: AiProvider | null;
  balls: BallService;
  commentary: CommentaryQueue;
  summaries: SummaryService;
  hub: WebSocketHub;
  simulator: Simulator;
  limiters: Record<'chat' | 'ask' | 'login' | 'simulate', RateLimiter>;
}

export function createContext(env: Env): Context {
  const ctx = { env, logger } as Context;
  ctx.prisma = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  ctx.bus = new EventBus(env.REDIS_URL);
  ctx.ai = createProvider(env);
  ctx.balls = new BallService(ctx);
  ctx.commentary = new CommentaryQueue(ctx);
  ctx.summaries = new SummaryService(ctx);
  ctx.simulator = new Simulator(ctx, DEMO_ID);
  ctx.hub = new WebSocketHub(ctx);
  const limiter = (name: string, limit: number, ms: number): RateLimiter =>
    ctx.bus.redis ? new RedisRateLimiter(ctx.bus.redis, name, limit, ms) : new MemoryRateLimiter(limit, ms);
  ctx.limiters = { chat: limiter('chat', 5, 10_000), ask: limiter('ask', 20, 60_000), login: limiter('login', 10, 60_000),
    simulate: limiter('simulate', 60, 60_000) };
  return ctx;
}
