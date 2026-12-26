import type { BallDto, CommentaryDto, MatchDto } from '@krikbuzz/shared';
import type { Context } from '../../context';
import { toBallDto } from '../matches/service';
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

/** What a commentator would have in mind besides the ball itself. All of it comes from the scorecard. */
export interface Scene { batterNow?: string; bowlerNow?: string; overSoFar?: string; chase?: string }
function sceneFor(ball: BallDto, match: MatchDto | undefined, over: BallDto[]): Scene {
  const card = match?.state.cards[ball.innings - 1];
  if (!card) return {};
  const bat = card.batting.find((x) => x.name === ball.batter);
  const bowl = card.bowling.find((x) => x.name === ball.bowler);
  return {
    batterNow: bat && `${bat.runs} off ${bat.balls}`,
    bowlerNow: bowl && `${bowl.wickets}/${bowl.runs}`,
    overSoFar: over.map((b) => (b.isWicket ? 'W' : b.totalRuns)).join(' '),
    chase: card.target !== null && !card.completed ? `${card.target - card.runs} needed from ${120 - card.legalBalls}` : undefined,
  };
}
/** Handed out in turn, so neighbouring lines do not sound alike. */
const STYLES = ['a short burst of a few words', 'dry and understated', 'a question to the listeners', 'about the bowler', 'about the state of the match', 'about the batter', 'excited', 'calm and conversational'];

/** Shots, deliveries and field positions are not recorded, so any mention of them is made up. */
const INVENTED_DETAIL = /\b(covers?|mid-?\s?(wicket|on|off)|long-?\s?(on|off)|third man|(fine|square) leg|gully|slips?(?! to)|drives?|drove|driven|pull(s|ed)|sweeps?|swept|hook(s|ed)|flick(s|ed)?|punch(es|ed)?|glances?|yorker|bouncer|googly|full toss|spin(s|ning)?|through the (gap|field)|(into|over) the (crowd|stands)|edge[sd]?|crowd|appeals?|nudge[sd]?|clip(s|ped)|steer(s|ed)?|(leg|off) (side|stump)|down (the )?leg|off the mark|spell|(fifty|half-century|century|milestone|partnership))\b/i;
/** Larger numbers must be digits, which the grounding check can compare. */
const SPELLED_NUMBER = /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/i;

/** Rejects lines that contradict the ball they describe. */
export function commentaryMatchesBall(text: unknown, b: BallDto, scene?: Scene): text is string {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t.length < 5 || t.length > 180 || /[\n<>]/.test(t)) return false;
  if (!numbersAreGrounded(t, JSON.stringify({ ...facts(b), ...scene }))) return false;
  const says = (r: RegExp) => r.test(t);
  if (says(INVENTED_DETAIL) || says(SPELLED_NUMBER)) return false;
  if (!b.isWicket && says(/\b(out!|wicket falls|is out|bowled him|departs|dismissed|run out|lbw)\b/i)) return false;
  if (b.isWicket && !says(/\b(out|wicket|gone|depart\w*|dismiss\w*|fall\w*|bowled|caught|lbw|stumped|strikes?|goes|walk\w*|got (him|her)|has to go|on (his|her|their) way|removes?|removed|breakthrough|falls?|loses?|lost|cleaned up|dangerous man|end of)\b/i)) return false;
  if (b.batterRuns !== 6 && says(/\b(six|sixer|maximum)\b/i)) return false;
  if (b.batterRuns !== 4 && says(/\bfour\b/i)) return false;
  if (b.batterRuns < 4 && b.extras < 4 && says(/\bboundary\b/i)) return false;
  return true;
}

const SYSTEM = `You are a live cricket commentator on television. For each ball in "balls" write one natural line of at most 18 words.
Follow each ball's "style". Make every line different: vary the opening word, the rhythm and the verb. Never reuse an opening or a phrase from "recent", and avoid stock phrases such as "keeps it tight", "takes a single", "rotates the strike", "moving the score to" and "keeps the scoreboard ticking".
Use only the facts given. The data does not say how the ball was bowled, which shot was played or where it went, so never mention a shot type (drive, pull, punch), delivery type, gap, field position, edge or crowd, and do not claim a batter was beaten or troubled. You cannot know whether a batter is off the mark, how long a bowler has been on, or anything else that is not listed.
"batterNow", "bowlerNow", "overSoFar" and "chase" are true after the ball. Use one of them only when it makes the line better.
Write scores in digits, like 64/3. Do not invent statistics or milestones. Do not mention numbers that are not in the facts.
Usually use surnames only. Match the energy to the event: real excitement for a four, six or wicket; dry or tense for a dot ball. Do not call anything four or six unless batterRuns is 4 or 6.
Mention the score in at most one line in four, and do not name both players in every line.
Reply with JSON only: {"lines":[{"seq":<seq>,"text":"<line>"}]}`;
/** Calls are evenly spaced to stay inside the budget. Balls bowled between two calls share the next one. */
const MAX_BATCH = 16;
const MAX_IN_FLIGHT = 3;
/** An AI line this late is no longer worth a call. */
const STALE_MS = 60_000;
const MAX_TRIES = 2;
const RETRY_MS = 1500;
const HOUR = 3_600_000;

