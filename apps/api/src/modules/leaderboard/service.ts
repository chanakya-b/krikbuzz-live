import type { PrismaClient } from '@prisma/client';
import type { LeaderboardRow } from '@krikbuzz/shared';

/** One match's table. Ranked by points, then exact predictions. Fans equal on both share a rank (1, 1, 3). */
export function leaderboard(prisma: PrismaClient, matchId: string, cycle: number): Promise<LeaderboardRow[]> {
  return prisma.$queryRaw<LeaderboardRow[]>`
    WITH totals AS (
      SELECT "userId",
             COALESCE(SUM("pointsAwarded"), 0)::int AS points,
             (COUNT(*) FILTER (WHERE "pointsAwarded" = 10))::int AS correct,
             (COUNT(*) FILTER (WHERE status = 'settled'))::int AS settled,
             COALESCE((ARRAY_AGG("pointsAwarded" ORDER BY "updatedAt" DESC) FILTER (WHERE status = 'settled'))[1:5], '{}') AS recent
      FROM "Prediction" WHERE "matchId" = ${matchId} AND cycle = ${cycle} GROUP BY "userId"
    )
    SELECT (RANK() OVER (ORDER BY points DESC, correct DESC))::int AS rank,
           u.id AS "userId", u.name, points, correct, settled, recent
    FROM totals JOIN "User" u ON u.id = totals."userId"
    ORDER BY rank, u.name, u.id LIMIT 100`;
}
