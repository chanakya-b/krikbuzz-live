import { loadEnv } from './config/env';
import { logger } from './config/logger';
import { startInstance } from './instance';

try {
  const instance = await startInstance(loadEnv());
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Shutting down');
    setTimeout(() => process.exit(1), 8000).unref();
    instance.stop().then(() => process.exit(0), () => process.exit(1));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => logger.error({ err }, 'Unhandled rejection'));
} catch (err) {
  logger.fatal({ err }, 'Startup failed');
  process.exit(1);
}
