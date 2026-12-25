/**
 * Pure cricket scoring engine. No I/O, no clock, no randomness:
 * folding the same deliveries always yields the same state.
 */
export const MAX_OVERS = 20;
export const BALLS_PER_OVER = 6;
export const MAX_LEGAL_BALLS = MAX_OVERS * BALLS_PER_OVER;
export const MAX_WICKETS = 10;
export const MAX_BOWLER_BALLS = 24;

export type Side = 'A' | 'B';
export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'stumped' | 'run_out';

/** What physically happened. Everything else is computed by applyDelivery. */
export interface Delivery {
  batterRuns: number;
  extraType: ExtraType | null;
  /** All extras on the ball, including the one-run wide or no-ball penalty. */
  extras: number;
  wicket: { type: WicketType; dismissed: 'striker' | 'nonStriker' } | null;
}

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  status: 'yet_to_bat' | 'batting' | 'out' | 'not_out';
  dismissal: string | null;
}

export interface BowlerLine {
  name: string;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  bowler: string;
}

export interface InningsCard {
  innings: 1 | 2;
  battingSide: Side;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  batting: BatterLine[];
  bowling: BowlerLine[];
  striker: number;
  nonStriker: number;
  bowler: number;
  /** Deliveries of any kind bowled in the over in progress. Above zero means the over has begun. */
  overDeliveries: number;
  overRuns: number;
  overWickets: number;
  overConceded: number;
  overs: OverSummary[];
  fallOfWickets: { wicket: number; runs: number; legalBalls: number; batter: string }[];
  completed: boolean;
}

export interface MatchState {
  cycle: number;
  innings: 1 | 2;
  completed: boolean;
  result: string | null;
  winner: Side | 'tie' | null;
  freeHit: boolean;
  cards: InningsCard[];
}

export interface Squad {
  name: string;
  short: string;
  players: string[];
  /** Indexes into players, in bowling preference order. */
  bowlers: number[];
}
export type Squads = Record<Side, Squad>;

/** The factual record of one delivery, as persisted. */
export interface BallFacts {
  cycle: number;
  innings: number;
  overNumber: number;
  ballNumber: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  batterRuns: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  inningsRuns: number;
  inningsWickets: number;
  inningsLegalBalls: number;
}

export interface CompletedOver {
  innings: number;
  overNumber: number;
  runs: number;
}

export interface ApplyResult {
  state: MatchState;
  ball: BallFacts;
  /** Set when this ball finished an over, or finished the innings part-way through one. */
  overCompleted: CompletedOver | null;
  inningsCompleted: number | null;
  matchCompleted: boolean;
}

/** 25 legal balls is "4.1"; 30 is "5.0". Never produces ".6". */
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

export function runRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : runs / (legalBalls / BALLS_PER_OVER);
}

export function requiredRunRate(card: InningsCard): number | null {
  if (card.target === null || card.completed) return null;
  const left = MAX_LEGAL_BALLS - card.legalBalls;
  if (left <= 0) return null;
  return Math.max(0, card.target - card.runs) / (left / BALLS_PER_OVER);
}

export const strikeRate = (b: BatterLine) => (b.balls === 0 ? 0 : (b.runs / b.balls) * 100);
export const economy = (b: BowlerLine) => runRate(b.runs, b.legalBalls);

const otherSide = (s: Side): Side => (s === 'A' ? 'B' : 'A');

/** The team batting first alternates between play-throughs. */
export const firstBattingSide = (cycle: number): Side => (cycle % 2 === 1 ? 'A' : 'B');

function newInnings(innings: 1 | 2, battingSide: Side, target: number | null, squads: Squads): InningsCard {
  const fielding = squads[otherSide(battingSide)];
  const card: InningsCard = {
    innings,
    battingSide,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batting: squads[battingSide].players.map((name, i) => ({
      name, runs: 0, balls: 0, fours: 0, sixes: 0, status: i < 2 ? 'batting' : 'yet_to_bat', dismissal: null,
    })),
    bowling: fielding.bowlers.map((i) => ({
      name: fielding.players[i]!, legalBalls: 0, maidens: 0, runs: 0, wickets: 0,
    })),
    striker: 0,
    nonStriker: 1,
    bowler: 0,
    overDeliveries: 0,
    overRuns: 0,
    overWickets: 0,
    overConceded: 0,
    overs: [],
    fallOfWickets: [],
    completed: false,
  };
  return card;
}