interface Entry {
  ball: BallDto;
  scene: Scene;
  at: number;
  tries: number;
  /** A line has been published, though a template may still be replaced by AI. */
  shown: boolean;
  /** The AI line has won, so a template must not follow it. */
  ai: boolean;
  timer?: NodeJS.Timeout;
}

/**
 * Background commentary. Every ball has its own entry and its own deadline, so no ball waits on another:
 * if AI has not answered in time the ball gets a labelled template line, and a later AI line replaces it.
 */
export class CommentaryQueue {
  private entries = new Map<string, Entry>();
  private waiting: Entry[] = [];
  private inFlight = 0;
  private lastCall = 0;
  private timer: NodeJS.Timeout | null = null;
  /**
   * Calls that may be made now. Refills evenly to AI_HOURLY_LIMIT an hour, and holds at most one hour's worth, so a quiet
   * hour is saved for whoever comes next. As it runs low calls are spread out and cover more balls, rather than stopping.
   */
  private allowance: number;
  private refilledAt = Date.now();
  private recent: string[] = [];
  private over: BallDto[] = [];
  private closed = false;

  constructor(private ctx: Context) { this.allowance = ctx.env.AI_HOURLY_LIMIT; }

  enqueue(ball: BallDto, match?: MatchDto) {
    const key = `${ball.matchId}:${ball.seq}`;
    if (this.closed || this.entries.has(key)) return;
    this.over = [...this.over.filter((b) => b.cycle === ball.cycle && b.innings === ball.innings && b.overNumber === ball.overNumber), ball];
    const entry: Entry = { ball, scene: sceneFor(ball, match, this.over), at: Date.now(), tries: 0, shown: false, ai: false };
    this.entries.set(key, entry);
    if (!this.canUseAi()) return this.fallBack([entry], true);
    entry.timer = setTimeout(() => this.fallBack([entry]), this.ctx.env.COMMENTARY_FALLBACK_MS);
    entry.timer.unref();
    this.waiting.push(entry);
    this.pump();
  }

  /** Covers balls left without a line by a crash. */
  async backfill() {
    const rows = await this.ctx.prisma.ball.findMany({ where: { commentary: null, timestamp: { lt: new Date() } }, orderBy: { seq: 'asc' }, take: 1000 });
    const entries = rows.map((r) => ({ ball: toBallDto(r), scene: {}, at: 0, tries: 0, shown: false, ai: false }));
    await this.saveTemplates(entries);
    if (rows.length) this.ctx.logger.info({ count: rows.length }, 'Backfilled commentary');
  }

  private canUseAi() {
    return !!this.ctx.ai && !this.ctx.ai.paused && this.ctx.env.AI_HOURLY_LIMIT > 0 && this.ctx.hub.viewers() > 0;
  }

  /** Gap between calls: the usual one while there is plenty of allowance, stretching to the refill rate as it runs out. */
  private pace(now: number): number {
    const { AI_HOURLY_LIMIT: hourly, AI_MIN_INTERVAL_MS: usual } = this.ctx.env;
    this.allowance = Math.min(hourly, this.allowance + ((now - this.refilledAt) * hourly) / HOUR);
    this.refilledAt = now;
    const plenty = hourly * 0.2;
    if (this.allowance >= plenty) return usual;
    return usual + (1 - this.allowance / plenty) * Math.max(0, HOUR / hourly - usual);
  }

  /** Sends what is ready and sets a timer for the rest. Safe to call at any time. */
  private pump() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const now = Date.now();
    const stale = this.waiting.filter((e) => now - e.at > STALE_MS);
    if (stale.length) {
      this.waiting = this.waiting.filter((e) => !stale.includes(e));
      this.fallBack(stale, true);
    }
    if (this.closed || !this.waiting.length) return;
    if (!this.canUseAi()) return this.fallBack(this.waiting.splice(0), true);

