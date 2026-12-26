import type { Match, MatchInstance, Prisma, PrismaClient } from '@prisma/client';
import { formatOvers, rebuildState, type MatchDto, type MatchState, type PastMatchDto } from '@krikbuzz/shared';
import { notFound } from '../../middleware/errors';
import { squadsFor, toBallDto, toMatchDto } from './service';

type Db = Prisma.TransactionClient | PrismaClient;
const asJson = (v: unknown) => v as Prisma.InputJsonValue;
export const instanceId = (matchId: string, number: number) => `${matchId}-${number}`;

export interface Resolved {
  /** The permanent match row. */
  match: Match;
  /** Number of the match asked for. Everything belonging to it carries this as `cycle`. */
  cycle: number;
  current: boolean;
  view: MatchDto;
}

/** Accepts the permanent id (`demo`, always the live match) or one particular match (`demo-12`). */
export async function resolveMatch(prisma: PrismaClient, id: string): Promise<Resolved> {
  const live = await prisma.match.findUnique({ where: { id } });
  if (live) return { match: live, cycle: live.cycle, current: true, view: toMatchDto(live) };
  const past = await prisma.matchInstance.findUnique({ where: { id }, include: { match: true } });
  if (!past) throw notFound('Match');
  const { match } = past;
  if (past.number === match.cycle) return { match, cycle: match.cycle, current: true, view: toMatchDto(match) };
  if (!past.state) throw notFound('Match');
  return { match, cycle: past.number, current: false, view: pastView(match, past) };
}

function pastView(match: Match, past: MatchInstance): MatchDto {
  const state = past.state as unknown as MatchState;
  return {
    ...toMatchDto({
      ...match, state: past.state, cycle: past.number, cycleStartSeq: past.startSeq, lastSeq: past.endSeq ?? past.startSeq,
      currentInnings: state.innings, status: 'completed', simulator: 'stopped',
    }),
    id: past.id,
  };
}

export async function openInstance(db: Db, matchId: string, number: number, startSeq: number, startedAt = new Date()) {
  const id = instanceId(matchId, number);
  await db.matchInstance.upsert({ where: { id }, create: { id, matchId, number, startSeq, startedAt }, update: {} });
}

/** Records the final state. A match that has already finished keeps its first result. */
export async function closeInstance(db: Db, match: Match, state: MatchState, endSeq: number, completedAt = new Date()) {
  const played = endSeq >= match.cycleStartSeq;
  await db.matchInstance.updateMany({
    where: { id: instanceId(match.id, match.cycle), status: 'live' },
    data: { status: 'completed', endSeq, completedAt, state: asJson(state), result: played ? (state.result ?? 'Match abandoned') : null },
  });
}

/** Newest first. */
export async function history(prisma: PrismaClient, match: Match, take: number): Promise<PastMatchDto[]> {
  const rows = await prisma.matchInstance.findMany({
    where: { matchId: match.id, number: { lt: match.cycle }, result: { not: null } }, orderBy: { number: 'desc' }, take,
  });
  return rows.map((r) => ({
    id: r.id, number: r.number, title: match.title, result: r.result!,
    innings: (r.state as unknown as MatchState).cards.filter((c) => c.legalBalls > 0 || c.runs > 0 || c.wickets > 0).map((c) => ({
      team: c.battingSide === 'A' ? match.teamA : match.teamB, runs: c.runs, wickets: c.wickets, overs: formatOvers(c.legalBalls),
    })),
    completedAt: r.completedAt?.toISOString() ?? null,
  }));
}

/** Gives matches played before histories existed a record, rebuilt from their stored balls. */
export async function backfillInstances(prisma: PrismaClient, matchId: string): Promise<number> {
  const match = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
  const known = new Set((await prisma.matchInstance.findMany({ where: { matchId }, select: { number: true } })).map((r) => r.number));
  const played = await prisma.ball.findMany({ where: { matchId, cycle: { lt: match.cycle } }, distinct: ['cycle'], select: { cycle: true }, orderBy: { cycle: 'asc' } });
  let added = 0;
  for (const { cycle } of played) {
    if (known.has(cycle)) continue;
    const balls = await prisma.ball.findMany({ where: { matchId, cycle }, orderBy: { seq: 'asc' } });
    const [first, last] = [balls[0]!, balls.at(-1)!];
    const state = rebuildState(cycle, balls.map(toBallDto), squadsFor(match));
    await prisma.matchInstance.createMany({
      skipDuplicates: true,
      data: {
        id: instanceId(matchId, cycle), matchId, number: cycle, status: 'completed', startSeq: first.seq, endSeq: last.seq,
        result: state.result ?? 'Match abandoned', state: asJson(state), startedAt: first.timestamp, completedAt: last.timestamp,
      },
    });
    added++;
  }
  return added;
}
