import type { BallDto } from '@krikbuzz/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRateLimiter } from '../src/config/rateLimiter';
import { commentaryMatchesBall, fallbackCommentary } from '../src/modules/ai/commentary';
import { CANNOT_ANSWER } from '../src/modules/ai/ask';
import { loadEnv } from '../src/config/env';
import { createProvider, numbersAreGrounded } from '../src/modules/ai/provider';
import { api, boot, bowl, bowlN, connect, freshDatabase, M, StubAi, until, type Instance } from './helpers';

const ask = async (i: Instance, question: string) => (await api(i).post(`${M}/ask`).send({ question })).body as { answer: string; source: string };

describe('without a provider', () => {
  let i: Instance;
  beforeAll(async () => { i = await boot(freshDatabase('ai0'));
    i.ctx.limiters.ask = new MemoryRateLimiter(1000, 60_000); // this suite asks more than a fan may
  });
  afterAll(() => i?.stop());

  it('answers sensibly before a ball is bowled', async () => {
    expect((await ask(i, 'Who is the top scorer?')).answer).toMatch(/Nobody has scored/);
    expect((await ask(i, 'What is the run rate?')).answer).toContain('0.00');
    expect((await ask(i, 'What happened in the previous over?')).answer).toMatch(/not finished/);
  });
  it('gives every ball one accurate line, stored and broadcast after the ball', async () => {
    const c = await connect(i.port);
    // Openers Deshmukh and Kulkarni: 4, 1, then Kulkarni 6, wide, wicket, dot, dot.
    await bowl(i, '4', '1', '6', 'wide', 'wicket', 'dot', 'dot');
    await until(() => c.of('commentary').length === 7);
    for (const e of c.of('commentary')) {
      expect(c.events.findIndex((x) => x.type === 'ball' && x.seq === e.ballSeq)).toBeLessThan(c.events.indexOf(e));
      expect(e.commentary.source).toBe('fallback');
    }
    const { balls } = (await api(i).get(`${M}/balls`)).body as { balls: BallDto[] };
    expect(balls.every((b) => b.commentary && commentaryMatchesBall(b.commentary.text, b)), JSON.stringify(balls.map((b) => b.commentary))).toBe(true);
    c.close();
  });
  it('answers supported questions with the right figures', async () => {
    // 12/1 after 1.0: Deshmukh 5 (2), Kulkarni 6 (2), out.
    const cases: [string, RegExp][] = [
      ['Who is the top scorer?', /Rohan Kulkarni.*6 runs off 2/],
      ['How many runs has the team scored?', /12\/1 after 1\.0/],
      ['How many wickets have fallen?', /lost 1 wicket/],
      ['What is the current run rate?', /12\.00/],
      ['Who is currently batting?', /Vihaan Sethi|Aarav Deshmukh/],
      ['Who is bowling?', /is bowling/],
      ['How many runs are required to win?', /first innings/],
      ['What happened in the previous over?', /Over 1.*12 runs with 1 wicket/],
      ['How many boundaries have been scored?', /2 boundaries: 1 four and 1 six/],
      ['How many sixes?', /1 six/],
      ['How many extras?', /1 extra/],
      ['How many runs has Deshmukh scored?', /5 runs off 2 balls/],
      ['Who has the most wickets?', /has the most wickets/],
      ['How many balls are left?', /114 balls/],
      ['Who won?', /still in progress/],
      ['How many runs have Bengaluru Blazers scored?', /not batted yet/],
    ];
    for (const [q, r] of cases) expect((await ask(i, q)).answer, q).toMatch(r);
  });
  it('says so when the data cannot answer', async () => {
    for (const q of ['Who will win the match?', 'What is the weather?', 'What is his career average?', 'Who won the toss?', 'How old is the bowler?', 'Tell me a joke']) {
      expect((await ask(i, q)).answer, q).toBe(CANNOT_ANSWER);
    }
    expect((await api(i).post(`${M}/ask`).send({ question: '' })).status).toBe(400);
  });
  it('describes the chase, the result and stores innings summaries', async () => {
    await bowlN(i, 9, 'wicket');
    expect((await ask(i, 'How many runs are required to win?')).answer).toMatch(/need 13 runs from 120 balls/);
    expect((await ask(i, 'What is the required run rate?')).answer).toContain('0.65');
    await bowl(i, '6', '6', '1');
    expect((await ask(i, 'Who won?')).answer).toBe('Bengaluru Blazers won by 10 wickets.');
    await until(async () => (await api(i).get(`${M}/summaries`)).body.summaries.length === 2);
    const { summaries } = (await api(i).get(`${M}/summaries`)).body;
    expect(summaries[0]).toMatchObject({ innings: 2, source: 'fallback' });
    expect(summaries.every((s: any) => s.highlights.length === 3)).toBe(true);
  });
});