    if (this.inFlight >= MAX_IN_FLIGHT) return; // pumped again when a call returns
    const pace = this.pace(now);
    const enough = Math.max(1, Math.round(pace / this.ctx.env.SIMULATOR_NORMAL_DELAY_MS));
    // Going when the last ball of a group arrives, rather than on a clock, means that ball does not wait at all.
    const ready = this.waiting.length >= enough ? this.lastCall + pace * 0.8 : Math.max(this.waiting[0]!.at, this.lastCall) + pace;
    let wait = Math.max(0, ready - now);
    if (this.allowance < 1) wait = Math.max(wait, HOUR / this.ctx.env.AI_HOURLY_LIMIT);
    if (wait === 0 && !this.ctx.ai!.availableInBackground) wait = 500;
    if (wait > 0) {
      this.timer = setTimeout(() => this.pump(), wait);
      this.timer.unref();
      return;
    }
    const batch = this.waiting.splice(0, MAX_BATCH);
    this.lastCall = now;
    this.allowance--;
    this.inFlight++;
    this.generate(batch)
      .catch((err) => this.ctx.logger.error({ err: (err as Error).message }, 'Commentary batch failed'))
      .finally(() => { this.inFlight--; this.pump(); });
    if (this.waiting.length) this.pump();
  }

  private async generate(batch: Entry[]) {
    const lines = new Map<number, unknown>();
    let answered = false;
    const user = JSON.stringify({
      recent: this.recent, balls: batch.map((e) => ({ ...facts(e.ball), ...e.scene, style: STYLES[e.ball.seq % STYLES.length] })),
    });
    try {
      const raw = await this.ctx.ai!.complete({ system: SYSTEM, user, timeoutMs: 12_000, background: true, temperature: 1 });
      const parsed = extractJson(raw) as { lines?: { seq: number; text: unknown }[] };
      answered = true;
      for (const l of parsed.lines ?? []) lines.set(l.seq, l.text);
    } catch (err) {
      // A busy model is often back in a moment, so do not sit out the usual gap.
      this.lastCall = Date.now() - this.pace(Date.now()) * 0.8 + RETRY_MS;
      this.allowance++; // refused and failed calls do not count against the quota
      this.ctx.logger.warn({ err: (err as Error).message }, 'AI commentary call failed');
    }
    const again: Entry[] = [];
    const lost: Entry[] = [];
    await Promise.all(batch.map(async (e) => {
      const text = lines.get(e.ball.seq);
      if (commentaryMatchesBall(text, e.ball, e.scene)) return this.saveAi(e, text.trim());
      if (text !== undefined) this.ctx.logger.info({ seq: e.ball.seq, text }, 'Refused an AI line that did not match its ball');
      // Only an unusable line uses up a try. A failed call is repeated until the ball is stale.
      if (answered) e.tries++;
      (e.tries < MAX_TRIES ? again : lost).push(e);
    }));
    // A second chance in a later call. The template line, if already due, shows meanwhile.
    this.waiting = [...again, ...this.waiting].sort((a, b) => a.ball.seq - b.ball.seq);
    this.fallBack(lost, true);
  }

  private async saveAi(e: Entry, text: string) {
    e.ai = true;
    this.recent = [...this.recent, text].slice(-8);
    this.finish(e);
    const key = { matchId: e.ball.matchId, ballSeq: e.ball.seq };
    const data = { text, status: 'generated' as const };
    await this.ctx.prisma.commentary.upsert({ where: { matchId_ballSeq: key }, create: { ...key, ...data }, update: data });
    this.publish(e.ball, { text, source: 'ai' });
  }

  /** Shows a template line now. With `final`, no AI line is coming for these balls. */
  private fallBack(entries: Entry[], final = false) {
    if (final) entries.forEach((e) => this.finish(e));
    this.saveTemplates(entries).catch((err) => this.ctx.logger.error({ err: (err as Error).message }, 'Could not save commentary'));
  }

  private async saveTemplates(entries: Entry[]) {
    const items = entries.filter((e) => !e.shown && !e.ai).map((e) => ({ e, text: fallbackCommentary(e.ball) }));
    if (!items.length) return;
    items.forEach(({ e }) => { e.shown = true; });
    await this.ctx.prisma.commentary.createMany({
      skipDuplicates: true,
      data: items.map(({ e, text }) => ({ matchId: e.ball.matchId, ballSeq: e.ball.seq, text, status: 'fallback' as const })),
    });
    for (const { e, text } of items) if (!e.ai) this.publish(e.ball, { text, source: 'fallback' });
  }

  private publish(ball: BallDto, commentary: CommentaryDto) {
    this.ctx.bus.publish({ type: 'commentary', matchId: ball.matchId, ballSeq: ball.seq, commentary });
  }

  private finish(e: Entry) {
    clearTimeout(e.timer);
    this.entries.delete(`${e.ball.matchId}:${e.ball.seq}`);
  }

  /** Leaves no ball without a line. */
  async close() {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    const left = [...this.entries.values()];
    left.forEach((e) => this.finish(e));
    await this.saveTemplates(left).catch(() => {});
  }
}
