import type { BallDto, CommentaryDto } from '@krikbuzz/shared';
import type { Context } from '../../context';
import { extractJson, numbersAreGrounded } from './provider';

const WICKET: Record<string, string> = {
  bowled: 'bowled', caught: 'caught', lbw: 'lbw', stumped: 'stumped', run_out: 'run out',
};
const last = (name: string) => name.split(' ').at(-1)!;

/** Template commentary built only from the ball record. Always labelled as a fallback, never as AI. */
export function fallbackCommentary(b: BallDto): string {
  const bat = last(b.batter);
  const bowl = last(b.bowler);
  const score = `${b.inningsRuns}/${b.inningsWickets}`;
  const runs = `${b.totalRuns} ${b.totalRuns === 1 ? 'run' : 'runs'}`;
  let lines: string[];
  if (b.isWicket) {
    const who = b.dismissedBatter ?? b.batter;
    const how = WICKET[b.wicketType ?? ''] ?? 'out';
    lines = [
      `OUT! ${who} is ${how}, and it's ${score}.`,
      `Wicket! ${who} has to go, ${how}. ${score} now.`,
      `${bowl}'s delivery brings a wicket: ${who} ${how}.`,
      `Gone! ${who} departs, ${how}, leaving the score at ${score}.`,
    ];
  } else if (b.extraType === 'wide') {
    lines = [`Wide from ${bowl}, ${runs} added to the total.`, `${bowl} strays too wide: ${runs} to the batting side.`, `Called wide. The score moves to ${score}.`];
  } else if (b.extraType === 'no_ball') {
    lines = [`No-ball from ${bowl}, ${runs} in all, and a free hit to come.`, `${bowl} oversteps the mark: no-ball, and ${bat}'s side gets a free hit.`];
  } else if (b.extraType) {
    const kind = b.extraType === 'bye' ? 'bye' : 'leg-bye';
    lines = [`${b.extras} ${kind}${b.extras === 1 ? '' : 's'}, nothing off ${bat}'s bat.`, `No bat on that one, but they collect ${b.extras} ${kind}${b.extras === 1 ? '' : 's'}.`];
  } else if (b.batterRuns === 6) {
    lines = [`SIX! ${bat} clears the rope off ${bowl}.`, `${bat} goes all the way! Six more, ${score}.`, `Maximum for ${bat}, and ${bowl} can only watch.`, `That's a six from ${bat}. The total jumps to ${score}.`];
  } else if (b.batterRuns === 4) {
    lines = [`FOUR! ${bat} finds the boundary off ${bowl}.`, `${bat} beats the field for four. ${score}.`, `Boundary for ${bat}, a good response to ${bowl}.`, `Four runs to ${bat}, and it's ${score}.`];
  } else if (b.batterRuns === 0) {
    lines = [`Dot ball. ${bowl} keeps ${bat} quiet.`, `No run, ${bat} can't score off that one.`, `Tidy from ${bowl}, nothing given away.`, `${bat} defends the moment and the score stays ${score}.`, `Nothing off it. ${bowl} wins that contest.`];
  } else if (b.batterRuns === 1) {
    lines = [`${bat} takes a single off ${bowl}.`, `Just the one, and ${bat} gives up the strike.`, `A single keeps it moving: ${score}.`, `${bat} works ${bowl} away for one.`, `One more to the total, now ${score}.`];
  } else {
    lines = [`${bat} runs hard and picks up ${b.batterRuns}.`, `${b.batterRuns} runs to ${bat} off ${bowl}.`, `Good running brings ${b.batterRuns}, and it's ${score}.`];
  }
  return lines[b.seq % lines.length]!;
}

const facts = (b: BallDto) => ({
  seq: b.seq, batter: b.batter, bowler: b.bowler, batterRuns: b.batterRuns, extras: b.extras, extraType: b.extraType,
  wicket: b.isWicket ? { how: b.wicketType, batterOut: b.dismissedBatter } : null,
  scoreAfter: `${b.inningsRuns}/${b.inningsWickets}`, over: b.overNumber, ball: b.ballNumber,
});

/** Shots, deliveries and field positions are not recorded, so any mention of them is made up. */
const INVENTED_DETAIL = /\b(covers?|mid-?\s?(wicket|on|off)|long-?\s?(on|off)|third man|(fine|square) leg|gully|slips?(?! to)|drives?|drove|driven|pull(s|ed)|sweeps?|swept|hook(s|ed)|flick(s|ed)?|punch(es|ed)?|glances?|yorker|bouncer|googly|full toss|spin(s|ning)?|through the (gap|field)|(into|over) the (crowd|stands)|edge[sd]?|crowd|(leg|off) (side|stump)|off the mark|spell|(fifty|half-century|century|milestone|partnership))\b/i;
/** Larger numbers must be digits, which the grounding check can compare. */
const SPELLED_NUMBER = /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/i;

/** Rejects lines that contradict the ball they describe. */
export function commentaryMatchesBall(text: unknown, b: BallDto): text is string {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t.length < 5 || t.length > 180 || /[\n<>]/.test(t)) return false;
  if (!numbersAreGrounded(t, JSON.stringify(facts(b)))) return false;
  const says = (r: RegExp) => r.test(t);
  if (says(INVENTED_DETAIL) || says(SPELLED_NUMBER)) return false;
  if (!b.isWicket && says(/\b(out!|wicket falls|is out|bowled him|departs|dismissed|run out|lbw)\b/i)) return false;
  if (b.isWicket && !says(/\b(out|wicket|gone|depart\w*|dismiss\w*|fall\w*|bowled|caught|lbw|stumped|strikes?|goes|walk\w*)\b/i)) return false;
  if (b.batterRuns !== 6 && says(/\b(six|sixer|maximum)\b/i)) return false;
  if (b.batterRuns !== 4 && says(/\bfour\b/i)) return false;
  if (b.batterRuns < 4 && b.extras < 4 && says(/\bboundary\b/i)) return false;
  return true;
}

