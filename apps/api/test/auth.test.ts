import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminAuth, api, boot, freshDatabase, M, newFan, type Instance } from './helpers';

let i: Instance;
beforeAll(async () => { i = await boot(freshDatabase('auth')); });
afterAll(() => i?.stop());
const creds = { name: 'Asha', email: 'Asha@Example.test', password: 'password-123' };

describe('authentication', () => {
  it('health responds exactly as specified', async () => {
    const r = await api(i).get('/api/health');
    expect([r.status, r.body]).toEqual([200, { status: 'ok' }]);
  });
  it('signs up as a fan, ignoring a requested admin role, and stores only a hash', async () => {
    const r = await api(i).post('/api/auth/signup').send({ ...creds, role: 'admin' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ token: expect.any(String), user: { id: expect.any(String), name: 'Asha', email: 'asha@example.test', role: 'fan' } });
    const row = await i.ctx.prisma.user.findUniqueOrThrow({ where: { email: 'asha@example.test' } });
    expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(row.role).toBe('fan');
  });
  it('rejects a duplicate email, whatever its case', async () => {
    const r = await api(i).post('/api/auth/signup').send({ ...creds, email: 'ASHA@example.test' });
    expect([r.status, r.body.error.code]).toEqual([409, 'EMAIL_TAKEN']);
  });
  it('validates signup fields and malformed bodies', async () => {
    const r = await api(i).post('/api/auth/signup').send({ name: '', email: 'nope', password: 'short' });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.error.fields).sort()).toEqual(['email', 'name', 'password']);
    expect((await api(i).post('/api/auth/signup')).status).toBe(400);
    expect((await api(i).post('/api/auth/login').set('content-type', 'application/json').send('{bad')).status).toBe(400);
  });
  it('logs in, and gives the same error for a wrong password and an unknown email', async () => {
    const ok = await api(i).post('/api/auth/login').send(creds);
    expect(ok.status).toBe(200);
    expect(ok.body.user.name).toBe('Asha');
    const me = await api(i).get('/api/auth/me').set('Authorization', `Bearer ${ok.body.token}`);
    expect(me.body.user.email).toBe('asha@example.test');
    const wrong = await api(i).post('/api/auth/login').send({ ...creds, password: 'wrong-password' });
    const unknown = await api(i).post('/api/auth/login').send({ ...creds, email: 'nobody@example.test' });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body).toEqual(unknown.body);
  });
  it('limits repeated login attempts', async () => {
    const codes: number[] = [];
    for (let k = 0; k < 11; k++) codes.push((await api(i).post('/api/auth/login').send({ email: 'brute@example.test', password: 'x' })).status);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('evaluator logins', () => {
  const login = (x: Instance, email: string, password: string) => api(x).post('/api/auth/login').send({ email, password });
  it('exist only when a password is set, with one fan and one admin', async () => {
    expect((await login(i, 'admin.test@krikbuzz.test', 'public-password')).status).toBe(401);
    const x = await boot(freshDatabase('eval'), { EVALUATOR_PASSWORD: 'public-password' });
    const roles = [];
    for (const who of ['fan', 'admin']) {
      const r = await login(x, `${who}.test@krikbuzz.test`, 'public-password');
      const sim = await api(x).post(`${M}/simulate`).set({ Authorization: `Bearer ${r.body.token}` }).send({});
      roles.push([r.status, r.body.user.role, sim.status]);
    }
    expect(roles).toEqual([[200, 'fan', 403], [200, 'admin', 200]]);
    await x.stop();
  });
});

describe('authorisation', () => {
  const simulate = (h: Record<string, string>) => api(i).post(`${M}/simulate`).set(h).send({ action: 'ball' });
  it('rejects missing, malformed, forged, unsigned and expired tokens', async () => {
    const { id } = await newFan(i);
    const secret = i.ctx.env.JWT_SECRET;
    const bad = [
      {}, { Authorization: 'Bearer nonsense' }, { Authorization: 'Basic abc' },
      { Authorization: `Bearer ${jwt.sign({}, 'another-secret-another-secret-123', { subject: id })}` },
      { Authorization: `Bearer ${jwt.sign({}, '', { subject: id, algorithm: 'none' })}` },
      { Authorization: `Bearer ${jwt.sign({}, secret, { subject: id, expiresIn: -10 })}` },
    ] as Record<string, string>[];
    for (const h of bad) expect((await simulate(h)).status).toBe(401);
  });
  it('refuses fans, even with an admin claim inside the token', async () => {
    const fan = await newFan(i);
    expect((await simulate(fan.auth)).status).toBe(403);
    const claimed = jwt.sign({ role: 'admin' }, i.ctx.env.JWT_SECRET, { subject: fan.id });
    expect((await simulate({ Authorization: `Bearer ${claimed}` })).status).toBe(403);
  });
  it('lets the admin control the simulation', async () => {
    const h = await adminAuth(i);
    const r = await simulate(h);
    expect(r.status).toBe(200);
    expect(r.body.seqs).toHaveLength(1);
    const send = (body: object) => api(i).post(`${M}/simulate`).set(h).send(body);
    expect((await send({ action: 'stop' })).body.simulator).toBe('stopped');
    expect((await send({ action: 'start' })).body.simulator).toBe('running');
    expect((await send({ action: 'explode' })).status).toBe(400);
    expect((await send({ count: 6, outcome: '1' })).body.seqs).toHaveLength(6);
    expect((await api(i).post('/api/matches/none/simulate').set(h).send({})).status).toBe(404);
  });
});
