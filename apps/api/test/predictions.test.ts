import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, boot, bowl, bowlN, freshDatabase, M, newFan, range, type Instance } from './helpers';

let i: Instance;
beforeAll(async () => { i = await boot(freshDatabase('pred')); });
afterAll(() => i?.stop());
beforeEach(async () => { await i.ctx.balls.reset('demo'); });
type Fan = Awaited<ReturnType<typeof newFan>>;
const predict = (f: Fan | null, body: object) => { const r = api(i).post(`${M}/predictions`); return (f ? r.set(f.auth) : r).send(body); };
const mine = async (f: Fan) => (await api(i).get(`${M}/predictions/me`).set(f.auth)).body.predictions;
const board = async () => (await api(i).get(`${M}/leaderboard`)).body.leaderboard;

describe('submitting', () => {
  it('accepts one prediction per over and requires a login', async () => {
    const f = await newFan(i);
    expect((await predict(null, { innings: 1, over: 1, bucket: '0-5' })).status).toBe(401);
    const ok = await predict(f, { innings: 1, over: 1, bucket: '6-10' });
    expect(ok.status).toBe(201);
    expect(ok.body.prediction).toMatchObject({ innings: 1, over: 1, bucket: '6-10', status: 'pending', points: null });
    const dup = await predict(f, { innings: 1, over: 1, bucket: '0-5' });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'DUPLICATE_PREDICTION']);
    expect((await predict(f, { innings: 1, over: 2, bucket: '0-5' })).status).toBe(201);
  });
  it('rejects invalid buckets, innings and overs', async () => {
    const f = await newFan(i);
    for (const b of [{ bucket: '7' }, { over: 0 }, { over: 21 }, { innings: 3 }, { over: 1.5 }, { over: '1' }]) {
      expect((await predict(f, { innings: 1, over: 1, bucket: '0-5', ...b })).status).toBe(400);
    }
    expect((await api(i).post('/api/matches/none/predictions').set(f.auth).send({ innings: 1, over: 1, bucket: '0-5' })).status).toBe(404);
  });
  it('locks an over on its first delivery, even a wide', async () => {
    const f = await newFan(i);
    await bowl(i, 'wide');
    const late = await predict(f, { innings: 1, over: 1, bucket: '0-5' });
    expect([late.status, late.body.error.code]).toEqual([409, 'PREDICTION_LOCKED']);
    expect((await predict(f, { innings: 1, over: 2, bucket: '0-5' })).status).toBe(201);
  });
  it('stores one row when the same fan submits ten times at once', async () => {
    const f = await newFan(i);
    const codes = (await Promise.all(range(1, 10).map(() => predict(f, { innings: 1, over: 3, bucket: '0-5' })))).map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(9);
  });
  it('never accepts a prediction committed after the over began', async () => {
    const fans = await Promise.all(range(1, 12).map(() => newFan(i)));
    const [, ...results] = await Promise.all([
      new Promise((r) => setTimeout(r, 4)).then(() => bowl(i, 'dot')),
      ...fans.map(async (f, k) => { await new Promise((r) => setTimeout(r, k)); return predict(f, { innings: 1, over: 1, bucket: '0-5' }); }),
    ]);
    const m = await i.ctx.prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    const saved = await i.ctx.prisma.prediction.findMany({ where: { cycle: m.cycle, overNumber: 1 } });
    expect(saved).toHaveLength(results.filter((r) => r.status === 201).length);
    // Settlement covers every accepted row: none can slip in behind the ball.
    await bowlN(i, 5, 'dot');
    expect(await i.ctx.prisma.prediction.count({ where: { cycle: m.cycle, overNumber: 1, status: 'pending' } })).toBe(0);
  });
});

describe('settling', () => {
  it('awards 10, 3 and 3 when the over goes for 6-10', async () => {
    const [low, mid, high] = [await newFan(i, 'Low'), await newFan(i, 'Mid'), await newFan(i, 'High')];
    await predict(low, { innings: 1, over: 1, bucket: '0-5' });
    await predict(mid, { innings: 1, over: 1, bucket: '6-10' });
    await predict(high, { innings: 1, over: 1, bucket: '11+' });
    await bowl(i, '1', '1', '1', '1', '1');
    expect((await mine(mid))[0].status).toBe('pending');
    await bowl(i, '1');
    expect((await mine(low))[0]).toMatchObject({ status: 'settled', points: 3, actualRuns: 6 });
    expect((await mine(mid))[0].points).toBe(10);
    expect((await mine(high))[0].points).toBe(3);
  });
  it('awards 0 for a non-adjacent bucket and counts extras in the over', async () => {
    const f = await newFan(i);
    await predict(f, { innings: 1, over: 1, bucket: '0-5' });
    await bowl(i, '6', 'wide', '4', 'dot', 'dot', 'dot', 'dot');
    expect((await mine(f))[0]).toMatchObject({ points: 0, actualRuns: 11 });
  });
  it('settles an over cut short by the innings, voids overs never bowled, and awards nothing twice', async () => {
    const f = await newFan(i);
    await predict(f, { innings: 1, over: 2, bucket: '0-5' });
    await predict(f, { innings: 1, over: 9, bucket: '0-5' });
    await predict(f, { innings: 2, over: 1, bucket: '0-5' });
    await bowlN(i, 10, 'wicket');
    const p = await mine(f);
    const get = (inn: number, over: number) => p.find((x: any) => x.innings === inn && x.over === over);
    expect(get(1, 2)).toMatchObject({ status: 'settled', points: 10, actualRuns: 0 });
    expect(get(1, 9)).toMatchObject({ status: 'void', points: null });
    expect(get(2, 1).status).toBe('pending');
    await bowl(i, '1'); // target was 1: the match ends
    expect((await mine(f)).find((x: any) => x.innings === 2)).toMatchObject({ status: 'settled', points: 10, actualRuns: 1 });
    const over = await predict(f, { innings: 2, over: 5, bucket: '0-5' });
    expect([over.status, over.body.error.code]).toEqual([409, 'MATCH_OVER']);
    expect((await board()).find((r: any) => r.userId === f.id).points).toBe(20);
    const finished = (await api(i).get(M)).body.match.instanceId;
    await bowlN(i, 6);
    // The next match starts from nothing, and the finished one keeps its table.
    expect(await board()).toEqual([]);
    expect((await api(i).get(`/api/matches/${finished}/leaderboard`)).body.leaderboard).toMatchObject([{ userId: f.id, points: 20 }]);
    // The same over can be predicted again in the new match.
    expect((await predict(f, { innings: 1, over: 9, bucket: '0-5' })).status).toBe(201);
  });
});

describe('leaderboard', () => {
  it('ranks by points then exact predictions, sharing ranks on ties', async () => {
    const [a, b, c, d] = [await newFan(i, 'Anu'), await newFan(i, 'Bala'), await newFan(i, 'Chitra'), await newFan(i, 'Dev')];
    await predict(a, { innings: 1, over: 1, bucket: '0-5' });
    await predict(b, { innings: 1, over: 1, bucket: '0-5' });
    await predict(c, { innings: 1, over: 1, bucket: '6-10' });
    await predict(d, { innings: 1, over: 1, bucket: '11+' });
    await bowlN(i, 6, 'dot');
    expect((await board()).map((r: any) => [r.rank, r.name, r.points, r.correct, r.settled])).toEqual([
      [1, 'Anu', 10, 1, 1], [1, 'Bala', 10, 1, 1], [3, 'Chitra', 3, 0, 1], [4, 'Dev', 0, 0, 1],
    ]);
  });
});