const SYSTEM = `You are a live cricket commentator. For each ball in the JSON array write one lively, natural line of at most 18 words.
Use only the facts given. The data does not say how the ball was bowled, which shot was played or where it went, so never mention a shot type (drive, pull, punch), delivery type, gap, field position, edge or crowd, and do not claim a batter was beaten or troubled. You also cannot know whether a batter is off the mark, how long a bowler has been on, or anything about earlier balls that are not listed.
Write scores in digits, like 64/3. Do not invent statistics or milestones. Do not mention numbers that are not in the facts.
Sound like television commentary, not a report: short, energetic, active. Usually use surnames only.
Match the energy to the event: excitement for a four, six or wicket; dry or tense for a dot ball.
Mention the score only now and then, and do not name both players in every line. Vary the wording and sentence openings between balls.
Reply with JSON only: {"lines":[{"seq":<seq>,"text":"<line>"}]}`;
const MAX_BATCH = 12;
const MAX_WAIT_MS = 20_000;

/**
 * Background commentary. Balls wait here briefly so one model call can cover several, which keeps
 * a never-ending match inside free-tier limits. Every ball ends up with exactly one line.
 */
export class CommentaryQueue {
  private pending: { ball: BallDto; at: number }[] = [];
  private busy = false;
  private lastCall = 0;
  private timer: NodeJS.Timeout | null = null;
  private day = '';
  private callsToday = 0;
  private closed = false;

  constructor(private ctx: Context) {}

  enqueue(ball: BallDto) {
    this.pending.push({ ball, at: Date.now() });
    this.kick(0);
  }

  /** Covers balls left without a line by a crash or restart. */
  async backfill() {
    const rows = await this.ctx.prisma.ball.findMany({ where: { commentary: null, timestamp: { lt: new Date(Date.now() - 30_000) } }, orderBy: { seq: 'asc' }, take: 1000 });
    const balls = rows.map((r) => ({ ...r, timestamp: r.timestamp.toISOString(), commentary: null }) as BallDto);
    await this.save(balls.map((ball) => ({ ball, text: fallbackCommentary(ball), source: 'fallback' as const })));
    if (balls.length) this.ctx.logger.info({ count: balls.length }, 'Backfilled commentary');
  }

  private canUseAi() {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.day) [this.day, this.callsToday] = [today, 0];
    return !!this.ctx.ai && !this.ctx.ai.paused && this.callsToday < this.ctx.env.AI_DAILY_LIMIT && this.ctx.hub.viewers() > 0;
  }

  private kick(delay: number) {
    if (this.closed || this.busy || (this.timer && delay > 0)) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.busy = true;
      this.run()
        .catch((err) => this.ctx.logger.error({ err: (err as Error).message }, 'Commentary batch failed'))
        .finally(() => {
          this.busy = false;
          if (this.pending.length) this.kick(250);
        });
    }, delay);
    this.timer.unref();
  }

  private async run() {
    if (!this.pending.length) return;
    if (!this.canUseAi()) {
      const all = this.pending.splice(0);
      return this.save(all.map(({ ball }) => ({ ball, text: fallbackCommentary(ball), source: 'fallback' as const })));
    }
    const stale = this.pending.filter((p) => Date.now() - p.at > MAX_WAIT_MS);
    if (stale.length) {
      this.pending = this.pending.filter((p) => !stale.includes(p));
      await this.save(stale.map(({ ball }) => ({ ball, text: fallbackCommentary(ball), source: 'fallback' as const })));
    }
    if (!this.pending.length || Date.now() - this.lastCall < this.ctx.env.AI_MIN_INTERVAL_MS) return;
    if (!this.ctx.ai!.availableInBackground) return; // lines wait for budget, up to MAX_WAIT_MS

    const batch = this.pending.splice(0, MAX_BATCH).map((p) => p.ball);
    this.lastCall = Date.now();
    this.callsToday++;
    const lines = new Map<number, unknown>();
    try {
      const raw = await this.ctx.ai!.complete({ system: SYSTEM, user: JSON.stringify(batch.map(facts)), timeoutMs: 10_000, background: true });
      const parsed = extractJson(raw) as { lines?: { seq: number; text: unknown }[] };
      for (const l of parsed.lines ?? []) lines.set(l.seq, l.text);
    } catch (err) {
      this.ctx.logger.warn({ err: (err as Error).message }, 'AI commentary failed, using fallback lines');
    }
    await this.save(batch.map((ball) => {
      const text = lines.get(ball.seq);
      if (commentaryMatchesBall(text, ball)) return { ball, text: text.trim(), source: 'ai' as const };
      if (text !== undefined) this.ctx.logger.info({ seq: ball.seq, text }, 'Replaced an AI line that did not match its ball');
      return { ball, text: fallbackCommentary(ball), source: 'fallback' as const };
    }));
  }

  private async save(items: { ball: BallDto; text: string; source: CommentaryDto['source'] }[]) {
    if (!items.length) return;
    await this.ctx.prisma.commentary.createMany({
      skipDuplicates: true,
      data: items.map((i) => ({
        matchId: i.ball.matchId, ballSeq: i.ball.seq, text: i.text, status: i.source === 'ai' ? 'generated' as const : 'fallback' as const,
      })),
    });
    for (const i of items) {
      this.ctx.bus.publish({ type: 'commentary', matchId: i.ball.matchId, ballSeq: i.ball.seq, commentary: { text: i.text, source: i.source } });
    }
  }

  close() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
