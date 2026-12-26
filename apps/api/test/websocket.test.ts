import { applyDelta, type MatchDto } from '@krikbuzz/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { boot, bowl, bowlN, connect, contiguous, freshDatabase, range, TestClient, until, type Instance } from './helpers';

let url: string;
let i: Instance;
const open: TestClient[] = [];
const join = async (q?: string, port = i.port) => { const c = await connect(port, q); open.push(c); return c; };
beforeAll(async () => { url = freshDatabase('ws'); i = await boot(url); await bowlN(i, 30, '1'); });
afterEach(() => { open.splice(0).forEach((c) => c.close()); vi.restoreAllMocks(); });
afterAll(() => i?.stop());
const lastSeq = async () => (await i.ctx.prisma.match.findUniqueOrThrow({ where: { id: 'demo' } })).lastSeq;

describe('WebSocket delivery', () => {
  it('sends every client small messages, and delta clients changes that always add up to the full scorecard', async () => {
    const [plain, small] = [await connect(i.port), await connect(i.port, 'matchId=demo&delta=1')];
    const truth = new Map<number, MatchDto>();
    i.ctx.bus.subscribe((e) => { if (e.type === 'ball') truth.set(e.seq, e.match!); });
    let score = small.of('match').at(-1)!.match;
    // Long enough to cross an innings and a match.
    await bowlN(i, 14, 'wicket'); await bowlN(i, 30); await i.ctx.balls.reset('demo'); await bowlN(i, 10);
    await until(() => plain.balls.length === 54 && small.balls.length === 54);
    let changes = 0;
    for (const e of small.events) {
      if (e.type === 'match') score = e.match;
      if (e.type !== 'ball') continue;
      if (e.delta) { changes++; expect(score.lastSeq).toBe(e.seq - 1); score = applyDelta(score, e.delta); } else score = e.match!;
      expect(score).toEqual(truth.get(e.seq));
    }
    expect(changes).toBeGreaterThan(48);
    for (const e of plain.balls) { expect(e.score).toEqual(truth.get(e.seq)!.score); expect(e.match ?? e.delta).toBeUndefined(); }
    expect(Math.max(...plain.balls.map((e) => JSON.stringify(e).length))).toBeLessThan(1000);
    plain.close(); small.close();
  });
  it('closes bad subscriptions with a clear code', async () => {
    for (const [q, code] of [['', 4400], ['matchId=none', 4404], ['matchId=demo&since=x', 4400], ['matchId=demo&since=-1', 4400]] as const) {
      const c = new TestClient(i.port, q);
      await until(() => c.closeCode !== null);
      expect(c.closeCode).toBe(code);
    }
  });
  it('sends live balls with type, seq and ball data', async () => {
    const c = await join();
    expect(c.balls).toHaveLength(0);
    const [e] = await bowl(i, '4');
    await until(() => c.balls.length === 1);
    expect(c.balls[0]).toMatchObject({ type: 'ball', seq: e!.seq, ball: { batterRuns: 4, batter: expect.any(String) }, score: { runs: expect.any(Number), wickets: expect.any(Number), overs: expect.any(String) } });
  });
  it('replays exactly the balls after `since`, then continues live', async () => {
    const top = await lastSeq();
    const c = await join(`matchId=demo&since=${top - 7}`);
    expect(c.seqs).toEqual(range(top - 6, top));
    await bowlN(i, 3);
    await until(() => c.seqs.length === 10);
    expect(c.seqs).toEqual(range(top - 6, top + 3));
  });
  it('since=0 replays everything; a future since is clamped', async () => {
    const top = await lastSeq();
    expect((await join('matchId=demo&since=0')).seqs).toEqual(range(1, top));
    const c = await join('matchId=demo&since=999999');
    expect(c.of('hello')[0]).toMatchObject({ since: top, lastSeq: top });
    await bowlN(i, 1);
    await until(() => c.seqs.length === 1);
  });
  it('loses and repeats nothing when 40 clients join while balls are being bowled', async () => {
    const top = await lastSeq();
    let stop = false;
    const bowling = (async () => { while (!stop) await bowlN(i, 1); })();
    const clients = await Promise.all(range(1, 40).map(async (k) => {
      await new Promise((r) => setTimeout(r, k * 12));
      return join(`matchId=demo&since=${top - (k % 9)}`);
    }));
    await bowlN(i, 5);
    stop = true;
    await bowling;
    const end = await lastSeq();
    await until(() => clients.every((c) => c.seqs.at(-1) === end));
    clients.forEach((c, idx) => expect(c.seqs).toEqual(range(top - ((idx + 1) % 9) + 1, end)));
    expect(end - top).toBeGreaterThan(20);
  });
  it('holds live balls back while a slow replay is still running', async () => {
    const top = await lastSeq();
    const real = i.ctx.prisma.ball.findMany;
    vi.spyOn(i.ctx.prisma.ball, 'findMany').mockImplementation(((args: any) => (async () => {
      const rows = await real.call(i.ctx.prisma.ball, args);
      await new Promise((r) => setTimeout(r, 300)); // balls bowled now are in neither the rows nor the socket
      return rows;
    })()) as any);
    const joining = join(`matchId=demo&since=${top - 5}`);
    await new Promise((r) => setTimeout(r, 100));
    await bowlN(i, 4);
    const c = await joining;
    await until(() => c.seqs.at(-1) === top + 4);
    expect(c.seqs).toEqual(range(top - 4, top + 4));
  });
  it('recovers dropped events and ignores repeated ones', async () => {
    const c = await join();
    const top = await lastSeq();
    const publish = vi.spyOn(i.ctx.bus, 'publish').mockImplementation(() => {});
    await bowlN(i, 3); // stored, but never announced
    publish.mockRestore();
    const [e] = await bowlN(i, 1);
    i.ctx.bus.publish(e!);
    i.ctx.bus.publish(e!);
    await until(() => c.seqs.at(-1) === top + 4);
    await new Promise((r) => setTimeout(r, 100));
    expect(c.seqs).toEqual(range(top + 1, top + 4));
  });
  it('a client that drops and returns with its last sequence misses nothing', async () => {
    const a = await join();
    await bowlN(i, 3);
    await until(() => a.seqs.length === 3);
    a.ws.terminate();
    await bowlN(i, 5);
    const b = await join(`matchId=demo&since=${a.seqs.at(-1)}`);
    await bowlN(i, 2);
    await until(() => b.seqs.length === 7);
    expect(contiguous([...a.seqs, ...b.seqs])).toBe(true);
  });
  it('sends the latest score with a replay that overlaps a new ball', async () => {
    const top = await lastSeq();
    const real = i.ctx.prisma.ball.findMany;
    // A ball commits after the hub has read the score but before it reads the balls.
    let once = false;
    vi.spyOn(i.ctx.prisma.ball, 'findMany').mockImplementation(((args: any) => (async () => {
      if (!once) { once = true; await bowl(i, '2'); }
      return real.call(i.ctx.prisma.ball, args);
    })()) as any);
    const c = await join(`matchId=demo&since=${top}`);
    await until(() => c.of('match').at(-1)?.match.lastSeq === top + 1);
    expect(c.seqs).toEqual([top + 1]);
  });
  it('carries a client across a match change it slept through', async () => {
    const a = await join();
    const [e] = await bowlN(i, 1);
    await until(() => a.seqs.length === 1);
    a.ws.terminate();
    await bowlN(i, 2);
    const next = await i.ctx.balls.reset('demo');
    await bowlN(i, 3);
    const b = await join(`matchId=demo&since=${e!.seq}`);
    expect(b.seqs).toEqual(range(e!.seq + 1, e!.seq + 5));
    expect(b.balls.map((x) => x.ball.cycle)).toEqual([next.cycle - 1, next.cycle - 1, next.cycle, next.cycle, next.cycle]);
    expect(b.of('match').at(-1)!.match.instanceId).toBe(`demo-${next.cycle}`);
    expect(b.events.findIndex((x) => x.type === 'match')).toBeLessThan(b.events.findIndex((x) => x.type === 'replay_complete'));
  });
  it('a second instance without Redis receives balls within a second', async () => {
    const other = await boot(url);
    const c = await join('matchId=demo', other.port);
    const [e] = await bowlN(i, 1);
    const t = Date.now();
    await until(() => c.seqs.at(-1) === e!.seq);
    expect(Date.now() - t).toBeLessThan(1000);
    await other.stop();
  });
});

describe.skipIf(!process.env.TEST_REDIS_URL)('Redis fan-out', () => {
  it('carries balls and chat between instances, in order, and shares the chat limit', async () => {
    const redis = { REDIS_URL: process.env.TEST_REDIS_URL! };
    const [a, b] = [await boot(url, redis), await boot(url, redis)];
    await until(() => a.ctx.bus.redisReady && b.ctx.bus.redisReady);
    const c = await join('matchId=demo', b.port);
    const top = await lastSeq();
    await bowlN(a, 20);
    await until(() => c.seqs.length === 20);
    expect(c.seqs).toEqual(range(top + 1, top + 20));
    a.ctx.bus.publish({ type: 'chat', matchId: 'demo', message: { id: 'x', cycle: 1, userId: 'u', name: 'n', text: 'hi', createdAt: '' } });
    await until(() => c.of('chat').length === 1);
    const user = `u${Date.now()}`;
    const results = [];
    for (let k = 0; k < 6; k++) results.push((await (k % 2 ? a : b).ctx.limiters.chat.hit(user)).allowed);
    expect(results).toEqual([true, true, true, true, true, false]);
    await a.stop();
    await b.stop();
  });
});
