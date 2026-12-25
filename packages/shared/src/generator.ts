import { currentCard, MAX_LEGAL_BALLS, type Delivery, type MatchState } from './engine';

/** mulberry32: small, fast and reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each ball gets its own generator, so a restart needs no saved random state. */
export const randomForBall = (matchSeed: number, seq: number) =>
  seededRandom(Math.imul(matchSeed ^ 0x9e3779b9, 31) + Math.imul(seq, 0x85ebca6b));

type Outcome = 'dot' | '1' | '2' | '3' | '4' | '6' | 'wicket' | 'wide' | 'no_ball' | 'bye' | 'leg_bye';

const pick = <T extends string>(weights: Record<T, number>, r: number): T => {
  const entries = Object.entries(weights) as [T, number][];
  let x = r * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) if ((x -= w) < 0) return k;
  return entries[entries.length - 1]![0];
};

export function generateDelivery(state: MatchState, random: () => number): Delivery {
  const card = currentCard(state);
  const over = card.legalBalls / 6;
  const w: Record<Outcome, number> = {
    dot: 33, '1': 36, '2': 7, '3': 0.6, '4': 11, '6': 5, wicket: 4.8, wide: 3.5, no_ball: 0.8, bye: 0.7, leg_bye: 1.4,
  };
  if (over < 6) Object.assign(w, { '4': 14, dot: 38, '1': 29 });
  if (over >= 15) Object.assign(w, { '4': 13, '6': 10, dot: 25, wicket: 7.5, '2': 10 });
  if (card.wickets >= 7) Object.assign(w, { '6': w['6'] * 0.6, '4': w['4'] * 0.7, wicket: w.wicket * 1.3 });
  if (card.target !== null) {
    const left = Math.max(1, MAX_LEGAL_BALLS - card.legalBalls) / 6;
    const need = (card.target - card.runs) / left;
    if (need > 10) Object.assign(w, { '6': w['6'] * 1.5, '4': w['4'] * 1.2, wicket: w.wicket * 1.35, dot: w.dot * 0.85 });
    if (need < 5) Object.assign(w, { '6': w['6'] * 0.5, wicket: w.wicket * 0.7 });
  }

  const plain = (batterRuns: number): Delivery => ({ batterRuns, extraType: null, extras: 0, wicket: null });
  const outcome = pick(w, random());
  switch (outcome) {
    case 'dot': return plain(0);
    case 'wide': {
      const r = random();
      return { batterRuns: 0, extraType: 'wide', extras: r < 0.9 ? 1 : r < 0.96 ? 2 : 5, wicket: null };
    }
    case 'no_ball':
      return { batterRuns: Number(pick({ '0': 50, '1': 28, '4': 14, '6': 8 }, random())), extraType: 'no_ball', extras: 1, wicket: null };
    case 'bye':
    case 'leg_bye':
      return { batterRuns: 0, extraType: outcome, extras: random() < 0.85 ? 1 : 4, wicket: null };
    case 'wicket': {
      const type = state.freeHit
        ? 'run_out'
        : pick({ caught: 58, bowled: 20, lbw: 11, run_out: 7, stumped: 4 }, random());
      if (type !== 'run_out') return { ...plain(0), wicket: { type, dismissed: 'striker' } };
      return { ...plain(random() < 0.5 ? 0 : 1), wicket: { type, dismissed: random() < 0.5 ? 'striker' : 'nonStriker' } };
    }
    default: return plain(Number(outcome));
  }
}