describe('with a provider', () => {
  let i: Instance;
  const stub = new StubAi();
  const good = (_s: string, u: any) => ({ lines: u.map((b: any) => ({ seq: b.seq, text: `${b.batter} faces ${b.bowler}, ball ${b.ball}.` })) });
  beforeAll(async () => { i = await boot(freshDatabase('ai1'), await stub.start()); });
  beforeEach(() => { stub.status = 200; stub.delayMs = 0; stub.handler = good; });
  afterAll(async () => { await i?.stop(); stub.stop(); });

  it('skips the model when nobody is watching', async () => {
    await bowl(i, 'dot');
    await until(async () => (await i.ctx.prisma.commentary.count()) === 1);
    expect(stub.calls).toHaveLength(0);
  });
  it('labels model lines as AI, and a slow model never delays balls', async () => {
    const c = await connect(i.port);
    stub.delayMs = 1000;
    const t = Date.now();
    await bowlN(i, 5, '1');
    await until(() => c.balls.length === 5);
    expect(Date.now() - t).toBeLessThan(900);
    expect(c.of('commentary')).toHaveLength(0);
    await until(() => c.of('commentary').length === 5);
    expect(c.of('commentary').every((e) => e.commentary.source === 'ai')).toBe(true);
    c.close();
  });
  it('shows a template line when AI is slow, then swaps in the AI line', async () => {
    const slow = await boot(freshDatabase('ai3'), { ...await stub.start(), COMMENTARY_FALLBACK_MS: '300' });
    const c = await connect(slow.port);
    stub.delayMs = 900;
    const [e] = await bowl(slow, '4');
    const t = Date.now();
    await until(() => c.of('commentary').length === 1);
    expect(Date.now() - t).toBeLessThan(700);
    expect(c.of('commentary')[0]).toMatchObject({ ballSeq: e!.seq, commentary: { source: 'fallback' } });
    await until(() => c.of('commentary').length === 2);
    expect(c.of('commentary')[1]).toMatchObject({ ballSeq: e!.seq, commentary: { source: 'ai' } });
    expect(await slow.ctx.prisma.commentary.findMany({ select: { ballSeq: true, status: true } })).toEqual([{ ballSeq: e!.seq, status: 'generated' }]);
    c.close();
    await slow.stop();
  });
  it('lets later balls get their lines while an earlier call is stuck, and never asks twice', async () => {
    const c = await connect(i.port);
    stub.delayMs = 2000;
    const [stuck] = await bowl(i, '4');
    await until(() => stub.calls.some((x) => Array.isArray(x.user) && x.user.some((b: any) => b.seq === stuck!.seq)));
    stub.delayMs = 0;
    const [next] = await bowl(i, '6');
    i.ctx.commentary.enqueue(next!.ball); // announced twice, for example by a retry
    await until(() => c.of('commentary').length === 1, 1500);
    expect(c.of('commentary')[0]!.ballSeq).toBe(next!.seq);
    await until(() => c.of('commentary').length === 2);
    expect(c.of('commentary')[1]).toMatchObject({ ballSeq: stuck!.seq, commentary: { source: 'ai' } });
    const asked = stub.calls.filter((x) => Array.isArray(x.user)).flatMap((x) => x.user.map((b: any) => b.seq)).filter((s) => s === next!.seq || s === stuck!.seq);
    expect(asked).toHaveLength(2);
    c.close();
  });
  it('leaves no ball without a line when the server stops', async () => {
    const x = await boot(freshDatabase('ai4'), await stub.start());
    const c = await connect(x.port);
    stub.delayMs = 5000;
    await bowl(x, 'dot', 'dot', 'dot');
    await x.stop();
    const y = await boot(x.ctx.env.DATABASE_URL, {});
    expect(await y.ctx.prisma.commentary.count()).toBe(3);
    c.close();
    await y.stop();
  });
  it('replaces lines that contradict the ball', async () => {
    const c = await connect(i.port);
    stub.handler = (_s, u) => ({ lines: u.map((b: any) => ({ seq: b.seq, text: 'SIX! That brings up a century on 100!' })) });
    await bowl(i, 'dot');
    await until(() => c.of('commentary').length === 1);
    expect(c.of('commentary')[0]!.commentary.source).toBe('fallback');
    c.close();
  });
  it('uses a grounded model answer and discards one with invented figures', async () => {
    stub.handler = () => ({ answerable: true, answer: 'Mumbai Monsoons are batting.' });
    expect(await ask(i, 'Who is batting?')).toEqual({ answer: 'Mumbai Monsoons are batting.', source: 'ai' });
    stub.handler = () => ({ answerable: true, answer: 'They have scored 987 runs.' });
    const r = await ask(i, 'How many runs has the team scored?');
    expect(r.source).toBe('fallback');
    expect(r.answer).not.toContain('987');
    stub.handler = () => ({ answerable: false });
    expect((await ask(i, 'What is the capital of France?')).answer).toBe(CANNOT_ANSWER);
  });
  it('keeps the match and answers going when the provider fails, then pauses calls', async () => {
    const c = await connect(i.port);
    stub.status = 429;
    await bowl(i, '4');
    await until(() => c.of('commentary').length === 1);
    expect(c.of('commentary')[0]!.commentary.source).toBe('fallback');
    const calls = stub.calls.length;
    await bowlN(i, 3);
    await until(() => c.of('commentary').length === 4);
    expect((await ask(i, 'What is the score?')).answer).toMatch(/Mumbai Monsoons/);
    expect(stub.calls.length).toBe(calls);
    c.close();
  });
});

