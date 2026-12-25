import type { Match, Prisma } from '@prisma/client';
import {
  applyDelivery, bucketForRuns, BUCKETS, createMatch, generateDelivery, randomForBall, scorePrediction,
  type Delivery, type ServerEvent, type SimulateInput,
} from '@krikbuzz/shared';
import type { Context } from '../../context';
import { HttpError, notFound } from '../../middleware/errors';
import { squadsFor, stateOf, toBallDto, toMatchDto } from '../matches/service';

type Tx = Prisma.TransactionClient;
type BallEvent = Extract<ServerEvent, { type: 'ball' }>;
export type RecordResult = BallEvent | 'stopped' | 'not_owner';
const asJson = (v: unknown) => v as Prisma.InputJsonValue;
export const LEASE_MS = 6000;

/** Every writer takes this lock first, so sequence order, commit order and prediction cut-offs agree. */
export async function lockMatch(tx: Tx, id: string, mode: 'UPDATE' | 'SHARE'): Promise<Match> {
  const locked = mode === 'UPDATE'
    ? await tx.$queryRaw<Match[]>`SELECT * FROM "Match" WHERE id = ${id} FOR UPDATE`
    : await tx.$queryRaw<Match[]>`SELECT * FROM "Match" WHERE id = ${id} FOR SHARE`;
  if (!locked[0]) throw notFound('Match');
  return locked[0];
}

export class BallService {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private ctx: Context) {}

  /** Serialises persist-then-publish in this process, so events leave in sequence order. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  /** With `owner`, behaves as a simulator tick: honours the stop switch and the single-simulator lease. */
  bowl(matchId: string, opts: { owner?: string; outcome?: SimulateInput['outcome'] } = {}): Promise<RecordResult> {
    return this.exclusive(async () => {
      const out = await this.ctx.prisma.$transaction((tx) => this.persist(tx, matchId, opts), { maxWait: 5000, timeout: 10_000 });
      if (typeof out === 'string') return out;
      // Only committed balls are ever announced.
      for (const e of out.events) this.ctx.bus.publish(e);
      const event = out.events[0] as BallEvent;
      this.ctx.commentary.enqueue(event.ball);
      if (out.inningsCompleted) this.ctx.summaries.generate(event.match!, out.inningsCompleted);
      if (out.newCycle) this.prune(matchId, event.ball.cycle);
      return event;
    });
  }

  private async persist(tx: Tx, matchId: string, opts: { owner?: string; outcome?: SimulateInput['outcome'] }) {
    const m = await lockMatch(tx, matchId, 'UPDATE');
    const now = new Date();
    const lease: Prisma.MatchUpdateInput = {};
    if (opts.owner) {
      if (m.simulator !== 'running') return 'stopped' as const;
      if (m.simulatorOwner !== opts.owner && m.simulatorLease && m.simulatorLease > now) return 'not_owner' as const;
      lease.simulatorOwner = opts.owner;
      lease.simulatorLease = new Date(now.getTime() + LEASE_MS);
    }
    const squads = squadsFor(m);
    let state = stateOf(m);
    const seq = m.lastSeq + 1;
    const newCycle = state.completed;
    if (newCycle) state = createMatch(m.cycle + 1, squads);
    const cycle = state.cycle;

    const delivery = opts.outcome ? forced(opts.outcome, state.freeHit) : generateDelivery(state, randomForBall(m.seed, seq));
    const r = applyDelivery(state, delivery, squads);
    const ball = await tx.ball.create({ data: { ...r.ball, matchId, seq, timestamp: now } });
    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        ...lease, lastSeq: seq, lastBallAt: now, cycle, state: asJson(r.state), currentInnings: r.state.innings,
        status: r.matchCompleted ? 'completed' : 'live',
        ...(newCycle && { cycleStartSeq: seq }),
      },
    });
    const card = r.state.cards[r.ball.innings - 1]!;
    const totals = {
      battingTeam: card.battingSide === 'A' ? m.teamA : m.teamB,
      runs: card.runs, wickets: card.wickets, legalBalls: card.legalBalls, target: card.target, completed: card.completed,
    };
    await tx.inningsState.upsert({
      where: { matchId_cycle_innings: { matchId, cycle, innings: r.ball.innings } },
      create: { matchId, cycle, innings: r.ball.innings, ...totals },
      update: totals,
    });

    const events: ServerEvent[] = [
      { type: 'ball', seq, matchId, ball: toBallDto(ball), match: toMatchDto(updated) },
    ];
    if (r.overCompleted) {
      const { innings, overNumber, runs } = r.overCompleted;
      const bucket = bucketForRuns(runs);
      await tx.overResult.create({ data: { matchId, cycle, innings, overNumber, runs, bucket } });
      for (const b of BUCKETS) {
        // Only pending rows change, so settling twice cannot award points twice.
        await tx.prediction.updateMany({
          where: { matchId, cycle, innings, overNumber, bucket: b, status: 'pending' },
          data: { status: 'settled', pointsAwarded: scorePrediction(b, bucket) },
        });
      }
      events.push({ type: 'over_complete', matchId, cycle, innings, over: overNumber, runs, bucket });
    }
    if (r.inningsCompleted) {
      await tx.prediction.updateMany({
        where: { matchId, cycle, innings: r.inningsCompleted, status: 'pending' }, data: { status: 'void' },
      });
    }
    return { events, inningsCompleted: r.inningsCompleted, newCycle };
  }

  /** Abandons the current play-through and starts the next. Sequence numbers keep rising. */
  reset(matchId: string) {
    return this.exclusive(async () => {
      const updated = await this.ctx.prisma.$transaction(async (tx) => {
        const m = await lockMatch(tx, matchId, 'UPDATE');
        await tx.prediction.updateMany({ where: { matchId, cycle: m.cycle, status: 'pending' }, data: { status: 'void' } });
        const state = createMatch(m.cycle + 1, squadsFor(m));
        return tx.match.update({
          where: { id: matchId },
          data: { cycle: state.cycle, cycleStartSeq: m.lastSeq + 1, state: asJson(state), currentInnings: 1, status: 'live' },
        });
      });
      const match = toMatchDto(updated);
      this.ctx.bus.publish({ type: 'match', match });
      return match;
    });
  }

  private prune(matchId: string, cycle: number) {
    const keepFrom = cycle - this.ctx.env.RETAIN_CYCLES + 1;
    if (keepFrom <= 1) return;
    this.ctx.prisma.ball.deleteMany({ where: { matchId, cycle: { lt: keepFrom } } })
      .then(({ count }) => count && this.ctx.logger.info({ matchId, count, keepFrom }, 'Pruned old demo balls'))
      .catch((err) => this.ctx.logger.error({ err }, 'Pruning failed'));
  }
}

function forced(outcome: NonNullable<SimulateInput['outcome']>, freeHit: boolean): Delivery {
  const base: Delivery = { batterRuns: 0, extraType: null, extras: 0, wicket: null };
  switch (outcome) {
    case 'dot': return base;
    case 'wide':
    case 'no_ball': return { ...base, extraType: outcome, extras: 1 };
    case 'wicket':
      if (freeHit) throw new HttpError(409, 'FREE_HIT', 'The next ball is a free hit, so it cannot be a wicket.');
      return { ...base, wicket: { type: 'bowled', dismissed: 'striker' } };
    default: return { ...base, batterRuns: Number(outcome) };
  }
}
