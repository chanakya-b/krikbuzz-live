import type { BallDto, ServerEvent, SimulateInput } from '@krikbuzz/shared';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import request from 'supertest';
import { WebSocket } from 'ws';
import { loadEnv } from '../src/config/env';
import { startInstance } from '../src/instance';

const BASE = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/krikbuzz_test';
const ROOT = path.resolve(import.meta.dirname, '../../..');
export const ADMIN = { email: 'admin@example.test', password: 'admin-test-password' };

/** A fresh, migrated schema, so test files can run in parallel. */
export function freshDatabase(name: string): string {
  const url = `${BASE}?schema=${name}_${process.pid}_${Date.now().toString(36)}`;
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: ROOT, env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe',
  });
  return url;
}

export function boot(databaseUrl: string, env: Record<string, string> = {}, opts = { simulate: false }) {
  return startInstance(loadEnv({
    NODE_ENV: 'test', PORT: '0', DATABASE_URL: databaseUrl, JWT_SECRET: 'test-secret-that-is-at-least-32-chars',
    ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, SIMULATOR_NORMAL_DELAY_MS: '100', SIMULATOR_WICKET_DELAY_MS: '250', ...env,
  }), opts);
}
export type Instance = Awaited<ReturnType<typeof boot>>;
export const api = (i: Instance) => request(i.server);
export const M = '/api/matches/demo';

let n = 0;
export async function newFan(i: Instance, name = `Fan ${++n}`) {
  const r = await api(i).post('/api/auth/signup').send({ name, email: `fan${++n}-${Date.now()}@example.test`, password: 'password-123' });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { ...r.body.user, auth: { Authorization: `Bearer ${r.body.token}` } } as { id: string; name: string; email: string; auth: { Authorization: string } };
}
export async function adminAuth(i: Instance) {
  const r = await api(i).post('/api/auth/login').send(ADMIN);
  return { Authorization: `Bearer ${r.body.token}` };
}
export async function bowl(i: Instance, ...outcomes: SimulateInput['outcome'][]) {
  const events: Extract<ServerEvent, { type: 'ball' }>[] = [];
  for (const outcome of outcomes) {
    const e = await i.ctx.balls.bowl('demo', { outcome });
    events.push(e);
  }
  return events;
}
export const bowlN = (i: Instance, count: number, outcome?: SimulateInput['outcome']) => bowl(i, ...Array.from({ length: count }, () => outcome));

export class TestClient {
  events: ServerEvent[] = [];
  closeCode: number | null = null;
  ws: WebSocket;
  constructor(port: number, query: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
    this.ws.on('message', (d) => this.events.push(JSON.parse(String(d))));
    this.ws.on('close', (c) => { this.closeCode = c; });
    this.ws.on('error', () => {});
  }
  get balls() { return this.events.filter((e) => e.type === 'ball') as Extract<ServerEvent, { type: 'ball' }>[]; }
  get seqs() { return this.balls.map((b) => b.seq); }
  of<T extends ServerEvent['type']>(type: T) { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
  close() { this.ws.close(); }
}
export async function until(check: () => unknown, ms = 8000, what = String(check)) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
export async function connect(port: number, query = 'matchId=demo') {
  const c = new TestClient(port, query);
  await until(() => c.of('replay_complete').length > 0, 8000, 'replay_complete');
  return c;
}
export const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
export const contiguous = (seqs: number[]) => seqs.every((s, i) => i === 0 || s === seqs[i - 1]! + 1);

/** Stands in for a model provider's HTTP API, so provider behaviour can be tested without a key. */
export class StubAi {
  calls: { system: string; user: any }[] = [];
  handler: (system: string, user: any) => unknown = () => ({});
  status = 200;
  /** Models that always answer 503, as an overloaded provider does. */
  busy = new Set<string>();
  /** Models whose daily quota is used up. */
  spent = new Set<string>();
  /** Models that take six seconds. */
  slow = new Set<string>();
  models: string[] = [];
  delayMs = 0;
  headers: Record<string, string> = {};
  private server!: Server;
  async start() {
    this.server = createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      const { messages, model } = JSON.parse(body);
      this.models.push(model);
      const [system, user] = [messages[0].content, JSON.parse(messages[1].content)];
      this.calls.push({ system, user });
      if (this.slow.has(model)) await new Promise((r) => setTimeout(r, 6000));
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      if (this.spent.has(model)) return void res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '50000' }).end('{}');
      res.writeHead(this.busy.has(model) ? 503 : this.status, { 'content-type': 'application/json', ...this.headers });
      const out = this.handler(system, user);
      res.end(JSON.stringify({ choices: [{ message: { content: typeof out === 'string' ? out : JSON.stringify(out) } }] }));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    return {
      AI_PROVIDER: 'openai', AI_API_KEY: 'stub-key', AI_MIN_INTERVAL_MS: '50', COMMENTARY_FALLBACK_MS: '3000', AI_REQUESTS_PER_MINUTE: '1000',
      AI_BASE_URL: `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`,
    };
  }
  stop() { this.server.closeAllConnections(); this.server.close(); }
}
export type { BallDto };
