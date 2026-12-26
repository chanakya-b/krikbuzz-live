import { diff, type MatchDto, type ServerEvent } from '@krikbuzz/shared';
import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Context } from '../../context';
import { ballsSince, toMatchDto } from '../matches/service';

interface Client {
  ws: WebSocket;
  matchId: string;
  /** Sequence of the last ball sent on this connection. */
  lastSeq: number;
  /** While true, live events wait in `buffer` behind the replay. */
  replaying: boolean;
  buffer: ServerEvent[];
  alive: boolean;
  /** The page is in a background tab or behind a locked screen, so AI commentary would go unread. */
  away: boolean;
  /** Keeps the whole scorecard, from the changes sent with each ball. Others get the score alone. */
  delta: boolean;
}

const MAX_BACKLOG_BYTES = 4 * 1024 * 1024;
const REPLAY_PAGE = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class WebSocketHub {
  private rooms = new Map<string, Set<Client>>();
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  /** The last score announced for each match, which every live client has. */
  private latest = new Map<string, MatchDto>();
  private timers: NodeJS.Timeout[] = [];
  private polling = false;
  private pollCount = 0;

  constructor(private ctx: Context) {
    ctx.bus.subscribe((e) => this.dispatch(e));
  }

  attach(server: Server) {
    server.on('upgrade', (req, socket, head) => {
      let url: URL;
      try {
        url = new URL(req.url ?? '', 'http://localhost');
      } catch {
        return socket.destroy();
      }
      if (url.pathname !== '/ws') return socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.accept(ws, url.searchParams).catch((err) => {
          this.ctx.logger.error({ err }, 'WebSocket setup failed');
          ws.close(1011, 'Server error');
        });
      });
    });
    this.timers.push(
      setInterval(() => this.heartbeat(), 25_000),
      setInterval(() => void this.poll(), 700),
    );
    for (const t of this.timers) t.unref();
  }

  /** Connected fans who have the page in view. */
  viewers() {
    return [...this.rooms.values()].reduce((n, r) => n + [...r].filter((c) => !c.away).length, 0);
  }

  private async accept(ws: WebSocket, params: URLSearchParams) {
    ws.on('error', (err) => this.ctx.logger.warn({ err: err.message }, 'WebSocket error'));
    const matchId = params.get('matchId') ?? '';
    const rawSince = params.get('since');
    if (!matchId || matchId.length > 64) return ws.close(4400, 'matchId is required');
    if (rawSince !== null && !/^\d{1,9}$/.test(rawSince)) return ws.close(4400, 'since must be a non-negative integer');

    // Register before reading history: from here on, nothing can be missed.
    const client: Client = { ws, matchId, lastSeq: 0, replaying: true, buffer: [], alive: true, away: params.get('away') === '1', delta: params.get('delta') === '1' };
    const room = this.rooms.get(matchId) ?? new Set();
    this.rooms.set(matchId, room.add(client));
    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0 && this.rooms.get(matchId) === room) this.rooms.delete(matchId);
      this.ctx.logger.debug({ matchId, viewers: room.size }, 'WebSocket closed');
    });
    ws.on('pong', () => { client.alive = true; });
    ws.on('message', (data) => {
      client.alive = true;
      const text = String(data);
      if (text.includes('"ping"')) this.send(client, { type: 'pong' });
      else if (text.includes('"away"')) client.away = true;
      else if (text.includes('"back"')) client.away = false;
    });

    const match = await this.ctx.prisma.match.findUnique({ where: { id: matchId }, select: { lastSeq: true } });
    if (!match) return ws.close(4404, 'Match not found');
    // No `since` means live only. A `since` from the future (for example a rebuilt database) is clamped.
    client.lastSeq = rawSince === null ? match.lastSeq : Math.min(Number(rawSince), match.lastSeq);
    this.send(client, { type: 'hello', matchId, since: client.lastSeq, lastSeq: match.lastSeq });
    this.ctx.logger.debug({ matchId, since: client.lastSeq, viewers: room.size }, 'WebSocket opened');
    await this.replay(client, true);
  }

  /** Sends stored balls after `lastSeq`, then the buffer, then goes live, with no gap, repeat or reorder. */
  private async replay(client: Client, initial = false) {
    client.replaying = true;
    let count = 0;
    for (let stalled = 0; client.ws.readyState === client.ws.OPEN; ) {
      const match = await this.ctx.prisma.match.findUnique({ where: { id: client.matchId } });
      const before = client.lastSeq;
      for (;;) {
        const page = await ballsSince(this.ctx.prisma, client.matchId, client.lastSeq, REPLAY_PAGE);
        for (const ball of page) {
          this.send(client, { type: 'ball', seq: ball.seq, matchId: client.matchId, ball });
          client.lastSeq = ball.seq;
        }
        count += page.length;
        if (page.length < REPLAY_PAGE) break;
      }
      // The score goes first, so a client that has seen `replay_complete` is fully up to date.
      if (match) this.send(client, { type: 'match', match: toMatchDto(match) });
      if (initial) {
        this.send(client, { type: 'replay_complete', lastSeq: client.lastSeq, count });
        initial = false;
      }

      // Synchronous from here to going live, so no event can slip in between.
      if (this.drain(client)) {
        client.replaying = false;
        return;
      }
      if (client.lastSeq === before && ++stalled > 20) return client.ws.close(1011, 'Could not recover missed events');
      if (client.lastSeq === before) await sleep(50);
    }
  }

  /** Returns false if a gap remains; the unsent tail stays buffered. */
  private drain(client: Client): boolean {
    const queue = client.buffer;
    client.buffer = [];
    for (let i = 0; i < queue.length; i++) {
      const e = queue[i]!;
      if (e.type === 'ball') {
        if (e.seq <= client.lastSeq) {
          // The replay already sent this ball, but read the score just before it was bowled.
          if (e.match) this.send(client, { type: 'match', match: e.match });
          continue;
        }
        if (e.seq !== client.lastSeq + 1) {
          client.buffer = queue.slice(i);
          return false;
        }
        client.lastSeq = e.seq;
      }
      this.send(client, e);
    }
    return true;
  }

  private dispatch(event: ServerEvent) {
    const matchId = event.type === 'match' ? event.match.id : 'matchId' in event ? event.matchId : null;
    if (!matchId) return;
    const before = this.latest.get(matchId);
    if ((event.type === 'ball' || event.type === 'match') && event.match) this.latest.set(matchId, event.match);
    const room = this.rooms.get(matchId);
    if (!room) return;
    // Encoded once for everyone, not once for each fan.
    const payloads = new Map<boolean, Buffer>();
    const payload = (delta: boolean) => payloads.get(delta) ?? payloads.set(delta, this.encode(event, delta, before)).get(delta)!;
    for (const client of room) {
      if (client.replaying) {
        client.buffer.push(event);
        continue;
      }
      if (event.type === 'ball') {
        if (event.seq <= client.lastSeq) continue;
        if (event.seq !== client.lastSeq + 1) {
          client.buffer.push(event);
          this.ctx.logger.warn({ matchId, expected: client.lastSeq + 1, got: event.seq }, 'Sequence gap, recovering from database');
          this.replay(client).catch((err) => {
            this.ctx.logger.error({ err }, 'Gap recovery failed');
            client.ws.close(1011, 'Could not recover missed events');
          });
          continue;
        }
        client.lastSeq = event.seq;
      }
      this.send(client, payload(client.delta));
    }
  }

  /** What a client is sent. A whole scorecard is several packets, so on a poor network it is the first thing to arrive late. */
  private encode(event: ServerEvent, delta: boolean, before?: MatchDto): Buffer {
    let out = event;
    if (event.type === 'ball' && event.match) {
      const { match, ...rest } = event;
      if (!delta) out = { ...rest, score: match.score };
      // Changes make sense only to a client that is sure to hold the score they apply to.
      else if (before?.cycle === match.cycle && before.lastSeq === event.seq - 1) {
        const changes = diff(before, match);
        if (changes) out = { ...rest, delta: changes };
      }
    }
    return Buffer.from(JSON.stringify(out));
  }

  private send(client: Client, event: ServerEvent | Buffer) {
    if (client.ws.readyState !== client.ws.OPEN) return;
    if (!client.replaying && client.ws.bufferedAmount > MAX_BACKLOG_BYTES) {
      // Too slow to keep up. It can reconnect with `since` and lose nothing.
      return client.ws.terminate();
    }
    client.ws.send(Buffer.isBuffer(event) ? event : this.encode(event, client.delta), { binary: false });
  }

  /** Finds balls bowled by another instance whose events never reached this one. */
  private async poll() {
    // Rarely needed while this process bowls or Redis is connected, so check less often then.
    const covered = this.ctx.simulator.isOwner || this.ctx.bus.redisReady;
    if (this.polling || (covered && this.pollCount++ % 7 !== 0)) return;
    this.polling = true;
    try {
      for (const [matchId, room] of this.rooms) {
        const live = [...room].filter((c) => !c.replaying);
        if (!live.length) continue;
        const since = Math.min(...live.map((c) => c.lastSeq));
        const latest = await this.ctx.prisma.match.findUnique({ where: { id: matchId }, select: { lastSeq: true } });
        if (!latest || latest.lastSeq <= since) continue;
        const match = await this.ctx.prisma.match.findUnique({ where: { id: matchId } });
        if (!match) continue;
        for (const ball of await ballsSince(this.ctx.prisma, matchId, since, REPLAY_PAGE)) {
          this.dispatch({
            type: 'ball', seq: ball.seq, matchId, ball, ...(ball.seq === match.lastSeq && { match: toMatchDto(match) }),
          });
        }
      }
    } catch (err) {
      this.ctx.logger.warn({ err: (err as Error).message }, 'Missed-event poll failed');
    } finally {
      this.polling = false;
    }
  }

  private heartbeat() {
    for (const room of this.rooms.values()) {
      for (const c of room) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        c.ws.ping();
      }
    }
  }

  close() {
    this.timers.forEach(clearInterval);
    for (const c of this.wss.clients) c.close(1012, 'Server restarting');
    setTimeout(() => { for (const c of this.wss.clients) c.terminate(); }, 500).unref();
    this.wss.close();
  }
}
