import { describe, expect, it } from 'vitest';
import {
  applyDelivery, applyDelta, bucketForRuns, createMatch, currentCard, diff, DEMO_SQUADS as SQ, formatOvers, generateDelivery, nextPredictable,
  overStatus, randomForBall, rebuildState, requiredRunRate, runRate, scorePrediction,
  type ApplyResult, type BallFacts, type Delivery, type MatchState,
} from '../src';

const run = (n: number): Delivery => ({ batterRuns: n, extraType: null, extras: 0, wicket: null });
const extra = (extraType: Delivery['extraType'], extras = 1, batterRuns = 0): Delivery => ({ batterRuns, extraType, extras, wicket: null });
const out = (type: NonNullable<Delivery['wicket']>['type'] = 'bowled', dismissed: 'striker' | 'nonStriker' = 'striker', runs = 0): Delivery =>
  ({ ...run(runs), wicket: { type, dismissed } });
const play = (ds: Delivery[], from: MatchState = createMatch(1, SQ)) => {
  let r!: ApplyResult;
  let state = from;
  const balls: BallFacts[] = [];
  for (const d of ds) { r = applyDelivery(state, d, SQ); state = r.state; balls.push(r.ball); }
  return { ...r, state, balls, card: state.cards[from.innings - 1]! };
};
const times = (n: number, d: Delivery) => Array.from({ length: n }, () => d);

describe('overs and rates', () => {
  it('formats overs without ever showing .6', () => {
    expect([0, 1, 5, 6, 7, 25, 119, 120].map(formatOvers)).toEqual(['0.0', '0.1', '0.5', '1.0', '1.1', '4.1', '19.5', '20.0']);
  });
  it('computes run rate and is safe at zero balls', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(5, 0)).toBe(0);
    expect(runRate(45, 30)).toBe(9);
    expect(runRate(10, 9)).toBeCloseTo(6.667, 3);
  });
});

