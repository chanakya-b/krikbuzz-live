import type { BallDto, ChatDto, CommentaryDto, MatchDto, ServerEvent, SummaryDto } from '@krikbuzz/shared';
import { applyDelta, type Delta } from '@krikbuzz/shared';
import { useEffect } from 'react';
import { create } from 'zustand';
import { api, errorText, isUnreachable, WS_URL } from './api';
import { toast } from './ui';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'recovering';
interface LiveState {
  matchId: string | null;
  match: MatchDto | null;
  /** Balls of the match in progress, in sequence order. */
  balls: BallDto[];
  /** May still hold messages from the match before: each carries its `cycle`. */
  chat: ChatDto[] | null;
  summaries: SummaryDto[];
  status: ConnectionStatus;
  error: string | null;
  /** Rises when an over settles, so predictions and the leaderboard refetch. */
  settled: number;
}
const initial: LiveState = {
  matchId: null, match: null, balls: [], chat: null, summaries: [], status: 'connecting', error: null, settled: 0,
};
export const useLive = create<LiveState>(() => initial);
const { setState: set, getState: get } = useLive;

const MAX_CHAT = 200;
/** A dead network can leave a socket looking open, so silence is checked for, not waited for. */
const PING_MS = 5000;
const PONG_MS = 4000;
const CONNECT_MS = 15_000;
const MAX_BACKOFF_MS = 8000;
/** A forgotten background tab would keep a free server awake, and use up its monthly allowance, for nobody. */
const PARK_MS = 10 * 60_000;

/** An AI line replaces a template line, never the other way round. */
const better = (now: CommentaryDto | null, next: CommentaryDto | null) => (!next || (now?.source === 'ai' && next.source !== 'ai') ? now : next);

class LiveConnection {
  private ws: WebSocket | null = null;
  private lastSeq = 0;
  private attempts = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private ping: ReturnType<typeof setInterval> | undefined;
  private probe: ReturnType<typeof setTimeout> | undefined;
  /** Newest ball announced by the server, which may be ahead of what has been applied. */
  private announced = 0;
  private park: ReturnType<typeof setTimeout> | undefined;
  private parked = false;
  private closed = false;
  private recovering = false;

  constructor(private id: string) {
    set({ ...initial, matchId: id });
    window.addEventListener('online', this.wake);
    window.addEventListener('offline', this.lost);
    document.addEventListener('visibilitychange', this.wake);
    document.addEventListener('visibilitychange', this.tellServer);
    document.addEventListener('visibilitychange', this.watchHidden);
    this.watchHidden();
    void this.load();
  }

  /** Initial snapshot over REST, then the socket continues from the last ball seen. */
  private load = async () => {
    clearTimeout(this.retry);
    try {
      const { match } = await api<{ match: MatchDto }>(`/matches/${this.id}`);
      const { balls } = await api<{ balls: BallDto[] }>(`/matches/${this.id}/balls?since=${match.cycleStartSeq - 1}`);
      if (this.closed) return;
      this.lastSeq = balls.at(-1)?.seq ?? match.lastSeq;
      const cycle = balls.at(-1)?.cycle ?? match.cycle;
      set({ match, balls: balls.filter((b) => b.cycle === cycle), error: null });
      this.open();
    } catch (e) {
      if (this.closed) return;
      // Keep trying quietly while the server wakes up; only a real answer, such as "not found", is an error.
      set({ error: isUnreachable(e) ? null : errorText(e) });
      this.retry = setTimeout(this.load, this.backoff());
    }
  };

  private backoff() {
    return Math.min(MAX_BACKOFF_MS, 500 * 2 ** this.attempts++) * (0.75 + Math.random() * 0.5);
  }

