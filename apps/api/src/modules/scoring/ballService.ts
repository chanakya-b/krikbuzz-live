import type { Match, Prisma } from '@prisma/client';
import {
  applyDelivery, bucketForRuns, BUCKETS, createMatch, generateDelivery, randomForBall, scorePrediction,
  type Delivery, type ServerEvent, type SimulateInput,
} from '@krikbuzz/shared';
import type { Context } from '../../context';
import { HttpError, notFound } from '../../middleware/errors';
import { closeInstance, openInstance } from '../matches/instances';
import { squadsFor, stateOf, toBallDto, toMatchDto } from '../matches/service';

type Tx = Prisma.TransactionClient;
type BallEvent = Extract<ServerEvent, { type: 'ball' }>;
export interface Tick { state: 'bowled' | 'waiting' | 'stopped' | 'not_owner'; nextBallAt: number }
const asJson = (v: unknown) => v as Prisma.InputJsonValue;
/** How long past the next ball's due time a silent simulator keeps its claim. */
export const LEASE_GRACE_MS = 4000;
/** Longer than any transaction may take, so it only ends calls that would never return. */
const GIVE_UP_MS = 15_000;

/** Every writer takes this lock first, so sequence order, commit order and prediction cut-offs agree. */
export async function lockMatch(tx: Tx, id: string, mode: 'UPDATE' | 'SHARE'): Promise<Match> {
  // If this server vanishes or gives up mid-transaction, the database ends the transaction itself. Otherwise the lock
  // could outlive it, above all behind a connection pooler, and stop the match for minutes.
  await tx.$executeRaw`SELECT set_config('idle_in_transaction_session_timeout', '4000', true), set_config('lock_timeout', '3000', true), set_config('statement_timeout', '5000', true)`;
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
    const guarded = () => {
      let timer: NodeJS.Timeout;
      const tooLong = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Gave up on a stuck database call')), GIVE_UP_MS); });
      return Promise.race([fn(), tooLong]).finally(() => clearTimeout(timer));
    };
    const run = this.chain.then(guarded, guarded);
    this.chain = run.catch(() => {});
    return run;
  }

  /** Bowls now, whatever the simulator is doing. */
  async bowl(matchId: string, opts: { outcome?: SimulateInput['outcome'] } = {}): Promise<BallEvent> {
    return (await this.record(matchId, opts)) as BallEvent;
  }

  /** One simulator attempt. Bowls only if this simulator holds the lease and the next ball is due. */
  async tick(matchId: string, owner: string): Promise<Tick> {
    const out = await this.record(matchId, { owner });
    return 'state' in out ? out : { state: 'bowled', nextBallAt: this.dueAfter(out.ball.isWicket, Date.parse(out.ball.timestamp)) };
  }

  /** The pause is counted from the moment a ball was bowled, and is longer after a wicket. */
  private dueAfter(wicket: boolean, at: number) {
    return at + (wicket ? this.ctx.env.SIMULATOR_WICKET_DELAY_MS : this.ctx.env.SIMULATOR_NORMAL_DELAY_MS);
  }

  private record(matchId: string, opts: { owner?: string; outcome?: SimulateInput['outcome'] }): Promise<BallEvent | Tick> {
    return this.exclusive(async () => {
      const out = await this.ctx.prisma.$transaction((tx) => this.persist(tx, matchId, opts), { maxWait: 3000, timeout: 8000 });
      if (!('events' in out)) return out;
      // Only committed balls are ever announced.
      for (const e of out.events) this.ctx.bus.publish(e);
      const event = out.events[0] as BallEvent;
      this.ctx.commentary.enqueue(event.ball, event.match);
      if (out.inningsCompleted) this.ctx.summaries.generate(event.match!, out.inningsCompleted);
      if (out.newCycle) this.prune(matchId, event.ball.cycle);
      return event;
    });
  }

  private async persist(tx: Tx, matchId: string, opts: { owner?: string; outcome?: SimulateInput['outcome'] }) {
    const m = await lockMatch(tx, matchId, 'UPDATE');
    const now = new Date();
    const due = m.nextBallAt?.getTime() ?? 0;
    if (opts.owner) {
      const refuse = (state: Tick['state']): Tick => ({ state, nextBallAt: due });
      if (m.simulator !== 'running' && now.getTime() - m.updatedAt.getTime() < this.ctx.env.SIMULATOR_MAX_STOP_MS) return refuse('stopped');
      if (m.simulatorOwner !== opts.owner && m.simulatorLease && m.simulatorLease > now) return refuse('not_owner');
      if (due > now.getTime()) return refuse('waiting');
    }
    const squads = squadsFor(m);
    let state = stateOf(m);
    const seq = m.lastSeq + 1;
    const newCycle = state.completed;
    if (newCycle) state = createMatch(m.cycle + 1, squads);
    const cycle = state.cycle;

    const delivery = opts.outcome ? forced(opts.outcome, state.freeHit) : generateDelivery(state, randomForBall(m.seed, seq));
    const r = applyDelivery(state, delivery, squads);
    const nextBallAt = this.dueAfter(r.ball.isWicket, now.getTime());
    const ball = await tx.ball.create({ data: { ...r.ball, matchId, seq, timestamp: now } });
    // The state was just written, so reading it back would only use up the database's transfer allowance.
    const saved = await tx.match.update({
      where: { id: matchId }, omit: { state: true },
      data: {
        ...(opts.owner && { simulator: 'running', simulatorOwner: opts.owner, simulatorLease: new Date(nextBallAt + LEASE_GRACE_MS) }),
        lastSeq: seq, lastBallAt: now, nextBallAt: new Date(nextBallAt), cycle, state: asJson(r.state), currentInnings: r.state.innings,
        status: r.matchCompleted ? 'completed' : 'live',
        ...(newCycle && { cycleStartSeq: seq }),
      },
    });
    const updated: Match = { ...saved, state: r.state as unknown as Prisma.JsonValue };
    if (newCycle) await openInstance(tx, matchId, cycle, seq, now);
    if (r.matchCompleted) await closeInstance(tx, updated, r.state, seq, now);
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

  /** Starts a new match, abandoning the current one if it is unfinished. Sequence numbers keep rising. */
  reset(matchId: string) {
    return this.exclusive(async () => {
      const updated = await this.ctx.prisma.$transaction(async (tx) => {
        const m = await lockMatch(tx, matchId, 'UPDATE');
        await tx.prediction.updateMany({ where: { matchId, cycle: m.cycle, status: 'pending' }, data: { status: 'void' } });
        await closeInstance(tx, m, stateOf(m), m.lastSeq);
        const state = createMatch(m.cycle + 1, squadsFor(m));
        await openInstance(tx, matchId, state.cycle, m.lastSeq + 1);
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
