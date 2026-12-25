import type { BallDto, ChatDto, MatchDto, ServerEvent, SummaryDto } from '@krikbuzz/shared';
import { useEffect } from 'react';
import { create } from 'zustand';
import { api, errorText, WS_URL } from './api';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'recovering' | 'disconnected';
interface LiveState {
  matchId: string | null;
  match: MatchDto | null;
  /** Balls of the current play-through, in sequence order. */
  balls: BallDto[];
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
const PING_MS = 20_000;

class LiveConnection {
  private ws: WebSocket | null = null;
  private lastSeq = 0;
  private attempts = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private ping: ReturnType<typeof setInterval> | undefined;
  private lastHeard = 0;
  private closed = false;
  private recovering = false;

  constructor(private id: string) {
    set({ ...initial, matchId: id });
    window.addEventListener('online', this.wake);
    document.addEventListener('visibilitychange', this.wake);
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
      set({ error: errorText(e), status: 'disconnected' });
      this.retry = setTimeout(this.load, this.backoff());
    }
  };

  private backoff() {
    return Math.min(10_000, 500 * 2 ** this.attempts++) * (0.75 + Math.random() * 0.5);
  }

  private open() {
    clearTimeout(this.retry);
    this.ws?.close();
    const ws = new WebSocket(`${WS_URL}/ws?matchId=${encodeURIComponent(this.id)}&since=${this.lastSeq}`);
    this.ws = ws;
    this.lastHeard = Date.now();
    ws.onmessage = (m) => {
      if (ws !== this.ws) return;
      this.lastHeard = Date.now();
      this.handle(JSON.parse(m.data as string) as ServerEvent);
    };
    ws.onclose = () => {
      if (this.closed || ws !== this.ws) return;
      clearInterval(this.ping);
      set({ status: this.attempts >= 4 ? 'disconnected' : 'reconnecting' });
      this.retry = setTimeout(() => this.open(), this.backoff());
    };
    clearInterval(this.ping);
    this.ping = setInterval(() => {
      // A dead network can leave a socket looking open: silence through two pings means it is gone.
      if (Date.now() - this.lastHeard > PING_MS * 2.2) ws.close();
      else if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}');
    }, PING_MS);
  }

  private wake = () => {
    if (document.visibilityState !== 'visible' || !this.ws) return;
    if (this.ws.readyState === WebSocket.CLOSED) { this.attempts = 0; this.open(); }
  };

  private handle(e: ServerEvent) {
    switch (e.type) {
      case 'hello':
        // The server knows fewer balls than we do: its data was rebuilt, so start again.
        if (e.lastSeq < this.lastSeq) { this.ws = null; void this.load(); return; }
        if (e.lastSeq > this.lastSeq + 1) set({ status: 'recovering' });
        return;
      case 'ball': return this.onBall(e.ball, e.match);
      case 'replay_complete':
        this.attempts = 0;
        set({ status: 'live', error: null });
        void this.refresh();
        return;
      case 'match': return this.onMatch(e.match);
      case 'commentary':
        return set((s) => ({ balls: s.balls.map((b) => (b.seq === e.ballSeq ? { ...b, commentary: e.commentary } : b)) }));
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
  }

  private onBall(ball: BallDto, match?: MatchDto) {
    if (ball.seq <= this.lastSeq) return;
    if (ball.seq !== this.lastSeq + 1 && this.lastSeq > 0) return void this.recover();
    this.append([ball]);
    if (match) this.onMatch(match);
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
      const { balls } = await api<{ balls: BallDto[] }>(`/matches/${this.id}/balls?since=${this.lastSeq}`);
      this.append(balls);
      this.onMatch((await api<{ match: MatchDto }>(`/matches/${this.id}`)).match);
      set({ status: 'live' });
    } catch {
      this.ws?.close();
    } finally {
      this.recovering = false;
    }
  }

  /** Commentary, chat and settlements are not sequenced, so catch up on them after every connection. */
  private async refresh() {
    set((s) => ({ settled: s.settled + 1 }));
    const gap = get().balls.find((b) => !b.commentary);
    await Promise.allSettled([
      api<{ messages: ChatDto[] }>(`/matches/${this.id}/chat`).then(({ messages }) => set((s) => {
        const seen = new Set(messages.map((m) => m.id));
        return { chat: [...messages, ...(s.chat ?? []).filter((m) => !seen.has(m.id) && m.createdAt > (messages.at(-1)?.createdAt ?? ''))] };
      })),
      api<{ summaries: SummaryDto[] }>(`/matches/${this.id}/summaries`).then(({ summaries }) => set({ summaries })),
      gap && api<{ balls: BallDto[] }>(`/matches/${this.id}/balls?since=${gap.seq - 1}`).then(({ balls }) => {
        const text = new Map(balls.map((b) => [b.seq, b.commentary]));
        set((s) => ({ balls: s.balls.map((b) => (b.commentary ? b : { ...b, commentary: text.get(b.seq) ?? null })) }));
      }),
    ]);
  }

  retryNow = () => { this.attempts = 0; if (get().match) this.open(); else void this.load(); };

  close() {
    this.closed = true;
    clearTimeout(this.retry);
    clearInterval(this.ping);
    window.removeEventListener('online', this.wake);
    document.removeEventListener('visibilitychange', this.wake);
    this.ws?.close();
  }
}

let active: { id: string; users: number; connection: LiveConnection; idle?: ReturnType<typeof setTimeout> } | null = null;
export const retryConnection = () => active?.connection.retryNow();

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
