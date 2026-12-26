import { Prisma } from '@prisma/client';
import { overStatus, predictionSchema, type Bucket, type PredictionDto } from '@krikbuzz/shared';
import { Router } from 'express';
import type { Context } from '../../context';
import { requireAuth } from '../../middleware/auth';
import { HttpError, parse } from '../../middleware/errors';
import { resolveMatch } from '../matches/instances';
import { stateOf } from '../matches/service';
import { lockMatch } from '../scoring/ballService';

export function predictionRoutes(ctx: Context) {
  const r = Router({ mergeParams: true });
  r.use(requireAuth(ctx));

  r.post<{ id: string }>('/', async (req, res) => {
    const { innings, over, bucket } = parse(predictionSchema, req.body);
    const userId = req.user!.id;
    // `demo` means whichever match is live; `demo-12` only that one, so a late tap cannot land in the next match.
    const target = await resolveMatch(ctx.prisma, req.params.id);
    const matchId = target.match.id;
    const named = req.params.id !== matchId;
    const matchOver = () => new HttpError(409, 'MATCH_OVER', 'This match has finished. Predict the next one as soon as it starts.');
    if (!target.current) throw matchOver();
    try {
      const p = await ctx.prisma.$transaction(async (tx) => {
        // Shared lock: many fans can predict at once, but never while a ball is being recorded.
        const match = await lockMatch(tx, matchId, 'SHARE');
        if (named && match.cycle !== target.cycle) throw matchOver();
        const status = overStatus(stateOf(match), innings, over);
        if (status === 'match_over') throw matchOver();
        if (status !== 'open') throw new HttpError(409, 'PREDICTION_LOCKED', `Over ${over} has already begun, so predictions are locked.`);
        return tx.prediction.create({ data: { userId, matchId, cycle: match.cycle, innings, overNumber: over, bucket } });
      });
      const prediction: PredictionDto = { id: p.id, cycle: p.cycle, innings, over, bucket, status: p.status, points: null, actualRuns: null };
      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new HttpError(409, 'DUPLICATE_PREDICTION', `You have already predicted over ${over}.`);
      }
      throw err;
    }
  });

  r.get<{ id: string }>('/me', async (req, res) => {
    const { match, cycle } = await resolveMatch(ctx.prisma, req.params.id);
    const where = { matchId: match.id, cycle };
    const [mine, results] = await Promise.all([
      ctx.prisma.prediction.findMany({
        where: { ...where, userId: req.user!.id },
        orderBy: [{ innings: 'desc' }, { overNumber: 'desc' }], take: 40,
      }),
      ctx.prisma.overResult.findMany({ where }),
    ]);
    const runs = new Map(results.map((o) => [`${o.innings}:${o.overNumber}`, o.runs]));
    const predictions: PredictionDto[] = mine.map((p) => ({
      id: p.id, cycle: p.cycle, innings: p.innings, over: p.overNumber, bucket: p.bucket as Bucket,
      status: p.status, points: p.pointsAwarded, actualRuns: runs.get(`${p.innings}:${p.overNumber}`) ?? null,
    }));
    res.json({ predictions });
  });
  return r;
}
