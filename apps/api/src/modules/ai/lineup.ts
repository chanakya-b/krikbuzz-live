import type { MatchFacts } from './facts';
import { list, n, namedIn, nth, ORDINAL, toNumber } from './words';

type Innings = MatchFacts['innings'][number];
type Partnership = Innings['partnerships'][number];

const YET = /^(?:has|have|did) .*\bbat(?:ted)?\b|\b(yet|still|left|remaining|waiting|due) to (?:bat|come)\b|\b(?:not|hasnt|havent|didnt|did not|never|yet to have) (?:yet )?(?:bat|batted|come (?:in|out)(?: to bat)?|got(?:ten)? (?:a|to) bat)\b|\b(?:batters?|batsm[ae]n|players?) (?:are |is )?(?:left|remaining|waiting)\b|\bremaining (?:batters|batsmen|players)\b|\bbench\b|\b(?:not|hasnt|havent|didnt|never|yet to|still to|waiting to)\b.*\b(?:crease|middle|(?:chance|turn|go) to bat|walk(?:ed)? (?:in|out))\b/;
const NEXT = /\bnext (?:batter|batsman|man|player|in|to (?:bat|come))\b|\bpadded up\b|\b(?:bats?|batting|comes?|coming|is|in) (?:in |out )?next\b/;

const NOT_BOWLED = /\b(?:not|hasnt|havent|didnt|did not|never) (?:yet )?bowl(?:ed)?\b|\b(?:yet|still) to bowl\b/;

/** Who has not batted, and who comes in next. Null when the question is about something else. */
export function lineupAnswer(question: string, f: MatchFacts, one: Innings | undefined, teamAsked: string | undefined): string | null {
  // "Who is in next if a wicket falls" is about the batter, not the wicket.
  const q = question.replace(/\b(?:if|when|once|after) (?:a|an|the|this|another|the next) (?:wicket falls|batter (?:is|gets) out|batsman (?:is|gets) out)\b/, ' ');
  if (NOT_BOWLED.test(q) && !/\b(overs?|balls?|deliver\w*|wides?)\b/.test(q)) {
    if (namedIn(q, f.innings.flatMap((i) => [...i.yetToBowl, ...i.bowling.map((b) => b.name)])).length) return null;
    // The side in the field is not the side whose innings it is.
    const i = teamAsked ? f.innings.find((x) => x.team !== teamAsked) : one ?? f.innings[f.currentInnings - 1]!;
    if (!i) return null;
    const side = f.teams.find((t) => t !== i.team)!;
    return i.yetToBowl.length ? `${list(i.yetToBowl)} ${i.yetToBowl.length === 1 ? 'is' : 'are'} the ${side} ${i.yetToBowl.length === 1 ? 'bowler' : 'bowlers'} ${i.completed ? 'who did not bowl' : 'yet to bowl'}.` : `All ${n(i.bowling.length, `${side} bowler`)} have bowled.`;
  }
  const isNext = NEXT.test(q) && !/\b(over|ball|bowl\w*|match|game|innings)\b/.test(q);
  if (!YET.test(q) && !isNext) return null;
  if (/\b(?:still|waiting) at the crease\b|\bnot out\b|\b(runs?|balls?|overs?|score[ds]?|wickets?|matches|well|badly)\b/.test(q)) return null;
  if (/\b(which|what) (?:team|side)\b/.test(q)) return f.waitingToBat ? `${f.waitingToBat.team} are yet to bat.` : 'Both teams have started their innings.';

  const waiting = f.waitingToBat && (!one || !teamAsked) ? f.waitingToBat : undefined;
  const everyone = [...f.innings.flatMap((i) => [...i.batting.map((b) => b.name), ...i.yetToBat]), ...(f.waitingToBat?.lineUp ?? [])];
  const asked = namedIn(q, everyone);
  if (asked.length === 1) {
    const name = asked[0]!;
    const i = f.innings.find((x) => x.batting.some((b) => b.name === name) || x.yetToBat.includes(name));
    const b = i?.batting.find((x) => x.name === name);
    if (b) return `${name} has batted, with ${n(b.runs, 'run')} off ${n(b.balls, 'ball')}${b.status === 'out' ? '' : ', not out'}.`;
    if (!i) return `${name} has not batted yet: the ${f.waitingToBat!.team} innings has not started.`;
    return i.completed ? `${name} did not bat in the ${i.team} innings.` : `${name} has not batted yet, and is ${nth(i.yetToBat.indexOf(name) + 1)} in line to come in for ${i.team}.`;
  }
  if (asked.length > 1) return null;

  if (teamAsked && !f.innings.some((i) => i.team === teamAsked)) {
    return `${teamAsked} have not started their innings, so none of them have batted yet. Their batting order: ${list(f.waitingToBat?.lineUp ?? [])}.`;
  }
  const i = one ?? f.innings[f.currentInnings - 1]!;
  if (isNext) {
    if (i.completed) return `The ${i.team} innings is over, so nobody is next in.`;
    return i.yetToBat.length ? `${i.yetToBat[0]} is next in for ${i.team}.` : `${i.team} have no batters left to come in.`;
  }
  const describe = (x: Innings) => x.completed
    ? x.yetToBat.length ? `${list(x.yetToBat)} did not bat for ${x.team}.` : `Everyone batted for ${x.team}.`
    : x.yetToBat.length ? `${n(x.yetToBat.length, 'player')} ${x.yetToBat.length === 1 ? 'is' : 'are'} yet to bat for ${x.team}: ${list(x.yetToBat)}.` : `Nobody is left to come in for ${x.team}.`;
  // In a chase, the side that batted first may also have players who never came in.
  const parts = one ? [describe(one)] : [i, ...f.innings.filter((x) => x !== i)].map(describe);
  if (waiting && !one) parts.push(`${waiting.team} have not started their innings.`);
  return parts.join(' ');
}

