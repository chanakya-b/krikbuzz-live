import {
  currentCard, economy, formatOvers, MAX_LEGAL_BALLS, MAX_WICKETS, requiredRunRate, runRate, strikeRate,
  type BallDto, type InningsCard, type MatchDto, type Squads,
} from '@krikbuzz/shared';

const r2 = (n: number) => Number(n.toFixed(2));

export function describeBall(b: BallDto): string {
  const parts: string[] = [];
  if (b.extraType) parts.push(`${b.extras} ${{ wide: 'wide', no_ball: 'no-ball', bye: 'bye', leg_bye: 'leg-bye' }[b.extraType]}`);
  if (b.batterRuns || (!b.extraType && !b.isWicket)) parts.push(b.batterRuns === 0 ? 'no run' : `${b.batterRuns} off the bat`);
  if (b.isWicket) parts.push(`${b.dismissedBatter} out (${b.wicketType!.replace('_', ' ')})`);
  return parts.join(', ');
}

/**
 * Who batted together, and what they added. The batting order and the fall of wickets fix this exactly,
 * so it also works for finished matches whose balls are no longer kept. Runs include extras, as scorers count them.
 */
export function partnerships(c: InningsCard) {
  let pair = [0, 1];
  let next = 2;
  let from = { runs: 0, legalBalls: 0 };
  const add = (to: { runs: number; legalBalls: number }, unbroken: boolean, wicket: number) => ({
    wicket, batters: pair.map((i) => c.batting[i]!.name), runs: to.runs - from.runs, legalBalls: to.legalBalls - from.legalBalls, unbroken,
  });
  const all = c.fallOfWickets.map((w) => {
    const p = add(w, false, w.wicket);
    pair = [...pair.filter((i) => c.batting[i]!.name !== w.batter), next++];
    from = w;
    return p;
  });
  if (c.wickets < MAX_WICKETS) all.push(add(c, true, c.wickets + 1));
  return all;
}

/** Everything Ask the Match may use. Retrieval happens here; the model never touches the database. */
export function matchFacts(match: MatchDto, balls: BallDto[], squads: Squads) {
  const team = (c: InningsCard) => (c.battingSide === 'A' ? match.teamA : match.teamB);
  const innings = match.state.cards.map((c) => {
    const mine = balls.filter((b) => b.innings === c.innings);
    return {
      innings: c.innings, team: team(c), runs: c.runs, wickets: c.wickets, overs: formatOvers(c.legalBalls),
      runRate: r2(runRate(c.runs, c.legalBalls)), target: c.target, completed: c.completed,
      extras: { ...c.extras, total: c.extras.wides + c.extras.noBalls + c.extras.byes + c.extras.legByes },
      fours: c.batting.reduce((s, b) => s + b.fours, 0), sixes: c.batting.reduce((s, b) => s + b.sixes, 0),
      dotBalls: mine.filter((b) => b.isLegal && b.totalRuns === 0).length,
      batting: c.batting.filter((b) => b.status !== 'yet_to_bat').map((b) => ({
        name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, strikeRate: r2(strikeRate(b)),
        status: b.status, dismissal: b.dismissal,
      })),
      // In batting order. Once the innings is over, these are the players who did not bat.
      yetToBat: c.batting.filter((b) => b.status === 'yet_to_bat').map((b) => b.name),
      partnerships: partnerships(c),
      yetToBowl: c.bowling.filter((b) => b.legalBalls === 0 && b.runs === 0).map((b) => b.name),
      bowling: c.bowling.filter((b) => b.legalBalls > 0 || b.runs > 0).map((b) => ({
        name: b.name, overs: formatOvers(b.legalBalls), maidens: b.maidens, runs: b.runs, wickets: b.wickets, economy: r2(economy(b)),
      })),
      overs_summary: c.overs, lastWicket: c.fallOfWickets.at(-1) ?? null,
      wicketsFallen: c.fallOfWickets.map((w) => ({
        batter: w.batter, score: `${w.runs}/${w.wicket}`, overs: formatOvers(w.legalBalls), how: c.batting.find((b) => b.name === w.batter)?.dismissal ?? null,
      })),
    };
  });
  const card = currentCard(match.state);
  const rrr = requiredRunRate(card);
  const lastOver = card.overs.at(-1) ?? (card.innings === 2 ? match.state.cards[0]!.overs.at(-1) : undefined);
  const next = match.state.cards.length < 2 ? squads[card.battingSide === 'A' ? 'B' : 'A'] : null;
  const lastOverInnings = card.overs.length ? card.innings : 1;
  return {
    title: match.title, venue: match.venue, format: match.format, teams: [match.teamA, match.teamB],
    status: match.state.completed ? 'completed' : 'live', result: match.state.result, currentInnings: card.innings,
    battingTeam: team(card), innings,
    /** The side whose innings has not begun. */
    waitingToBat: next && { team: next.name, lineUp: next.players },
    atTheCrease: match.state.completed ? null : {
      striker: card.batting[card.striker]!.name, nonStriker: card.batting[card.nonStriker]!.name, bowler: card.bowling[card.bowler]!.name,
      partnership: partnerships(card).at(-1),
    },
    chase: card.target === null || card.completed ? null : {
      target: card.target, runsNeeded: card.target - card.runs, ballsLeft: MAX_LEGAL_BALLS - card.legalBalls,
      wicketsInHand: 10 - card.wickets, requiredRunRate: rrr === null ? null : r2(rrr),
    },
    previousOver: lastOver && {
      ...lastOver, innings: lastOverInnings,
      balls: balls.filter((b) => b.innings === lastOverInnings && b.overNumber === lastOver.over).map(describeBall),
    },
    lastBall: balls.length ? { batter: balls.at(-1)!.batter, bowler: balls.at(-1)!.bowler, outcome: describeBall(balls.at(-1)!) } : null,
  };
}
export type MatchFacts = ReturnType<typeof matchFacts>;
