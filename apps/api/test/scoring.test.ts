import { DEMO_SQUADS, rebuildState, type MatchState } from '@krikbuzz/shared';
import { loadEnv } from '../src/config/env';
import { lockMatch } from '../src/modules/scoring/ballService';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, boot, bowl, bowlN, connect, contiguous, freshDatabase, M, range, until, type Instance } from './helpers';

let url: string;
let i: Instance;
beforeAll(async () => { url = freshDatabase('scoring'); i = await boot(url, { RETAIN_CYCLES: '2' }); });
afterAll(() => i?.stop());
const match = async () => (await api(i).get(M)).body.match;
const balls = async (q = '') => (await api(i).get(`${M}/balls${q}`)).body.balls;

describe('matches and ball history', () => {
  it('lists the demo match', async () => {
    const r = await api(i).get('/api/matches');
    expect(r.body.matches[0]).toMatchObject({ id: 'demo', status: 'live', score: { runs: 0, wickets: 0, overs: '0.0', runRate: 0 } });
  });
  it('persists every delivery with correct totals', async () => {
    await bowl(i, '4', 'wide', 'no_ball', '1', 'wicket', 'dot', '6', '2');
    const all = await balls();
    expect(all.map((b: any) => b.seq)).toEqual(range(1, 8));
    expect(all.at(-1)).toMatchObject({ inningsRuns: 15, inningsWickets: 1, inningsLegalBalls: 6, overNumber: 1, ballNumber: 6 });
    expect((await match()).score).toMatchObject({ runs: 15, wickets: 1, overs: '1.0', runRate: 15 });
  });
  it('returns only balls after `since`, in order', async () => {
    expect((await balls('?since=5')).map((b: any) => b.seq)).toEqual([6, 7, 8]);
    expect(await balls('?since=8')).toEqual([]);
    for (const q of ['?since=abc', '?since=-1', '?since=1.5', '?since=1&since=2']) {
      expect((await api(i).get(`${M}/balls${q}`)).status).toBe(400);
    }
    expect((await api(i).get('/api/matches/none/balls')).status).toBe(404);
  });
  it('allocates unique, gapless sequences under concurrent writers', async () => {
    const other = await boot(url);
    const before = (await match()).lastSeq;
    await Promise.all(range(1, 20).map((k) => (k % 2 ? i : other).ctx.balls.bowl('demo')));
    const seqs = (await balls(`?since=${before}`)).map((b: any) => b.seq);
    expect(seqs).toEqual(range(before + 1, before + 20));
    await other.stop();
  });
  it('plays through innings and matches, keeping stored state equal to a rebuild', async () => {
    const start = (await match()).cycle;
    const seen = new Set<string>();
    while ((await match()).cycle < start + 2) {
      for (const e of await bowlN(i, 40)) seen.add(`${e.ball.innings}`);
      const m = await i.ctx.prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
      const mine = (await balls(`?since=${m.cycleStartSeq - 1}`));
      expect(rebuildState(m.cycle, mine, DEMO_SQUADS)).toEqual(m.state as unknown as MatchState);
    }
    expect([...seen].sort()).toEqual(['1', '2']);
    const innings = await i.ctx.prisma.inningsState.findMany({ where: { cycle: start + 1 }, orderBy: { innings: 'asc' } });
    expect(innings.map((x) => x.completed)).toEqual([true, true]);
    expect(innings[1]!.target).toBe(innings[0]!.runs + 1);
  }, 60_000);
  it('prunes old play-throughs without disturbing the sequence', async () => {
    const m = await match();
    await until(async () => (await i.ctx.prisma.ball.count({ where: { cycle: { lt: m.cycle - 1 } } })) === 0);
    const seqs = (await balls('?since=0')).map((b: any) => b.seq);
    expect(contiguous(seqs)).toBe(true);
    expect(seqs.at(-1)).toBe(m.lastSeq);
  });
});

