import type { ServerEvent } from '@krikbuzz/shared';
import { Redis } from 'ioredis';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { logger } from '../../config/logger';

const CHANNEL = 'krikbuzz:events';

/** Delivers events to this process at once, and to other instances through Redis when it is configured. */
export class EventBus {
  private emitter = new EventEmitter();
  private id = randomUUID();
  private pub: Redis | null = null;
  private sub: Redis | null = null;

  constructor(redisUrl?: string) {
    if (!redisUrl) return;
    this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    this.sub = new Redis(redisUrl, { maxRetriesPerRequest: null });
    for (const [name, c] of [['publisher', this.pub], ['subscriber', this.sub]] as const) {
      c.on('ready', () => logger.info(`Redis ${name} connected`));
      c.on('error', (err) => logger.warn({ err: err.message }, `Redis ${name} error`));
    }
    this.sub.subscribe(CHANNEL).catch((err) => logger.warn({ err: err.message }, 'Redis subscribe failed'));
    this.sub.on('message', (_c, raw) => {
      try {
        const { from, event } = JSON.parse(raw) as { from: string; event: ServerEvent };
        if (from !== this.id) this.emitter.emit('event', event);
      } catch {
        logger.warn('Ignored a malformed Redis message');
      }
    });
  }

  get redis() { return this.pub; }
  get redisReady() { return this.pub?.status === 'ready' && this.sub?.status === 'ready'; }

  publish(event: ServerEvent) {
    this.emitter.emit('event', event);
    this.pub?.publish(CHANNEL, JSON.stringify({ from: this.id, event }))
      .catch((err) => logger.warn({ err: err.message }, 'Redis publish failed, other instances will recover from the database'));
  }
  subscribe(fn: (e: ServerEvent) => void) { this.emitter.on('event', fn); }
  close() {
    this.emitter.removeAllListeners();
    this.pub?.disconnect();
    this.sub?.disconnect();
  }
}