describe('deliveries', () => {
  it('counts a legal ball and rotates strike on odd runs', () => {
    const { card } = play([run(1)]);
    expect(card).toMatchObject({ runs: 1, legalBalls: 1, striker: 1, nonStriker: 0 });
    expect(card.batting[0]).toMatchObject({ runs: 1, balls: 1 });
  });
  it('wide: a run, no legal ball, no ball faced, charged to the bowler', () => {
    const { card, ball } = play([extra('wide')]);
    expect(card).toMatchObject({ runs: 1, legalBalls: 0, striker: 0, extras: { wides: 1 } });
    expect(card.batting[0]!.balls).toBe(0);
    expect(card.bowling[0]).toMatchObject({ runs: 1, legalBalls: 0 });
    expect(ball).toMatchObject({ isLegal: false, overNumber: 1, ballNumber: 1 });
  });
  it('a wide with one run taken changes strike', () => {
    expect(play([extra('wide', 2)]).card.striker).toBe(1);
  });
  it('no-ball: penalty plus batter runs, ball faced, free hit follows', () => {
    const { card, state } = play([extra('no_ball', 1, 4)]);
    expect(card).toMatchObject({ runs: 5, legalBalls: 0, extras: { noBalls: 1 } });
    expect(card.batting[0]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    expect(card.bowling[0]!.runs).toBe(5);
    expect(state.freeHit).toBe(true);
    expect(() => applyDelivery(state, out('bowled'), SQ)).toThrow(/free hit/);
    expect(play([extra('wide')], state).state.freeHit).toBe(true);
    expect(play([run(0)], state).state.freeHit).toBe(false);
  });
  it('byes are legal and not charged to the bowler or credited to the batter', () => {
    const { card } = play([extra('bye', 4), extra('leg_bye', 1)]);
    expect(card).toMatchObject({ runs: 5, legalBalls: 2, extras: { byes: 4, legByes: 1 } });
    expect(card.bowling[0]!.runs).toBe(0);
    expect(card.batting[0]).toMatchObject({ runs: 0, balls: 2, fours: 0 });
  });
  it('rejects impossible deliveries', () => {
    const s = createMatch(1, SQ);
    for (const d of [run(7), run(-1), run(1.5), extra('wide', 0), extra('wide', 1, 2), { ...extra('no_ball'), wicket: { type: 'caught', dismissed: 'striker' } },
      out('caught', 'nonStriker'), out('bowled', 'striker', 1), { ...run(0), extras: 1 }] as Delivery[]) {
      expect(() => applyDelivery(s, d, SQ)).toThrow(/Invalid delivery/);
    }
  });
  it('does not mutate the previous state', () => {
    const s = createMatch(1, SQ);
    const copy = structuredClone(s);
    applyDelivery(s, out(), SQ);
    expect(s).toEqual(copy);
  });
});

describe('wickets', () => {
  it('replaces the striker and credits the bowler', () => {
    const { card, ball } = play([out('caught')]);
    expect(card).toMatchObject({ wickets: 1, legalBalls: 1, striker: 2, nonStriker: 1 });
    expect(card.batting[0]!.status).toBe('out');
    expect(card.bowling[0]!.wickets).toBe(1);
    expect(ball).toMatchObject({ isWicket: true, wicketType: 'caught', dismissedBatter: SQ.A.players[0] });
  });
  it('run-out of the non-striker is not credited to the bowler', () => {
    const { card, ball } = play([out('run_out', 'nonStriker', 1)]);
    expect(card).toMatchObject({ runs: 1, wickets: 1, striker: 2, nonStriker: 0 });
    expect(card.bowling[0]!.wickets).toBe(0);
    expect(ball.dismissedBatter).toBe(SQ.A.players[1]);
  });
  it('ten wickets end the innings and set a target', () => {
    const { state, inningsCompleted } = play([run(4), ...times(10, out())]);
    expect(inningsCompleted).toBe(1);
    expect(state).toMatchObject({ innings: 2, completed: false });
    expect(state.cards[1]).toMatchObject({ target: 5, battingSide: 'B', runs: 0 });
    expect(state.cards[0]!.batting.filter((b) => b.status === 'not_out')).toHaveLength(1);
  });
});

describe('overs, innings and match', () => {
  it('an over ends after six legal balls, changing strike and bowler', () => {
    const r = play([extra('wide'), ...times(5, run(0)), extra('no_ball')]);
    expect(r.overCompleted).toBeNull();
    const end = play([run(2)], r.state);
    expect(end.overCompleted).toEqual({ innings: 1, overNumber: 1, runs: 4 });
    expect(end.card).toMatchObject({ legalBalls: 6, striker: 1, bowler: 1, overDeliveries: 0 });
  });
  it('credits a maiden when only byes are scored', () => {
    expect(play([...times(5, run(0)), extra('bye')]).card.bowling[0]!.maidens).toBe(1);
    expect(play([...times(5, run(0)), extra('wide'), run(0)]).card.bowling[0]!.maidens).toBe(0);
  });
  it('twenty overs end the innings', () => {
    const r = play(times(120, run(1)));
    expect(r.state.innings).toBe(2);
    expect(r.state.cards[1]!.target).toBe(121);
    expect(r.card.bowling.every((b) => b.legalBalls <= 24)).toBe(true);
  });
  it('the chase ends the moment the target is reached, even off a wide', () => {
    const first = play([run(4), ...times(10, out())]);
    const r = play([run(4), extra('wide')], first.state);
    expect(r).toMatchObject({ matchCompleted: true, inningsCompleted: 2, overCompleted: { innings: 2, overNumber: 1, runs: 5 } });
    expect(r.state.result).toBe('Bengaluru Blazers won by 10 wickets');
    expect(() => applyDelivery(r.state, run(0), SQ)).toThrow(/completed/);
  });
  it('defends a total and handles a tie', () => {
    const first = play([run(2), ...times(10, out())]).state;
    expect(play([run(1), out('bowled'), ...times(9, out())], first).state.result).toBe('Mumbai Monsoons won by 1 run');
    expect(play([run(2), ...times(10, out())], first).state).toMatchObject({ winner: 'tie', result: 'Match tied' });
  });
  it('computes the required run rate', () => {
    const s = play(times(120, run(1))).state;
    expect(requiredRunRate(currentCard(s))).toBeCloseTo(6.05);
    expect(requiredRunRate(s.cards[0]!)).toBeNull();
  });
});

describe('generated matches', () => {
  it('100 full matches keep every total consistent and rebuild identically', () => {
    let totals = 0;
    for (let m = 1; m <= 100; m++) {
      let state = createMatch(m, SQ);
      const balls: BallFacts[] = [];
      while (!state.completed) {
        const r = applyDelivery(state, generateDelivery(state, randomForBall(7, m * 1000 + balls.length)), SQ);
        state = r.state;
        balls.push(r.ball);
        if (balls.length >= 400) throw new Error(`Match ${m} did not finish`);
      }
      for (const c of state.cards) {
        const mine = balls.filter((b) => b.innings === c.innings);
        const ex = c.extras.wides + c.extras.noBalls + c.extras.byes + c.extras.legByes;
        expect(c.batting.reduce((s, b) => s + b.runs, 0) + ex).toBe(c.runs);
        expect(mine.reduce((s, b) => s + b.totalRuns, 0)).toBe(c.runs);
        expect(mine.filter((b) => b.isLegal).length).toBe(c.legalBalls);
        expect(c.bowling.reduce((s, b) => s + b.runs, 0) + c.extras.byes + c.extras.legByes).toBe(c.runs);
        expect(c.bowling.reduce((s, b) => s + b.legalBalls, 0)).toBe(c.legalBalls);
        expect(c.overs.reduce((s, o) => s + o.runs, 0)).toBe(c.runs);
        expect(c.wickets).toBeLessThanOrEqual(10);
        expect(c.legalBalls).toBeLessThanOrEqual(120);
        expect(Math.max(...c.bowling.map((b) => b.legalBalls))).toBeLessThanOrEqual(24);
      }
      expect(rebuildState(m, balls, SQ)).toEqual(state);
      totals += state.cards[0]!.runs;
    }
    expect(totals / 100).toBeGreaterThan(130);
    expect(totals / 100).toBeLessThan(200);
  }, 60_000);
});

describe('predictions', () => {
  it('buckets runs at the boundaries', () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketForRuns)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });
  it('scores exact 10, adjacent 3, otherwise 0', () => {
    expect([scorePrediction('6-10', '6-10'), scorePrediction('0-5', '6-10'), scorePrediction('11+', '6-10'), scorePrediction('0-5', '11+')]).toEqual([10, 3, 3, 0]);
  });
  it('locks an over on its first delivery, even a wide', () => {
    const s = createMatch(1, SQ);
    expect(overStatus(s, 1, 1)).toBe('open');
    const begun = play([extra('wide')]).state;
    expect(overStatus(begun, 1, 1)).toBe('begun');
    expect(overStatus(begun, 1, 2)).toBe('open');
    expect(overStatus(begun, 2, 1)).toBe('open');
    expect(overStatus(begun, 1, 21)).toBe('invalid');
    expect(nextPredictable(begun)).toEqual({ innings: 1, over: 2 });
    expect(nextPredictable(play(times(6, run(0))).state)).toEqual({ innings: 1, over: 2 });
    expect(nextPredictable(play(times(115, run(0))).state)).toEqual({ innings: 2, over: 1 });
  });
});

describe('score changes', () => {
  it('rebuild every state of a match exactly, and leave the original alone', () => {
    let state = createMatch(1, SQ);
    let rebuilt = structuredClone(state);
    for (let seq = 1; !state.completed; seq++) {
      const next = applyDelivery(state, generateDelivery(state, randomForBall(7, seq)), SQ).state;
      const frozen = JSON.stringify(rebuilt);
      const after = applyDelta(rebuilt, JSON.parse(JSON.stringify(diff(state, next))));
      expect(JSON.stringify(rebuilt)).toBe(frozen);
      expect(after).toEqual(next);
      [state, rebuilt] = [next, after];
    }
  });
  it('refuse to describe a removal', () => {
    expect(diff({ a: [1, 2] }, { a: [1] })).toBeNull();
    expect(diff({ a: 1 }, {})).toBeNull();
    expect(diff({ a: null }, { a: { b: 1 } })).toEqual({ a: { b: 1 } });
  });
});