describe('simulator', () => {
  it('starts on its own, resumes after a restart, and never runs twice', async () => {
    const before = await match();
    let a = await boot(url, {}, { simulate: true });
    const b = await boot(url, {}, { simulate: true });
    await until(async () => (await match()).lastSeq >= before.lastSeq + 10);
    expect([a.ctx.simulator.isOwner, b.ctx.simulator.isOwner].filter(Boolean)).toHaveLength(1);
    await a.stop();
    await b.stop();
    const paused = await match();
    a = await boot(url, {}, { simulate: true });
    await until(async () => (await match()).lastSeq >= paused.lastSeq + 3);
    await a.stop();
    const all = await i.ctx.prisma.ball.findMany({ where: { seq: { gt: before.lastSeq } }, orderBy: { seq: 'asc' } });
    expect(contiguous(all.map((x) => x.seq))).toBe(true);
    const run = all.filter((x) => x.seq <= paused.lastSeq);
    const gaps = run.slice(1).map((x, k) => +x.timestamp - +run[k]!.timestamp);
    // A second simulator, or an overlap, would show up as a gap shorter than the configured pause.
    gaps.forEach((g, k) => expect(g).toBeGreaterThanOrEqual(run[k]!.isWicket ? 250 : 100));
  });
  it('treats an admin stop as a pause, so the demo loops for ever', async () => {
    const x = await boot(freshDatabase('resume'), { SIMULATOR_MAX_STOP_MS: '1500' }, { simulate: true });
    const row = () => x.ctx.prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    await until(async () => (await row()).lastSeq >= 2);
    await x.ctx.prisma.match.update({ where: { id: 'demo' }, data: { simulator: 'stopped' } });
    const { lastSeq } = await row();
    await new Promise((r) => setTimeout(r, 900));
    expect((await row()).lastSeq).toBe(lastSeq);
    await until(async () => (await row()).lastSeq > lastSeq + 1);
    expect((await row()).simulator).toBe('running');
    await x.stop();
  });
  it('takes over from a crashed process once its lease expires', async () => {
    await i.ctx.prisma.match.update({ where: { id: 'demo' }, data: { simulatorOwner: 'crashed', simulatorLease: new Date(Date.now() + 700), nextBallAt: null } });
    const { lastSeq } = await match();
    expect((await i.ctx.balls.tick('demo', 'new')).state).toBe('not_owner');
    await until(async () => (await i.ctx.balls.tick('demo', 'new')).state === 'bowled');
    expect((await match()).lastSeq).toBe(lastSeq + 1);
  });
  it('waits the normal pause after a ball and the longer one after a wicket, even across a restart', async () => {
    const env = { SIMULATOR_NORMAL_DELAY_MS: '150', SIMULATOR_WICKET_DELAY_MS: '600' };
    const from = (await match()).lastSeq;
    let a = await boot(url, env, { simulate: true });
    const [w] = await bowl(a, 'wide', 'wicket').then((x) => x.slice(1)); // after a wide, so it cannot be a free hit
    await until(async () => (await match()).lastSeq > w!.seq);
    await a.stop();
    const [last] = await bowl(i, 'wide', 'wicket').then((x) => x.slice(1)); // paused for i's 250 ms
    a = await boot(url, env, { simulate: true });
    await until(async () => (await match()).lastSeq >= last!.seq + 25, 20_000);
    await a.stop();
    const rows = await i.ctx.prisma.ball.findMany({ where: { seq: { gt: from } }, orderBy: { seq: 'asc' } });
    const gap = (seq: number) => { const k = rows.findIndex((r) => r.seq === seq); return +rows[k + 1]!.timestamp - +rows[k]!.timestamp; };
    expect(gap(w!.seq)).toBeGreaterThanOrEqual(600);
    expect(gap(last!.seq)).toBeGreaterThanOrEqual(250);
    for (const r of rows.filter((x) => x.seq > last!.seq).slice(0, -1)) {
      const pause = r.isWicket ? 600 : 150;
      expect(gap(r.seq)).toBeGreaterThanOrEqual(pause);
      expect(gap(r.seq)).toBeLessThan(pause + 300);
    }
  }, 30_000);
  it('recovers within seconds when an abandoned transaction still holds the match', async () => {
    const a = await boot(url, {}, { simulate: true });
    // What a dropped database connection leaves behind: a transaction that locked the match and never ends.
    let locked!: () => void;
    const ready = new Promise<void>((r) => { locked = r; });
    const orphan = i.ctx.prisma.$transaction(async (tx) => {
      await lockMatch(tx, 'demo', 'UPDATE');
      locked();
      await new Promise((r) => setTimeout(r, 25_000));
    }, { timeout: 30_000 }).catch(() => {});
    await ready;
    const { lastSeq } = await match();
    const t = Date.now();
    await until(async () => (await match()).lastSeq > lastSeq, 28_000);
    expect(Date.now() - t).toBeLessThan(9000);
    await a.stop();
    await orphan;
  }, 40_000);
  it('cannot be set slower than the ball every 3 seconds the brief requires', () => {
    const base = { DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32) };
    const env = loadEnv(base);
    expect([env.SIMULATOR_NORMAL_DELAY_MS, env.SIMULATOR_WICKET_DELAY_MS]).toEqual([2500, 2500]);
    expect(() => loadEnv({ ...base, SIMULATOR_NORMAL_DELAY_MS: '4000' })).toThrow(/SIMULATOR_NORMAL_DELAY_MS/);
    expect(() => loadEnv({ ...base, SIMULATOR_WICKET_DELAY_MS: '8000' })).toThrow(/SIMULATOR_WICKET_DELAY_MS/);
  });
  it('never bowls early, however often it is asked', async () => {
    const e = (await bowl(i, 'dot'))[0]!;
    const ticks = await Promise.all(range(1, 10).map(() => i.ctx.balls.tick('demo', 'eager')));
    expect(ticks.every((t) => t.state === 'waiting')).toBe(true);
    expect(ticks[0]!.nextBallAt).toBe(Date.parse(e.ball.timestamp) + 100);
  });
  it('announces a ball at once: the pause delays only the next one', async () => {
    const slow = await boot(url, { SIMULATOR_NORMAL_DELAY_MS: '2900', SIMULATOR_WICKET_DELAY_MS: '2900' });
    const c = await connect(slow.port);
    const [e] = await bowl(slow, 'dot');
    await until(() => c.seqs.includes(e!.seq), 500);
    expect(Date.now() - Date.parse(e!.ball.timestamp)).toBeLessThan(500);
    c.close();
    await slow.stop();
  });
});
