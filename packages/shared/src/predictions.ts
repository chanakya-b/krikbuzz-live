import { currentCard, MAX_OVERS, type MatchState } from './engine';

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const bucketForRuns = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

export function scorePrediction(predicted: Bucket, actual: Bucket): 10 | 3 | 0 {
  const d = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return d === 0 ? 10 : d === 1 ? 3 : 0;
}

export type OverStatus = 'open' | 'begun' | 'match_over' | 'invalid';

/** An over has begun once any delivery of it, legal or not, has been bowled. */
export function overStatus(state: MatchState, innings: number, over: number): OverStatus {
  if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 1 || over > MAX_OVERS) return 'invalid';
  if (state.completed) return 'match_over';
  if (innings < state.innings) return 'begun';
  if (innings > state.innings) return 'open';
  const card = currentCard(state);
  const inProgress = Math.floor(card.legalBalls / 6) + 1;
  if (over < inProgress) return 'begun';
  if (over === inProgress) return card.overDeliveries > 0 ? 'begun' : 'open';
  return 'open';
}

/** The next over a fan can still predict. */
export function nextPredictable(state: MatchState): { innings: 1 | 2; over: number } | null {
  if (state.completed) return null;
  const card = currentCard(state);
  const inProgress = Math.floor(card.legalBalls / 6) + 1;
  const over = card.overDeliveries > 0 ? inProgress + 1 : inProgress;
  if (over <= MAX_OVERS) return { innings: state.innings, over };
  return state.innings === 1 ? { innings: 2, over: 1 } : null;
}
