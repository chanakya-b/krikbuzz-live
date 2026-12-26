import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as moderation from '../src/modules/chat/moderation';
import { api, boot, bowl, bowlN, connect, freshDatabase, M, newFan, TestClient, until, type Instance } from './helpers';

let url: string;
let i: Instance;
beforeAll(async () => { url = freshDatabase('matches'); i = await boot(url); });
afterAll(() => i?.stop());
const get = async (path: string) => (await api(i).get(`/api/matches/${path}`)).body;
type Fan = Awaited<ReturnType<typeof newFan>>;
const say = (f: Fan, text: string, id = 'demo') => api(i).post(`/api/matches/${id}/chat`).set(f.auth).send({ text });
const predict = (f: Fan, id: string, body: object) => api(i).post(`/api/matches/${id}/predictions`).set(f.auth).send(body);
/** 10 wickets for 0, then a single wins it. */
const playMatch = async () => { await bowlN(i, 10, 'wicket'); await bowl(i, '1'); };

describe('one match after another', () => {
  let fan: Fan;
  it('finishes a match, keeps its record, and starts the next with its own identity', async () => {
    fan = await newFan(i, 'Meera');
    await predict(fan, 'demo', { innings: 1, over: 1, bucket: '0-5' });
    expect((await say(fan, 'First match message')).body.message.cycle).toBe(1);
    await playMatch();
    const done = (await get('demo')).match;
    expect(done).toMatchObject({ id: 'demo', instanceId: 'demo-1', status: 'completed', state: { result: 'Bengaluru Blazers won by 10 wickets' } });
    expect((await get('demo/history')).matches).toEqual([]); // still on show as the current match

    const [first] = await bowl(i, '4');
    const now = (await get('demo')).match;
    expect(now).toMatchObject({ id: 'demo', instanceId: 'demo-2', cycle: 2, status: 'live', cycleStartSeq: first!.seq, score: { runs: 4, wickets: 0 } });
    expect((await get('demo/history')).matches).toMatchObject([{
      id: 'demo-1', number: 1, result: 'Bengaluru Blazers won by 10 wickets',
      innings: [{ team: 'Mumbai Monsoons', runs: 0, wickets: 10, overs: '1.4' }, { team: 'Bengaluru Blazers', runs: 1, wickets: 0, overs: '0.1' }],
    }]);
    expect((await get('demo-2')).match.id).toBe('demo'); // the live match answers to both names
    expect((await get('')).matches.map((m: any) => m.id)).toEqual(['demo']);
  });
  it('starts the new match with an empty chat and keeps the old one readable', async () => {
    expect((await get('demo/chat')).messages).toEqual([]);
    expect((await get('demo-1/chat')).messages.map((m: any) => m.text)).toEqual(['First match message']);
    expect((await say(fan, 'Second match message', 'demo-2')).status).toBe(201);
    expect((await get('demo/chat')).messages.map((m: any) => m.text)).toEqual(['Second match message']);
    const late = await say(fan, 'Too late', 'demo-1');
    expect([late.status, late.body.error.code]).toEqual([409, 'MATCH_OVER']);
  });
  it('starts the new match with an empty leaderboard and leaves the old one alone', async () => {
    const before = (await get('demo-1/leaderboard')).leaderboard;
    expect(before).toMatchObject([{ name: 'Meera', points: 10, settled: 1 }]);
    expect((await get('demo/leaderboard')).leaderboard).toEqual([]);
    expect((await api(i).get(`${M}/predictions/me`).set(fan.auth)).body.predictions).toEqual([]);
    expect((await predict(fan, 'demo-2', { innings: 1, over: 2, bucket: '11+' })).status).toBe(201);
    const late = await predict(fan, 'demo-1', { innings: 1, over: 3, bucket: '11+' });
    expect([late.status, late.body.error.code]).toEqual([409, 'MATCH_OVER']);
    await bowlN(i, 11, 'dot');
    expect((await get('demo/leaderboard')).leaderboard).toMatchObject([{ name: 'Meera', points: 0, settled: 1 }]);
    expect((await get('demo-1/leaderboard')).leaderboard).toEqual(before);
    expect((await api(i).get('/api/matches/demo-1/predictions/me').set(fan.auth)).body.predictions).toMatchObject([{ over: 1, points: 10, actualRuns: 0 }]);
  });
  it('keeps balls, scorecard, summaries and answers of the old match apart', async () => {
    const old = (await get('demo-1')).match;
    expect(old).toMatchObject({ id: 'demo-1', status: 'completed', score: { runs: 1, wickets: 0 }, cycleStartSeq: 1, lastSeq: 11 });
    expect((await get('demo-1/balls')).balls.map((b: any) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect((await get('demo-2/balls')).balls[0].seq).toBe(12);
    await until(async () => (await get('demo-1/summaries')).summaries.length === 2);
    expect((await get('demo/summaries')).summaries).toEqual([]);
    expect((await api(i).post('/api/matches/demo-1/ask').send({ question: 'Who won?' })).body.answer).toBe('Bengaluru Blazers won by 10 wickets.');
  });
  it('files a message under the match it was written in, even if the next starts during moderation', async () => {
    const c = await connect(i.port);
    const real = moderation.moderate;
    vi.spyOn(moderation, 'moderate').mockImplementation(async (t, ai) => { await i.ctx.balls.reset('demo'); return real(t, ai); });
    const r = await say(await newFan(i), 'Written in match two');
    vi.restoreAllMocks();
    expect(r.body.message.cycle).toBe(2);
    await until(() => c.of('chat').length === 1);
    expect((await get('demo/chat')).messages).toEqual([]);
    expect((await get('demo-2/chat')).messages.at(-1).text).toBe('Written in match two');
    c.close();
  });
  it('records an unfinished match as abandoned, and voids its open predictions', async () => {
    await predict(fan, 'demo', { innings: 1, over: 5, bucket: '0-5' });
    await bowl(i, '6');
    await i.ctx.balls.reset('demo');
    await i.ctx.balls.reset('demo'); // replaced before a ball was bowled, so it is not history
    const { matches } = await get('demo/history');
    expect(matches.map((m: any) => [m.id, m.result])).toEqual([['demo-3', 'Match abandoned'], ['demo-2', 'Match abandoned'], ['demo-1', 'Bengaluru Blazers won by 10 wickets']]);
    expect((await api(i).get('/api/matches/demo-3/predictions/me').set(fan.auth)).body.predictions).toMatchObject([{ status: 'void' }]);
  });
  it('continues the same match after a restart, and does not settle anything twice', async () => {
    await playMatch();
    const { instanceId } = (await get('demo')).match;
    const boards = await get('demo-1/leaderboard');
    await i.stop();
    i = await boot(url);
    expect((await get('demo')).match).toMatchObject({ instanceId, status: 'completed' });
    expect(await get('demo-1/leaderboard')).toEqual(boards);
  });
  it('subscribes only to the live stream', async () => {
    const c = new TestClient(i.port, 'matchId=demo-1&since=0');
    await until(() => c.closeCode !== null);
    expect(c.closeCode).toBe(4404);
    for (const id of ['demo-999', 'demo-0', 'other-1']) expect((await api(i).get(`/api/matches/${id}`)).status, id).toBe(404);
  });
  it('rebuilds records for matches played before histories existed', async () => {
    const before = (await get('demo/history')).matches.find((m: any) => m.id === 'demo-1');
    await i.ctx.prisma.matchInstance.deleteMany({ where: { id: 'demo-1' } });
    await i.stop();
    i = await boot(url);
    expect((await get('demo/history')).matches.find((m: any) => m.id === 'demo-1')).toEqual(before);
  });
});