describe('request budget', () => {
  const req = { system: 's', user: '{}', timeoutMs: 2000 };
  const provider = async (stub: StubAi, perMinute: string) =>
    createProvider(loadEnv({ ...(await stub.start()), DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32), AI_REQUESTS_PER_MINUTE: perMinute }))!;

  it('keeps half of each minute for people, and never exceeds the limit', async () => {
    const stub = new StubAi();
    const ai = await provider(stub, '6');
    for (let k = 0; k < 3; k++) await ai.complete({ ...req, background: true });
    expect([ai.availableInBackground, ai.available, ai.paused]).toEqual([false, true, false]);
    await expect(ai.complete({ ...req, background: true })).rejects.toThrow(/budget/);
    for (let k = 0; k < 3; k++) await ai.complete(req);
    expect(ai.available).toBe(false);
    await expect(ai.complete(req)).rejects.toThrow(/budget/);
    expect(stub.calls).toHaveLength(6);
    stub.stop();
  });
  it('uses the fallback model when the main one is busy', async () => {
    const stub = new StubAi();
    const ai = createProvider(loadEnv({ ...(await stub.start()), DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32), AI_MODEL: 'main', AI_FALLBACK_MODEL: 'spare' }))!;
    stub.busy.add('main');
    for (let k = 0; k < 4; k++) await ai.complete(req);
    expect(stub.models.slice(0, 2)).toEqual(['main', 'spare']);
    expect(ai.paused).toBe(false);
    stub.stop();
  });
  it('shares calls between two models, and asks the second when the first is slow', async () => {
    const stub = new StubAi();
    const ai = createProvider(loadEnv({ ...(await stub.start()), DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32), AI_MODEL: 'main', AI_FALLBACK_MODEL: 'spare', AI_REQUESTS_PER_MINUTE: '3' }))!;
    for (let k = 0; k < 4; k++) await ai.complete(req);
    expect(stub.models).toEqual(['main', 'spare', 'main', 'spare']);
    stub.slow.add('main');
    const t = Date.now();
    await ai.complete({ ...req, timeoutMs: 8000 });
    expect(Date.now() - t).toBeLessThan(3500);
    expect(stub.models.slice(4)).toEqual(['main', 'spare']);
    await expect(ai.complete(req)).rejects.toThrow(/budget/); // three each, and no more
    stub.stop();
  });
  it('after a refusal, waits only as long as the provider asks', async () => {
    const stub = new StubAi();
    const ai = await provider(stub, '100');
    stub.status = 429;
    stub.headers = { 'retry-after': '1' };
    await expect(ai.complete(req)).rejects.toThrow('429');
    expect(ai.paused).toBe(true);
    stub.status = 200;
    await until(() => ai.available, 2000);
    await ai.complete(req);
    stub.stop();
  });
});

