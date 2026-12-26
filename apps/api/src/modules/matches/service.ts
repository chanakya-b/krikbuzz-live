import type { Ball, Commentary, Match, PrismaClient } from '@prisma/client';
import {
  currentCard, DEMO_SQUADS, formatOvers, requiredRunRate, runRate,
  type BallDto, type ExtraType, type MatchDto, type MatchState, type WicketType,
} from '@krikbuzz/shared';
import { notFound } from '../../middleware/errors';

export const squadsFor = (_match: Pick<Match, 'id'>) => DEMO_SQUADS;
export const stateOf = (m: Pick<Match, 'state'>) => m.state as unknown as MatchState;

export function toMatchDto(m: Match): MatchDto {
  const state = stateOf(m);
  const card = currentCard(state);
  const rrr = requiredRunRate(card);
  return {
    id: m.id, instanceId: `${m.id}-${m.cycle}`, title: m.title, teamA: m.teamA, teamB: m.teamB,
    teams: { A: { name: m.teamA, short: m.teamAShort }, B: { name: m.teamB, short: m.teamBShort } },
    status: m.status, format: m.format, venue: m.venue,
    currentInnings: m.currentInnings, cycle: m.cycle, cycleStartSeq: m.cycleStartSeq, lastSeq: m.lastSeq,
    simulator: m.simulator,
    score: {
      battingTeam: card.battingSide === 'A' ? m.teamA : m.teamB,
      runs: card.runs, wickets: card.wickets, overs: formatOvers(card.legalBalls),
      runRate: Number(runRate(card.runs, card.legalBalls).toFixed(2)),
      target: card.target,
      requiredRunRate: rrr === null ? null : Number(rrr.toFixed(2)),
    },
    state,
  };
}

export function toBallDto(b: Ball & { commentary?: Commentary | null }): BallDto {
  const { commentary, timestamp, extraType, wicketType, ...rest } = b;
  return {
    ...rest,
    extraType: extraType as ExtraType | null,
    wicketType: wicketType as WicketType | null,
    timestamp: timestamp.toISOString(),
    commentary: commentary ? { text: commentary.text, source: commentary.status === 'generated' ? 'ai' : 'fallback' } : null,
  };
}

export async function getMatch(prisma: PrismaClient, id: string): Promise<Match> {
  const m = await prisma.match.findUnique({ where: { id } });
  if (!m) throw notFound('Match');
  return m;
}

export async function ballsSince(prisma: PrismaClient, matchId: string, since: number, take?: number, cycle?: number): Promise<BallDto[]> {
  const rows = await prisma.ball.findMany({
    where: { matchId, seq: { gt: since }, cycle }, orderBy: { seq: 'asc' }, include: { commentary: true }, take,
  });
  return rows.map(toBallDto);
}