  private open() {
    clearTimeout(this.retry);
    this.drop();
    const ws = new WebSocket(`${WS_URL}/ws?matchId=${encodeURIComponent(this.id)}&since=${this.lastSeq}&delta=1${document.hidden ? '&away=1' : ''}`);
    this.ws = ws;
    this.expect(CONNECT_MS);
    ws.onmessage = (m) => {
      if (ws !== this.ws) return;
      clearTimeout(this.probe);
      this.probe = undefined;
      this.handle(JSON.parse(m.data as string) as ServerEvent);
    };
    ws.onclose = () => { if (ws === this.ws) this.lost(); };
    this.ping = setInterval(this.check, PING_MS);
  }

  /** Forgets the socket without waiting for a close handshake, which never finishes on a dead network. */
  private drop() {
    clearInterval(this.ping);
    clearTimeout(this.probe);
    this.probe = undefined;
    const old = this.ws;
    this.ws = null;
    old?.close();
  }

  /** Unless something arrives in time, the connection is dead. */
  private expect(ms: number) {
    this.probe ??= setTimeout(this.lost, ms);
  }

  private check = () => {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send('{"type":"ping"}');
    this.expect(PONG_MS);
  };

  /** The score stays on screen, `lastSeq` is kept, and reconnecting starts by itself. */
  private lost = () => {
    if (this.closed || this.parked || !get().match) return;
    this.drop();
    set({ status: 'reconnecting' });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.open(), this.backoff());
  };

  /** The daily AI allowance is not spent on commentary nobody can see. */
  private tellServer = () => {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(document.hidden ? '{"type":"away"}' : '{"type":"back"}');
  };

  /** Disconnects after ten minutes out of sight. Coming back reconnects from the last ball, so nothing is missed. */
  private watchHidden = () => {
    clearTimeout(this.park);
    if (!document.hidden) return;
    this.park = setTimeout(() => {
      this.parked = true;
      clearTimeout(this.retry);
      this.drop();
      set({ status: 'reconnecting' });
    }, PARK_MS);
  };

  /** Back online, or back on this tab: do not sit out the rest of a backoff. */
  private wake = () => {
    if (this.closed || document.visibilityState !== 'visible') return;
    this.parked = false;
    if (this.ws?.readyState === WebSocket.OPEN) return this.check();
    if (this.ws?.readyState === WebSocket.CONNECTING) return;
    this.attempts = 0;
    if (get().match) this.open(); else void this.load();
  };

  private handle(e: ServerEvent) {
    switch (e.type) {
      case 'hello':
        // The server knows fewer balls than we do: its data was rebuilt, so start again.
        if (e.lastSeq < this.lastSeq) { this.drop(); void this.load(); return; }
        if (e.lastSeq > this.lastSeq + 1) set({ status: 'recovering' });
        return;
      case 'ball': return this.onBall(e.ball, e.match, e.delta);
      case 'replay_complete':
        this.attempts = 0;
        set({ status: 'live', error: null });
        void this.refresh();
        return;
      case 'match': return this.onMatch(e.match);
      case 'commentary':
        return set((s) => ({ balls: s.balls.map((b) => (b.seq === e.ballSeq ? { ...b, commentary: better(b.commentary, e.commentary) } : b)) }));
      case 'chat':
        return set((s) => (s.chat?.some((m) => m.id === e.message.id) ? s : { chat: [...(s.chat ?? []), e.message].slice(-MAX_CHAT) }));
      case 'over_complete': return set((s) => ({ settled: s.settled + 1 }));
      case 'summary':
        return set((s) => ({ summaries: [e.summary, ...s.summaries.filter((x) => x.cycle !== e.summary.cycle || x.innings !== e.summary.innings)].slice(0, 2) }));
    }
  }

  private onMatch(match: MatchDto) {
    const now = get().match;
    if (now && match.lastSeq < now.lastSeq) return;
    set((s) => ({ match, balls: s.balls.filter((b) => b.cycle === match.cycle) }));
    if (!now || match.cycle === now.cycle) return;
    toast(`Match ${match.cycle} has started. Chat and points start fresh.`);
    void this.refresh();
  }

  private onBall(ball: BallDto, match?: MatchDto, delta?: Delta) {
    this.announced = Math.max(this.announced, ball.seq);
    if (ball.seq <= this.lastSeq) return;
    if (ball.seq !== this.lastSeq + 1 && this.lastSeq > 0) return void this.recover();
    this.append([ball]);
    if (match) return this.onMatch(match);
    if (!delta) return;
    const now = get().match;
    if (now?.lastSeq === ball.seq - 1) this.onMatch(applyDelta(now, delta));
    // Changes to a score we do not hold cannot be applied, so ask for the whole one.
    else void api<{ match: MatchDto }>(`/matches/${this.id}`).then(({ match }) => this.onMatch(match), () => {});
  }

  private append(incoming: BallDto[]) {
    const fresh = incoming.filter((b) => b.seq > this.lastSeq);
    const last = fresh.at(-1);
    if (!last) return;
    this.lastSeq = last.seq;
    set((s) => ({ balls: [...s.balls, ...fresh].filter((b) => b.cycle === last.cycle) }));
  }

  /** The server closes gaps itself; this covers balls lost between it and us. */
  private async recover() {
    if (this.recovering) return;
    this.recovering = true;
    set({ status: 'recovering' });
    try {
      // Balls announced during a fetch are not in its answer, so go round until nothing is outstanding.
      do {
        const { balls } = await api<{ balls: BallDto[] }>(`/matches/${this.id}/balls?since=${this.lastSeq}`);
        if (!balls.length) break;
        this.append(balls);
      } while (this.lastSeq < this.announced);
      this.onMatch((await api<{ match: MatchDto }>(`/matches/${this.id}`)).match);
      set({ status: 'live' });
    } catch {
      this.lost();
    } finally {
      this.recovering = false;
    }
  }

  /** Commentary, chat and settlements are not sequenced, so catch up on them after every connection. */
  private async refresh() {
    set((s) => ({ settled: s.settled + 1 }));
    const balls = get().balls;
    // From the first ball without a line, and far enough back to catch template lines that AI has since replaced.
    const from = balls.find((b) => !b.commentary)?.seq ?? Infinity;
    const since = Math.min(from, balls.at(-10)?.seq ?? balls[0]?.seq ?? Infinity) - 1;
    await Promise.allSettled([
      api<{ messages: ChatDto[] }>(`/matches/${this.id}/chat`).then(({ messages }) => set((s) => {
        const all = new Map([...(s.chat ?? []), ...messages].map((m) => [m.id, m]));
        return { chat: [...all.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-MAX_CHAT) };
      })),
      api<{ summaries: SummaryDto[] }>(`/matches/${this.id}/summaries`).then(({ summaries }) => set({ summaries })),
      Number.isFinite(since) && api<{ balls: BallDto[] }>(`/matches/${this.id}/balls?since=${since}`).then(({ balls }) => {
        const text = new Map(balls.map((b) => [b.seq, b.commentary]));
        set((s) => ({ balls: s.balls.map((b) => ({ ...b, commentary: better(b.commentary, text.get(b.seq) ?? null) })) }));
      }),
    ]);
  }

  close() {
    this.closed = true;
    clearTimeout(this.park);
    clearTimeout(this.retry);
    window.removeEventListener('online', this.wake);
    window.removeEventListener('offline', this.lost);
    document.removeEventListener('visibilitychange', this.wake);
    document.removeEventListener('visibilitychange', this.tellServer);
    document.removeEventListener('visibilitychange', this.watchHidden);
    this.drop();
  }
}

let active: { id: string; users: number; connection: LiveConnection; idle?: ReturnType<typeof setTimeout> } | null = null;

/** Keeps one shared connection open while any mounted screen follows the match. */
export function useLiveMatch(id: string) {
  useEffect(() => {
    if (active?.id !== id) {
      active?.connection.close();
      active = { id, users: 0, connection: new LiveConnection(id) };
    }
    const mine = active;
    clearTimeout(mine.idle);
    mine.users++;
    return () => {
      if (--mine.users > 0) return;
      mine.idle = setTimeout(() => { mine.connection.close(); if (active === mine) active = null; }, 3000);
    };
  }, [id]);
  return useLive();
}
