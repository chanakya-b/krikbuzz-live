import type { BallDto, InningsCard, MatchDto } from '@krikbuzz/shared';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const teamOf = (m: MatchDto, c: InningsCard) => m.teams[c.battingSide];
export const surname = (name: string) => name.split(' ').at(-1)!;

/** The factual result of a ball, independent of any commentary. */
export function describe(b: BallDto): string {
  const runs: string[] = [];
  if (b.batterRuns === 4) runs.push('Four');
  else if (b.batterRuns === 6) runs.push('Six');
  else if (b.batterRuns > 0) runs.push(plural(b.batterRuns, 'run'));
  if (b.extraType === 'wide') runs.push(b.extras === 1 ? 'Wide' : `Wide, ${b.extras} runs`);
  if (b.extraType === 'no_ball') runs.unshift('No-ball');
  if (b.extraType === 'bye') runs.push(plural(b.extras, 'bye'));
  if (b.extraType === 'leg_bye') runs.push(plural(b.extras, 'leg-bye'));
  if (b.isWicket) runs.unshift(`Wicket, ${b.dismissedBatter} ${b.wicketType === 'run_out' ? 'run out' : b.wicketType}`);
  return runs.join(', ') || 'No run';
}
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
