import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './app';
import type { Env } from './config/env';
import { createContext } from './context';
import { ensureAdmin, ensureDemoMatch } from './database/bootstrap';

/** Starts one complete server: REST, WebSocket and, unless disabled, the simulator. */
export async function startInstance(env: Env, opts: { simulate?: boolean } = {}) {
  const ctx = createContext(env);
  await ctx.prisma.$connect();
  ctx.logger.info('Database connected');
  await ensureDemoMatch(ctx.prisma);
  await ensureAdmin(ctx.prisma, env);

  const server = createServer(createApp(ctx));
  ctx.hub.attach(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(env.PORT, '0.0.0.0', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  ctx.logger.info({ port }, 'Server listening');
  if (opts.simulate !== false) ctx.simulator.start();
  ctx.commentary.backfill().catch((err) => ctx.logger.warn({ err }, 'Commentary backfill failed'));

  const stop = async () => {
    await ctx.simulator.stop();
    ctx.commentary.close();
    ctx.hub.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeIdleConnections(); setTimeout(r, 2000).unref(); });
    ctx.bus.close();
    await ctx.prisma.$disconnect();
  };
  return { ctx, server, port, stop };
}