export function createMatch(cycle: number, squads: Squads): MatchState {
  return {
    cycle,
    innings: 1,
    completed: false,
    result: null,
    winner: null,
    freeHit: false,
    cards: [newInnings(1, firstBattingSide(cycle), null, squads)],
  };
}

/** Fewest balls bowled first, never twice in a row: this can never strand a final over. */
function nextBowler(card: InningsCard): number {
  let best = -1;
  card.bowling.forEach((b, i) => {
    if (i === card.bowler || b.legalBalls >= MAX_BOWLER_BALLS) return;
    if (best === -1 || b.legalBalls < card.bowling[best]!.legalBalls) best = i;
  });
  if (best === -1) throw new Error('No eligible bowler');
  return best;
}

export function currentCard(state: MatchState): InningsCard {
  return state.cards[state.innings - 1]!;
}

export function validateDelivery(d: Delivery, freeHit = false): void {
  const fail = (m: string): never => {
    throw new Error(`Invalid delivery: ${m}`);
  };
  if (!Number.isInteger(d.batterRuns) || d.batterRuns < 0 || d.batterRuns > 6) fail('batter runs must be 0-6');
  if (!Number.isInteger(d.extras) || d.extras < 0 || d.extras > 7) fail('extras must be 0-7');
  if (d.extraType === null && d.extras !== 0) fail('extras need a type');
  if (d.extraType !== null && d.extras < 1) fail('an extra is worth at least one run');
  if (d.extraType !== null && d.extraType !== 'no_ball' && d.batterRuns !== 0) fail('batter cannot score off this extra');
  if (d.wicket) {
    const t = d.wicket.type;
    if (t !== 'run_out' && d.wicket.dismissed !== 'striker') fail('only a run-out can dismiss the non-striker');
    if (d.extraType === 'no_ball' && t !== 'run_out') fail('only a run-out is possible off a no-ball');
    if (d.extraType === 'wide' && t !== 'run_out' && t !== 'stumped') fail('only stumped or run-out off a wide');
    if (freeHit && t !== 'run_out') fail('only a run-out is possible on a free hit');
    if (t !== 'run_out' && d.batterRuns !== 0) fail('no runs count with this dismissal');
    if ((d.extraType === 'bye' || d.extraType === 'leg_bye') && t !== 'run_out') fail('only a run-out with byes');
  }
}

