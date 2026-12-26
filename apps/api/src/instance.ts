import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app';
import type { Env } from './config/env';
import { createContext } from './context';
import { DEMO_ID, ensureAccounts, ensureDemoMatch } from './database/bootstrap';
import { backfillInstances } from './modules/matches/instances';

/** Starts one complete server: REST, WebSocket and, unless disabled, the simulator. */
export async function startInstance(env: Env, opts: { simulate?: boolean } = {}) {
  const ctx = createContext(env);
  await ctx.prisma.$connect();
  ctx.logger.info('Database connected');
  await ensureDemoMatch(ctx.prisma);

  const server = createServer(createApp(ctx));
  ctx.hub.attach(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(env.PORT, '0.0.0.0', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  ctx.logger.info({ port, startupMs: Math.round(process.uptime() * 1000) }, 'Server listening');
  if (opts.simulate !== false) ctx.simulator.start();
  // Nobody has to wait for these, so they must not hold up a cold start. Password hashing alone takes seconds on a small instance.
  const background = Promise.all([
    ensureAccounts(ctx.prisma, env).catch((err) => ctx.logger.error({ err }, 'Account setup failed')),
    ctx.commentary.backfill().catch((err) => ctx.logger.warn({ err }, 'Commentary backfill failed')),
    backfillInstances(ctx.prisma, DEMO_ID).then((count) => count && ctx.logger.info({ count }, 'Rebuilt records of earlier matches'))
      .catch((err) => ctx.logger.warn({ err }, 'Match history backfill failed')),
  ]);
  if (env.NODE_ENV === 'test') await background;

  const stop = async () => {
    await ctx.simulator.stop();
    await background;
    await ctx.commentary.close();
    ctx.hub.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeIdleConnections(); setTimeout(r, 2000).unref(); });
    ctx.bus.close();
    await ctx.prisma.$disconnect();
  };
  return { ctx, server, port, stop };
}
