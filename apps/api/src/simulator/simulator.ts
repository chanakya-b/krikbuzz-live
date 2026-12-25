import { randomUUID } from 'node:crypto';
import type { Context } from '../context';

/** One timer per process. The database lease decides which process actually bowls. */
export class Simulator {
  readonly owner = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight: Promise<void> = Promise.resolve();
  private lastState = '';
  isOwner = false;

  constructor(private ctx: Context, private matchId: string) {}

  start() {
    if (this.running) return;
    this.running = true;
    this.schedule(Date.now());
    this.ctx.logger.info({ matchId: this.matchId, intervalMs: this.ctx.env.BALL_INTERVAL_MS }, 'Simulator started');
  }

  private schedule(at: number) {
    this.timer = setTimeout(() => {
      this.inFlight = this.tick().finally(() => {
        // Aim at fixed points in time, so database latency does not stretch the interval.
        if (this.running) this.schedule(Math.max(Date.now(), at + this.ctx.env.BALL_INTERVAL_MS));
      });
    }, Math.max(0, at - Date.now()));
  }

  private async tick() {
    let state: string;
    try {
      const r = await this.ctx.balls.bowl(this.matchId, { owner: this.owner });
      state = typeof r === 'string' ? r : 'bowling';
    } catch (err) {
      state = 'error';
      this.ctx.logger.error({ err }, 'Simulator tick failed, will retry');
    }
    this.isOwner = state === 'bowling';
    if (state !== this.lastState) this.ctx.logger.info({ matchId: this.matchId, state }, 'Simulator state');
    this.lastState = state;
  }

  async stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    await this.inFlight;
    this.isOwner = false;
    // Hand over immediately instead of making the next process wait for the lease to expire.
    await this.ctx.prisma.match.updateMany({
      where: { id: this.matchId, simulatorOwner: this.owner }, data: { simulatorOwner: null, simulatorLease: null },
    }).catch(() => {});
  }
}