export function applyDelivery(prev: MatchState, d: Delivery, squads: Squads): ApplyResult {
  if (prev.completed) throw new Error('Match is already completed');
  validateDelivery(d, prev.freeHit);

  const state = structuredClone(prev);
  const card = currentCard(state);
  const striker = card.batting[card.striker]!;
  const nonStriker = card.batting[card.nonStriker]!;
  const bowler = card.bowling[card.bowler]!;
  const overNumber = Math.floor(card.legalBalls / BALLS_PER_OVER) + 1;
  const ballNumber = (card.legalBalls % BALLS_PER_OVER) + 1;
  const isLegal = d.extraType !== 'wide' && d.extraType !== 'no_ball';
  const totalRuns = d.batterRuns + d.extras;
  // Byes and leg-byes are not the bowler's fault.
  const conceded = d.extraType === 'bye' || d.extraType === 'leg_bye' ? 0 : totalRuns;

  card.runs += totalRuns;
  card.overRuns += totalRuns;
  card.overConceded += conceded;
  card.overDeliveries += 1;
  bowler.runs += conceded;
  if (d.extraType === 'wide') card.extras.wides += d.extras;
  if (d.extraType === 'no_ball') card.extras.noBalls += d.extras;
  if (d.extraType === 'bye') card.extras.byes += d.extras;
  if (d.extraType === 'leg_bye') card.extras.legByes += d.extras;

  striker.runs += d.batterRuns;
  if (d.extraType !== 'wide') striker.balls += 1;
  if (d.batterRuns === 4) striker.fours += 1;
  if (d.batterRuns === 6) striker.sixes += 1;
  if (isLegal) {
    card.legalBalls += 1;
    bowler.legalBalls += 1;
  }

  // Runs physically run decide who is on strike; the penalty run is not run.
  const penalty = isLegal ? 0 : 1;
  const crossed = (totalRuns - penalty) % 2 === 1;

  let dismissedBatter: string | null = null;
  if (d.wicket) {
    const out = d.wicket.dismissed === 'striker' ? striker : nonStriker;
    const slot = d.wicket.dismissed;
    dismissedBatter = out.name;
    out.status = 'out';
    out.dismissal = describeDismissal(d.wicket.type, bowler.name);
    card.wickets += 1;
    card.overWickets += 1;
    if (d.wicket.type !== 'run_out') bowler.wickets += 1;
    card.fallOfWickets.push({ wicket: card.wickets, runs: card.runs, legalBalls: card.legalBalls, batter: out.name });
    if (card.wickets < MAX_WICKETS) {
      const next = card.batting.findIndex((b) => b.status === 'yet_to_bat');
      card.batting[next]!.status = 'batting';
      card[slot] = next;
    }
  }
  if (crossed) swapStrike(card);

  const overDone = isLegal && card.legalBalls % BALLS_PER_OVER === 0;
  const chased = card.target !== null && card.runs >= card.target;
  const inningsDone = chased || card.wickets >= MAX_WICKETS || card.legalBalls >= MAX_LEGAL_BALLS;

  const ball: BallFacts = {
    cycle: state.cycle,
    innings: state.innings,
    overNumber,
    ballNumber,
    batter: striker.name,
    nonStriker: nonStriker.name,
    bowler: bowler.name,
    batterRuns: d.batterRuns,
    extras: d.extras,
    totalRuns,
    extraType: d.extraType,
    isLegal,
    isWicket: d.wicket !== null,
    wicketType: d.wicket?.type ?? null,
    dismissedBatter,
    inningsRuns: card.runs,
    inningsWickets: card.wickets,
    inningsLegalBalls: card.legalBalls,
  };

  let overCompleted: CompletedOver | null = null;
  if (overDone || inningsDone) {
    overCompleted = { innings: state.innings, overNumber, runs: card.overRuns };
    card.overs.push({ over: overNumber, runs: card.overRuns, wickets: card.overWickets, bowler: bowler.name });
    if (overDone && card.overConceded === 0) bowler.maidens += 1;
    card.overDeliveries = 0;
    card.overRuns = 0;
    card.overWickets = 0;
    card.overConceded = 0;
    if (!inningsDone) {
      swapStrike(card);
      card.bowler = nextBowler(card);
    }
  }

  state.freeHit = d.extraType === 'no_ball' || (prev.freeHit && d.extraType === 'wide');

  let inningsCompleted: number | null = null;
  if (inningsDone) {
    inningsCompleted = state.innings;
    card.completed = true;
    state.freeHit = false;
    for (const b of card.batting) if (b.status === 'batting') b.status = 'not_out';
    if (state.innings === 1) {
      state.innings = 2;
      state.cards.push(newInnings(2, otherSide(card.battingSide), card.runs + 1, squads));
    } else {
      finishMatch(state, squads);
    }
  }
  return { state, ball, overCompleted, inningsCompleted, matchCompleted: state.completed };
}

function swapStrike(card: InningsCard) {
  [card.striker, card.nonStriker] = [card.nonStriker, card.striker];
}

function describeDismissal(type: WicketType, bowler: string): string {
  switch (type) {
    case 'bowled': return `b ${bowler}`;
    case 'caught': return `caught, b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'stumped': return `stumped, b ${bowler}`;
    case 'run_out': return 'run out';
  }
}

function finishMatch(state: MatchState, squads: Squads) {
  const [first, second] = state.cards as [InningsCard, InningsCard];
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  state.completed = true;
  if (second.runs > first.runs) {
    state.winner = second.battingSide;
    state.result = `${squads[second.battingSide].name} won by ${plural(MAX_WICKETS - second.wickets, 'wicket')}`;
  } else if (second.runs < first.runs) {
    state.winner = first.battingSide;
    state.result = `${squads[first.battingSide].name} won by ${plural(first.runs - second.runs, 'run')}`;
  } else {
    state.winner = 'tie';
    state.result = 'Match tied';
  }
}

/** Recovers the physical delivery from a stored ball, so state can be rebuilt from history. */
export function deliveryFromBall(b: BallFacts): Delivery {
  return {
    batterRuns: b.batterRuns,
    extraType: b.extraType,
    extras: b.extras,
    wicket: b.wicketType
      ? { type: b.wicketType, dismissed: b.dismissedBatter === b.batter ? 'striker' : 'nonStriker' }
      : null,
  };
}

export function rebuildState(cycle: number, balls: BallFacts[], squads: Squads): MatchState {
  return balls.reduce((s, b) => applyDelivery(s, deliveryFromBall(b), squads).state, createMatch(cycle, squads));
}
