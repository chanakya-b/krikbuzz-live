import type { MatchFacts } from './facts';
import { duckAnswer, lineupAnswer, partnershipAnswer } from './lineup';
import { COUNT, list, n, normalise, nth, ORDINAL, toNumber } from './words';

type Innings = MatchFacts['innings'][number];
type Batter = Innings['batting'][number];
type Bowler = Innings['bowling'][number];
interface Metric<T> { value: (x: T) => number; show: (x: T) => string; noun: string; top?: string; bottom?: string; ties?: (a: T, b: T) => number }

const BATTING: Record<string, Metric<Batter>> = {
  runs: { value: (b) => b.runs, show: (b) => `${n(b.runs, 'run')} off ${n(b.balls, 'ball')}`, noun: 'run scorer', ties: (a, b) => a.balls - b.balls },
  sixes: { value: (b) => b.sixes, show: (b) => n(b.sixes, 'six', 'sixes'), noun: 'six hitter' },
  fours: { value: (b) => b.fours, show: (b) => n(b.fours, 'four'), noun: 'hitter of fours' },
  boundaries: { value: (b) => b.fours + b.sixes, show: (b) => `${n(b.fours + b.sixes, 'boundary', 'boundaries')}`, noun: 'boundary hitter' },
  strikeRate: { value: (b) => b.strikeRate, show: (b) => `a strike rate of ${b.strikeRate.toFixed(2)} (${b.runs} off ${b.balls})`, noun: 'scorer', top: 'quickest', bottom: 'slowest' },
};
const BOWLING: Record<string, Metric<Bowler>> = {
  wickets: { value: (b) => b.wickets, show: (b) => `${n(b.wickets, 'wicket')} for ${n(b.runs, 'run')}`, noun: 'wicket taker', ties: (a, b) => a.economy - b.economy },
  economy: { value: (b) => -b.economy, show: (b) => `an economy of ${b.economy.toFixed(2)} (${n(b.runs, 'run')} in ${b.overs} overs)`, noun: 'bowler', top: 'most economical', bottom: 'most expensive' },
};

const describeOver = (i: Innings, o: Innings['overs_summary'][number]) => `Over ${o.over} of the ${i.team} innings, bowled by ${o.bowler}, went for ${n(o.runs, 'run')} with ${n(o.wickets, 'wicket')}`;
const describeWicket = (i: Innings, w: Innings['wicketsFallen'][number]) => `${w.batter} was the ${nth(i.wicketsFallen.indexOf(w) + 1)} ${i.team} wicket to fall, at ${w.score} after ${w.overs} overs${w.how ? `: ${w.how}` : ''}.`;

/**
 * Questions with one exact answer that is easy to get subtly wrong: any rank, best or worst,
 * a given over or wicket, who is yet to bat, and partnerships.
 * Worked out from the scorecard. Returns null when the question is not of this kind.
 */
