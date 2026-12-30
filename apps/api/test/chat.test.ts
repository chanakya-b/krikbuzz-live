import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MemoryRateLimiter } from '../src/config/rateLimiter';
import { moderate } from '../src/modules/chat/moderation';
import { api, boot, connect, freshDatabase, M, newFan, StubAi, until, type Instance } from './helpers';

let i: Instance;
const stub = new StubAi();
beforeAll(async () => { i = await boot(freshDatabase('chat'), await stub.start()); });
afterAll(async () => { await i?.stop(); stub.stop(); });
afterEach(() => { stub.status = 200; stub.handler = () => ({ allowed: true }); });
stub.handler = () => ({ allowed: true });
type Fan = Awaited<ReturnType<typeof newFan>>;
const say = (f: Fan, text: unknown) => api(i).post(`${M}/chat`).set(f.auth).send({ text });

describe('chat', () => {
  it('stores and broadcasts an accepted message', async () => {
    const f = await newFan(i, 'Meera');
    const c = await connect(i.port);
    const r = await say(f, '  Great shot! ');
    expect(r.status).toBe(201);
    expect(r.body.message).toMatchObject({ name: 'Meera', text: 'Great shot!' });
    await until(() => c.of('chat').length === 1);
    expect(c.of('chat')[0]!.message).toEqual(r.body.message);
    expect((await api(i).get(`${M}/chat`)).body.messages.at(-1)).toEqual(r.body.message);
    c.close();
  });
  it('requires login and valid text', async () => {
    const f = await newFan(i);
    expect((await api(i).post(`${M}/chat`).send({ text: 'hi' })).status).toBe(401);
    for (const t of ['', '   ', 'x'.repeat(281), 5, undefined]) expect((await say(f, t)).status).toBe(400);
  });
  it('allows five messages, then returns 429 with Retry-After, per user', async () => {
    const [f, g] = [await newFan(i), await newFan(i)];
    const all = await Promise.all(Array.from({ length: 8 }, (_, k) => say(f, `message ${k}`)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(5);
    const limited = all.filter((r) => r.status === 429);
    expect(limited).toHaveLength(3);
    expect(Number(limited[0]!.headers['retry-after'])).toBeGreaterThan(0);
    expect((await say(g, 'hello')).status).toBe(201);
  });
  it('uses a rolling window, not fixed blocks', async () => {
    let now = 0;
    const l = new MemoryRateLimiter(5, 10_000, () => now);
    const at = async (t: number) => { now = t; return (await l.hit('u')).allowed; };
    for (const t of [0, 6000, 7000, 8000, 9000]) expect(await at(t)).toBe(true);
    expect(await at(9999)).toBe(false);
    expect(await at(10_001)).toBe(true);
    expect(await at(10_002)).toBe(false);
    expect(await at(16_001)).toBe(true);
  });
});

describe('moderation', () => {
  it('returns 422 when the model rejects, and neither stores nor broadcasts', async () => {
    const f = await newFan(i);
    const c = await connect(i.port);
    stub.handler = () => ({ allowed: false });
    const r = await say(f, 'subtle abuse the rules miss');
    expect([r.status, r.body.error.code]).toEqual([422, 'MESSAGE_REJECTED']);
    expect(await i.ctx.prisma.chatMessage.count({ where: { userId: f.id } })).toBe(0);
    expect(c.of('chat')).toHaveLength(0);
    c.close();
  });
  it('blocks plain and disguised abuse without needing the model', async () => {
    const before = stub.calls.length;
    for (const t of ['fuck off', 'F.U.C.K you', 'you are a b.i.t.c.h', 'u r a b i t c h', 'you b1tch', 'I will kill you', 'kill yourself', 'shiiiiit player', 'madarchod', 'go die']) {
      expect((await moderate(t, i.ctx.ai)).allowed, t).toBe(false);
    }
    expect(stub.calls.length).toBe(before);
  });
  it('allows ordinary cricket talk under the strict rules', async () => {
    for (const t of ['What a killer shot!', 'Dead ball?', 'We will beat them', 'That was a rubbish delivery', 'Bowl him a bouncer', '6 off 12 needed, 145/3', 'Shot of the day', 'Bumrah would hit the stumps', 'nice assist from the class act', 'Scunthorpe fan here', 'Come on M U M B A I', 'What a c.a.t.c.h', 'a s.i.x and a f.o.u.r', 'I a m so happy']) {
      expect((await moderate(t, null)).allowed, t).toBe(true);
    }
  });
  it('falls back to stricter rules when the provider fails, hiding its error', async () => {
    const f = await newFan(i);
    stub.status = 500;
    expect((await say(f, 'Lovely cover drive')).status).toBe(201);
    const r = await say(f, 'you are an idiot');
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body)).not.toMatch(/provider|500|stub/i);
  });
});