describe('question limit', () => {
  it('returns 429 after twenty questions in a minute', async () => {
    const i = await boot(freshDatabase('ai2'));
    const codes = [];
    for (let k = 0; k < 21; k++) codes.push((await api(i).post(`${M}/ask`).send({ question: 'score?' })).status);
    expect(codes.filter((c) => c === 200)).toHaveLength(20);
    expect(codes[20]).toBe(429);
    await i.stop();
  });
});

describe('grounding checks', () => {
  it('rejects shots and field positions, which are never recorded', () => {
    const b = { batter: 'Ishaan Patkar', bowler: 'Tejas Murthy', batterRuns: 4, extras: 0, totalRuns: 4, inningsRuns: 5, inningsWickets: 0 } as BallDto;
    expect(commentaryMatchesBall('Murthy is punched away through the field by Patkar for four!', b)).toBe(false);
    expect(commentaryMatchesBall('Patkar drives through the covers for four!', b)).toBe(false);
    for (const t of ['Four! Patkar is off the mark.', 'Four, down the leg side from Murthy.', 'Four, and it strays down leg.', 'Four! Murthy starts his spell badly.', 'Four, and the score moves to sixty.']) {
      expect(commentaryMatchesBall(t, b), t).toBe(false);
    }
    expect(commentaryMatchesBall('Four! Patkar will enjoy that one, and Murthy will not.', b)).toBe(true);
  });
  it('does not mistake ordinary words for field positions', () => {
    const b = { batter: 'A B', bowler: 'C D', batterRuns: 0, extras: 0, totalRuns: 0, isWicket: true, wicketType: 'caught', inningsRuns: 19, inningsWickets: 3 } as BallDto;
    expect(commentaryMatchesBall('Gone! Caught, and the score slips to 19/3.', b)).toBe(true);
    expect(commentaryMatchesBall('Gone! Caught at slip, 19/3.', b)).toBe(false);
  });
  it('compares figures written as digits or words', () => {
    expect(numbersAreGrounded('They need 13 from two overs', '{"a":13,"b":2}')).toBe(true);
    expect(numbersAreGrounded('A fine 50', '{"a":49}')).toBe(false);
  });
  it('varies template lines between consecutive balls', () => {
    const b = { batter: 'A B', bowler: 'C D', batterRuns: 0, extras: 0, totalRuns: 0, inningsRuns: 5, inningsWickets: 0 } as BallDto;
    expect(new Set([1, 2, 3, 4, 5].map((seq) => fallbackCommentary({ ...b, seq }))).size).toBe(5);
  });
});
