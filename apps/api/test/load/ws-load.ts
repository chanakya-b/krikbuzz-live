/**
 * Measures delivery to concurrent fans against a real server in its own process.
 * Latency runs from the moment a delivery is generated (before it is stored) to receipt by a client.
 */
import type { ServerEvent } from '@krikbuzz/shared';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { WebSocket } from 'ws';
import { freshDatabase } from '../helpers';

const CLIENTS = Number(process.env.CLIENTS ?? 50);
const SECONDS = Number(process.env.SECONDS ?? 40);
const INTERVAL = process.env.INTERVAL_MS ?? '500';
const PORT = 4599;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
  cwd: path.resolve(import.meta.dirname, '../..'), stdio: ['ignore', 'ignore', 'inherit'],
  env: {
    ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATABASE_URL: freshDatabase('load'), LOG_LEVEL: 'error',
    JWT_SECRET: 'load-test-secret-at-least-32-characters', SIMULATOR_NORMAL_DELAY_MS: INTERVAL, SIMULATOR_WICKET_DELAY_MS: INTERVAL, AI_PROVIDER: '', REDIS_URL: '',
  },
});
process.on('exit', () => server.kill());
for (let k = 0; ; k++) {
  if (await fetch(`http://127.0.0.1:${PORT}/api/health`).then((r) => r.ok, () => false)) break;
  if (k > 100) throw new Error('Server did not start');
  await wait(100);
}

const latencies: number[] = [];
let reconnects = 0;
let finished = false;
class Fan {
  seqs: number[] = [];
  ws!: WebSocket;
  constructor(readonly flaky: boolean) { this.open(); }
  open() {
    const since = this.seqs.at(-1);
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?matchId=demo${since === undefined ? '' : `&since=${since}`}`);
    let live = false;
    this.ws.on('message', (raw) => {
      const e = JSON.parse(String(raw)) as ServerEvent;
      if (e.type === 'replay_complete') live = true;
      if (e.type !== 'ball') return;
      this.seqs.push(e.seq);
      if (live) latencies.push(Date.now() - Date.parse(e.ball.timestamp));
    });
    this.ws.on('error', () => {});
    this.ws.on('close', () => { if (!finished) { reconnects++; setTimeout(() => this.open(), 700); } });
  }
}
const fans = Array.from({ length: CLIENTS }, (_, k) => new Fan(k % 5 === 0));
const churn = setInterval(() => { const f = fans.filter((x) => x.flaky); f[Math.floor(Math.random() * f.length)]!.ws.terminate(); }, 1000);
await wait(SECONDS * 1000);
clearInterval(churn);
await wait(2000);
finished = true;
const end = Math.min(...fans.map((f) => f.seqs.at(-1)!));

let missing = 0, duplicates = 0, misordered = 0;
for (const f of fans) {
  const s = f.seqs.filter((x) => x <= end);
  const unique = new Set(s);
  duplicates += s.length - unique.size;
  missing += end - s[0]! + 1 - unique.size;
  misordered += s.filter((x, k) => k > 0 && x < s[k - 1]!).length;
}
latencies.sort((a, b) => a - b);
const p = (q: number) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))];
console.log(JSON.stringify({
  clients: CLIENTS, seconds: SECONDS, ballIntervalMs: Number(INTERVAL), balls: end, liveDeliveries: latencies.length, forcedReconnects: reconnects,
  latencyMs: { p50: p(0.5), p95: p(0.95), p99: p(0.99), max: latencies.at(-1) }, missing, duplicates, misordered,
}, null, 2));
fans.forEach((f) => f.ws.close());
server.kill('SIGTERM');
await wait(500);
process.exit(missing || duplicates || misordered || latencies.at(-1)! > 1000 ? 1 : 0);
