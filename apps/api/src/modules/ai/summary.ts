import type { InningsSummary } from '@prisma/client';
import { economy, formatOvers, type InningsCard, type MatchDto, type SummaryDto } from '@krikbuzz/shared';
import type { Context } from '../../context';
import { extractJson, numbersAreGrounded } from './provider';

export const toSummaryDto = (s: InningsSummary): SummaryDto => ({
  cycle: s.cycle, innings: s.innings, overview: s.overview, highlights: s.highlights as string[],
  source: s.status === 'generated' ? 'ai' : 'fallback',
});

export function fallbackSummary(match: MatchDto, card: InningsCard) {
  const team = card.battingSide === 'A' ? match.teamA : match.teamB;
  const top = [...card.batting].sort((a, b) => b.runs - a.runs)[0]!;
  const bowler = [...card.bowling].sort((a, b) => b.wickets - a.wickets || economy(a) - economy(b))[0]!;
  const over = [...card.overs].sort((a, b) => b.runs - a.runs)[0]!;
  return {
    overview: `${team} made ${card.runs}/${card.wickets} in ${formatOvers(card.legalBalls)} overs.${match.state.result ? ` ${match.state.result}.` : ` The target is ${card.runs + 1}.`}`,
    highlights: [
      `${top.name} led the scoring with ${top.runs} off ${top.balls} balls.`,
      `${bowler.name} returned ${bowler.wickets}/${bowler.runs} from ${formatOvers(bowler.legalBalls)} overs.`,
      `Over ${over.over}, bowled by ${over.bowler}, was the most expensive at ${over.runs} runs.`,
    ],
  };
}

const SYSTEM = `Summarise one cricket innings using only the JSON facts. Do not invent or calculate figures.
Reply with JSON only: {"overview":"<one or two sentences>","highlights":["<highlight>","<highlight>","<highlight>"]}. Give exactly three highlights.`;

export class SummaryService {
  constructor(private ctx: Context) {}

  /** Runs in the background after an innings ends. */
  generate(match: MatchDto, innings: number) {
    this.run(match, innings).catch((err) => this.ctx.logger.error({ err: (err as Error).message }, 'Innings summary failed'));
  }

  private async run(match: MatchDto, innings: number) {
    const card = match.state.cards[innings - 1]!;
    const fallback = fallbackSummary(match, card);
    let out: { overview: string; highlights: string[] } = fallback;
    let status: 'generated' | 'fallback' = 'fallback';
    if (this.ctx.ai?.availableInBackground && this.ctx.hub.viewers() > 0) {
      const facts = JSON.stringify({ ...fallback, card, teams: match.teams, result: match.state.result });
      try {
        const p = extractJson(await this.ctx.ai.complete({ system: SYSTEM, user: facts, timeoutMs: 15_000, background: true })) as typeof out;
        const valid = typeof p.overview === 'string' && Array.isArray(p.highlights) && p.highlights.length === 3
          && p.highlights.every((h) => typeof h === 'string') && numbersAreGrounded([p.overview, ...p.highlights].join(' '), facts);
        if (valid) [out, status] = [p, 'generated'];
      } catch (err) {
        this.ctx.logger.warn({ err: (err as Error).message }, 'AI summary failed, using fallback');
      }
    }
    const key = { matchId: match.id, cycle: match.cycle, innings };
    const data = { overview: out.overview, highlights: out.highlights, status };
    const saved = await this.ctx.prisma.inningsSummary.upsert({
      where: { matchId_cycle_innings: key }, create: { ...key, ...data }, update: data,
    });
    this.ctx.bus.publish({ type: 'summary', matchId: match.id, summary: toSummaryDto(saved) });
  }
}
