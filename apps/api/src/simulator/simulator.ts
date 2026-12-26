import { randomUUID } from 'node:crypto';
import type { Context } from '../context';
import type { Tick } from '../modules/scoring/ballService';

const RETRY_MS = 1000;

/**
 * One chained timer per process: the next attempt is set only after the last has finished, so deliveries
 * cannot overlap. The database decides who bowls (lease) and when (nextBallAt).
 */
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
    this.schedule(0);
    const { SIMULATOR_NORMAL_DELAY_MS: normalMs, SIMULATOR_WICKET_DELAY_MS: wicketMs } = this.ctx.env;
    this.ctx.logger.info({ matchId: this.matchId, normalMs, wicketMs }, 'Simulator started');
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      this.inFlight = this.attempt().then((next) => { if (this.running) this.schedule(next); });
    }, delay);
  }

  /** Returns the milliseconds to wait before trying again. */
  private async attempt(): Promise<number> {
    let tick: Tick | null = null;
    try {
      tick = await this.ctx.balls.tick(this.matchId, this.owner);
    } catch (err) {
      this.ctx.logger.error({ err }, 'Simulator tick failed, will retry');
    }
    const due = tick?.state === 'bowled' || tick?.state === 'waiting';
    this.isOwner = due;
    const state = !tick ? 'error' : due ? 'bowling' : tick.state;
    if (state !== this.lastState) this.ctx.logger.info({ matchId: this.matchId, state }, 'Simulator state');
    this.lastState = state;
    const { SIMULATOR_NORMAL_DELAY_MS: normal } = this.ctx.env;
    return due ? Math.max(0, tick!.nextBallAt - Date.now()) : Math.min(RETRY_MS, normal);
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