const stand = (p: Partnership) => `${n(p.runs, 'run')} from ${n(p.legalBalls, 'legal ball')}`;

/** Partnerships: the current one, the biggest, one for a given wicket, or one between two players. */
export function partnershipAnswer(q: string, f: MatchFacts, one: Innings | undefined, teamAsked: string | undefined): string | null {
  if (!/\b(partnerships?|stands?)\b|\b(current|present|this|opening) (?:batting )?(?:pair|duo)\b|\bpair\b.*\b(added|put on|together)\b/.test(q)) return null;
  const limit = q.match(/\b(?:how many|any|which|number of) (?:partnerships|stands) .*?\b(over|above|more than|of|at least)?(?: at least)? ?(\d{1,3})\b/);
  if (limit && !(teamAsked && !one) && !/\b(before|after|wicket|overs|balls?|less|under|below)\b/.test(q)) {
    const least = Number(limit[2]) + Number(/over|above|more/.test(limit[1] ?? ''));
    const hits = (one ? [one] : f.innings).flatMap((i) => i.partnerships).filter((p) => p.runs >= least);
    const what = `partnership${hits.length === 1 ? '' : 's'} of ${least} runs or more${one ? ` for ${one.team}` : ' in this match'}`;
    return hits.length ? `There ${hits.length === 1 ? 'has' : 'have'} been ${hits.length} ${what}: ${hits.map((p) => `${list(p.batters)}, ${p.runs}`).join('; ')}.` : `There have been no ${what}.`;
  }
  if (/\b(before|after|since|until|compare[ds]?|difference|average|more than|less than|over \d+|above|below|contribut\w*|boundar\w*|fours|sixes|fastest|slowest|quickest|rate|how many (?:partnerships|stands))\b/.test(q)) return null;
  if (teamAsked && !one) return `${teamAsked} have not batted yet in this match.`;
  const current = f.innings[f.currentInnings - 1]!;
  const pool = (one ? [one] : f.innings).flatMap((i) => i.partnerships.map((p) => ({ i, p })));
  const say = ({ i, p }: (typeof pool)[number]) => `${list(p.batters)} ${p.unbroken && !i.completed ? 'have added' : 'added'} ${stand(p)} for the ${nth(p.wicket)} ${i.team} wicket${p.unbroken ? i.completed ? ', and were not separated' : ' and are still together' : ''}.`;

  const everyone = f.innings.flatMap((i) => i.batting.map((b) => b.name));
  const asked = namedIn(q, everyone);
  if (asked.length > 2) return null;
  if (asked.length === 2) {
    const hit = pool.find(({ p }) => asked.every((name) => p.batters.includes(name)));
    return hit ? say(hit) : `${list(asked)} have not batted together in this match.`;
  }
  const mine = asked.length ? pool.filter(({ p }) => p.batters.includes(asked[0]!)) : pool;

  const best = /\b(highest|biggest|best|largest|longest|top|most)\b/.test(q);
  const low = /\b(lowest|smallest|worst|shortest|least|fewest)\b/.test(q);
  const rankWord = /\bopening\b/.test(q) ? 'first' : q.match(new RegExp(`\\b(${ORDINAL})\\b`))?.[1];
  if (best || low) {
    // The one still going has not finished being small.
    const ranked = (low ? mine.filter(({ p, i }) => !p.unbroken || i.completed) : [...mine]);
    if (/\b(longest|shortest)\b/.test(q)) ranked.sort((a, b) => (low ? 1 : -1) * (a.p.legalBalls - b.p.legalBalls));
    else ranked.sort((a, b) => (low ? 1 : -1) * (a.p.runs - b.p.runs) || a.p.legalBalls - b.p.legalBalls);
    const k = rankWord ? toNumber(rankWord) : 1;
    const hit = ranked[k - 1];
    if (!hit) return ranked.length ? `There have been only ${n(ranked.length, 'partnership')} so far, so there is no ${nth(k)}.` : 'No partnership has ended yet.';
    return say(hit);
  }
  if (asked.length) return mine.length ? mine.map(say).join(' ') : null;
  const i = one ?? current;
  if (rankWord) {
    const hit = pool.find((x) => x.i === i && x.p.wicket === toNumber(rankWord));
    return hit ? say(hit) : `${i.team} have had only ${n(i.partnerships.length, 'partnership')}${i.completed ? '' : ' so far'}.`;
  }
  if (/\b(all|every|each|list|partnerships|stands)\b/.test(q)) {
    return `${i.team} partnerships: ${i.partnerships.map((p) => `${nth(p.wicket)} wicket, ${list(p.batters)}, ${p.runs}${p.unbroken ? ' unbroken' : ''}`).join('; ')}.`;
  }
  if (/\b(last|previous)\b/.test(q)) {
    const broken = i.partnerships.filter((p) => !p.unbroken).at(-1);
    return broken ? say({ i, p: broken }) : `${i.team} have not lost a wicket, so their opening partnership is ${i.completed ? 'their only one' : 'still going'}.`;
  }
  return say({ i, p: i.partnerships.at(-1)! });
}

/** Out without scoring. */
export function duckAnswer(q: string, f: MatchFacts, one: Innings | undefined, teamAsked: string | undefined): string | null {
  if (!/\bducks?\b|\bout (?:for|on) (?:zero|nought|0|nothing)\b/.test(q) || /\b(before|after|since|until|average|most|diamond|silver)\b/.test(q)) return null;
  if (teamAsked && !one) return `${teamAsked} have not batted yet in this match.`;
  const golden = /\bgolden\b/.test(q);
  const out = (one ? [one] : f.innings).flatMap((i) => i.batting).filter((b) => b.status === 'out' && b.runs === 0 && (!golden || b.balls === 1));
  const kind = golden ? 'golden duck' : 'duck';
  const where = one ? ` for ${one.team}` : ' in this match';
  return out.length ? `There ${out.length === 1 ? 'has' : 'have'} been ${n(out.length, kind)}${where}: ${list(out.map((b) => b.name))}.` : `There have been no ${kind}s${where}.`;
}