export function exactAnswer(question: string, f: MatchFacts): string | null {
  // "first innings" chooses an innings. It is not a rank.
  const full = normalise(question);
  const q = full.replace(/\b(first|second|1st|2nd) innings\b/g, ' ');
  const has = (r: RegExp) => r.test(q);
  const teamAsked = f.teams.find((t) => t.toLowerCase().split(' ').some((w) => new RegExp(`\\b${w}\\b`).test(q)));
  const inningsAsked = /\b(first|1st) innings\b/.test(full) ? 1 : /\b(second|2nd) innings\b/.test(full) ? 2 : null;
  if (inningsAsked === 2 && f.innings.length < 2) return 'The second innings has not started yet.';
  const current = f.innings[f.currentInnings - 1]!;
  const one = inningsAsked ? f.innings[inningsAsked - 1]! : teamAsked ? f.innings.find((i) => i.team === teamAsked) : undefined;

  if (has(/\b(predict|should|career|record|toss|average|why|how come|win|won)\b/)) return null;
  // The batting order is fixed, so "who will bat next" is a fact rather than a forecast.
  const lineup = lineupAnswer(q, f, one, teamAsked);
  if (lineup) return lineup;
  if (has(/\b(will|going to)\b/)) return null;
  const pair = partnershipAnswer(q, f, one, teamAsked) ?? duckAnswer(q, f, one, teamAsked);
  if (pair) return pair;
  const back = q.match(new RegExp(`\\b(?:(${ORDINAL}) (?:last|latest)|penultimate) (over|wicket)\\b`))
    ?? q.match(/\b()(over|wicket) before (?:the )?(?:last|previous|latest)(?: one| over| wicket)?$/);
  if (back) {
    const i = one ?? current;
    const k = back[1] ? toNumber(back[1]) : 2;
    if (back[2] === 'over') {
      const o = i.overs_summary.at(-k);
      return o ? `${describeOver(i, o)}.` : `${i.team} have completed only ${n(i.overs_summary.length, 'over')} so far.`;
    }
    const w = i.wicketsFallen.at(-k);
    return w ? describeWicket(i, w) : `${i.team} have lost ${i.wickets ? `only ${n(i.wickets, 'wicket')}` : 'no wickets'} so far.`;
  }
  if (has(/\b(partnerships?|stands?|ducks?|before|after|until|since|between|compare[ds]?|difference)\b/)) return null;

  const wicket = q.match(new RegExp(`\\b(${ORDINAL}) (?:wicket|batter out|batsman out|dismissal)\\b`));
  if (wicket && !has(/\bmost\b/)) {
    const i = one ?? current;
    const k = toNumber(wicket[1]!);
    const w = i.wicketsFallen[k - 1];
    return w ? describeWicket(i, w)
      : `${i.team} have lost ${i.wickets ? `only ${n(i.wickets, 'wicket')}` : 'no wickets'} so far.`;
  }

  const span = q.match(new RegExp(`\\b(?:last|previous|past) (${COUNT}) overs\\b`));
  if (span) {
    const i = one ?? current;
    const k = toNumber(span[1]!);
    const overs = i.overs_summary.slice(-k);
    if (overs.length < k) return `${i.team} have completed only ${n(overs.length, 'over')} so far.`;
    const sum = (key: 'runs' | 'wickets') => overs.reduce((s, o) => s + o[key], 0);
    return `The last ${k} completed overs of the ${i.team} innings went for ${n(sum('runs'), 'run')} and ${n(sum('wickets'), 'wicket')}.`;
  }

  const over = q.match(/\bover (?:number |no\.? ?)?(\d{1,2})\b(?!\.)/) ?? q.match(new RegExp(`\\b(${ORDINAL}) over\\b`));
  if (over && !has(/\b(most|best|worst|expensive|highest|lowest|last|after|before|until|since)\b/)) {
    const i = one ?? current;
    const k = toNumber(over[1]!);
    const o = i.overs_summary.find((x) => x.over === k);
    if (o) return `${describeOver(i, o)}.`;
    if (k > 20 || k < 1) return 'Each innings has 20 overs.';
    return !i.completed && k === i.overs_summary.length + 1 ? `Over ${k} of the ${i.team} innings has not finished yet.` : `Over ${k} was not bowled in the ${i.team} innings${i.completed ? '' : ' yet'}.`;
  }

  const rankWord = q.match(new RegExp(`\\b(${ORDINAL})\\b`))?.[1];
  const best = has(/\b(top|highest|most|best|leading|biggest|maximum|economical|cheapest)\b/);
  const low = has(/\b(lowest|least|fewest|worst|poorest|slowest|minimum)\b/);
  const costly = has(/\b(most expensive|expensive|costliest)\b/);
  if (!rankWord && !best && !low && !costly) return null;
  const howMany = q.match(new RegExp(`\\b(?:top|best|highest|leading|worst|lowest|bottom) (${COUNT})\\b(?! (?:run|wicket|over)\\b)`));
  const rank = rankWord ? toNumber(rankWord) : 1;
  if (!(rank >= 1)) return null;

  if (has(/\bovers?\b/) && (has(/\b(runs?|scoring|expensive|costliest|biggest|productive)\b/) || costly)) {
    const all = f.innings.filter((i) => !one || i === one).flatMap((i) => i.overs_summary.map((o) => ({ i, o })));
    if (!all.length) return 'No over has been completed yet.';
    all.sort((a, b) => (low ? a.o.runs - b.o.runs : b.o.runs - a.o.runs));
    const hit = all[rank - 1];
    if (!hit) return `Only ${n(all.length, 'over')} ${all.length === 1 ? 'has' : 'have'} been completed so far.`;
    const level = all.filter((x) => x.o.runs === hit.o.runs).length - 1;
    return `${describeOver(hit.i, hit.o)}${level ? `, level with ${n(level, 'other over')}` : ''}.`;
  }

  // Two measures in one question, such as "how many fours has the top scorer hit", are left to the model.
  const about = {
    strikeRate: has(/\bstrike.?rate|fastest|slowest\b/), economy: costly || has(/\b(econom\w+|cheapest)\b/), sixes: has(/\b(six|sixes|sixer|sixers)\b(?! overs)/) && !howMany?.[1]?.startsWith('six'),
    fours: has(/\bfours\b|\bmost four\b/), boundaries: has(/\bboundar(y|ies)\b/),
    wickets: has(/\b(wickets?|wicket.?takers?|bowlers?|bowling|bowled)\b/), runs: has(/\b(scor(er|ers|ed|ing)|runs?|bat(ter|ters|sman|smen|ting)?)\b/),
  };
  const specific = (['strikeRate', 'economy', 'sixes', 'fours', 'boundaries'] as const).filter((k) => about[k]);
  if (specific.length > 1) return null;
  if (specific.length === 1 && has(/\bhow many\b/) && has(/\b(scorer|bowler)\b/)) return null;
  const metric = specific[0] ?? (about.wickets ? 'wickets' : about.runs ? 'runs' : null);
  if (!metric) return null;

  const where = one ? ` for ${one.team}` : '';
  if (teamAsked && !one && metric in BATTING) return `${teamAsked} have not batted yet in this match.`;
  const pick = <T extends { name: string }>(pool: T[], m: Metric<T>, group: string, lowest: boolean): string => {
    if (!pool.length) return `No ${group} yet.`;
    const sorted = [...pool].sort((a, b) => (lowest ? -1 : 1) * (m.value(b) - m.value(a) || (m.ties?.(a, b) ?? 0)));
    if (howMany && !rankWord) {
      const k = toNumber(howMany[1]!);
      const few = sorted.length < k ? ` Only ${n(sorted.length, group)} so far.` : '';
      return `The ${lowest ? m.bottom ?? 'lowest' : m.top ?? 'top'} ${m.noun === 'hitter of fours' ? 'hitters of fours' : `${m.noun}s`}${where}: ${sorted.slice(0, k).map((x) => `${x.name}, ${m.show(x)}`).join('; ')}.${few}`;
    }
    const hit = sorted[rank - 1];
    if (!hit) return `Only ${n(sorted.length, group)}${where} so far, so there is no ${nth(rank)}.`;
    if (!lowest && m.value(hit) === 0 && metric !== 'economy') {
      const some = sorted.filter((x) => m.value(x) > 0).length;
      const what = { runs: 'scored a run off the bat', wickets: 'taken a wicket', sixes: 'hit a six', fours: 'hit a four', boundaries: 'hit a boundary', strikeRate: 'scored a run off the bat' }[metric]!;
      return some ? `Only ${n(some, 'player')} ${some === 1 ? 'has' : 'have'} ${what} so far.` : metric === 'wickets' ? 'No bowler has taken a wicket yet.' : `Nobody has ${what} yet.`;
    }
    const level = sorted.filter((x) => m.value(x) === m.value(hit));
    const word = lowest ? m.bottom ?? 'lowest' : m.top ?? (rank === 1 ? 'top' : 'highest');
    if (rank === 1 && level.length > 1) return `${list(level.map((x) => x.name))} are the joint ${word} ${m.noun === 'hitter of fours' ? 'hitters of fours' : `${m.noun}s`}${where}, with ${m.show(hit).replace(/ (off|for|\() ?.*/, '')} each.`;
    const others = level.filter((x) => x !== hit).map((x) => x.name);
    const title = `${rank === 1 ? '' : `${nth(rank)} `}${word} ${m.noun}`;
    return `${hit.name} is the ${title}${where}, with ${m.show(hit)}${others.length ? `, level with ${list(others)}` : ''}.`;
  };

  if (metric in BATTING) {
    const pool = (one ? [one] : f.innings).flatMap((i) => i.batting).filter((b) => metric !== 'strikeRate' || b.balls > 0);
    return pick(pool, BATTING[metric]!, 'batter has batted', low).replace(/(\d+) batter has batteds/, '$1 batters have batted').replace('No batter has batted yet', 'Nobody has batted yet');
  }
  // Bowlers belong to the side in the field, so a team's bowlers are in the other side's innings.
  const fielding = teamAsked && !inningsAsked ? f.innings.filter((i) => i.team !== teamAsked) : one ? [one] : f.innings;
  const reversed = costly && metric === 'economy' ? !low : low;
  return pick(fielding.flatMap((i) => i.bowling), BOWLING[metric]!, 'bowler has bowled', reversed).replace(/(\d+) bowler has bowleds/, '$1 bowlers have bowled').replace('No bowler has bowled yet', 'Nobody has bowled yet');
}

/** Words that change what is being asked. A plain lookup that cannot act on them must not answer. */
export const NEEDS_MORE_THAN_LOOKUP = new RegExp(`\\b(${ORDINAL}|not|hasnt|havent|didnt|isnt|arent|never|without|except|other than|next|yet|captain|keeper|scorers?|lowest|least|fewest|worst|average|partnerships?|ducks?|percent\\w*|between|before|after|until|since|power ?play|economy|expensive|more than|less than|compare|if|why|how come|fastest|slowest)\\b`);
