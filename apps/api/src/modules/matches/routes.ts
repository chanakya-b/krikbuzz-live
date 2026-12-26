import { askSchema, simulateSchema } from '@krikbuzz/shared';
import { Router } from 'express';
import type { Context } from '../../context';
import { requireAuth, requireRole } from '../../middleware/auth';
import { HttpError, parse } from '../../middleware/errors';
import { askMatch } from '../ai/ask';
import { matchFacts } from '../ai/facts';
import { toSummaryDto } from '../ai/summary';
import { leaderboard } from '../leaderboard/service';
import { history, resolveMatch } from './instances';
import { ballsSince, getMatch, squadsFor, toMatchDto } from './service';

export function matchRoutes(ctx: Context) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const matches = await ctx.prisma.match.findMany({ orderBy: { createdAt: 'asc' } });
    res.json({ matches: matches.map(toMatchDto) });
  });

  r.get('/:id', async (req, res) => {
    res.json({ match: (await resolveMatch(ctx.prisma, req.params.id)).view });
  });

  r.get('/:id/history', async (req, res) => {
    const { match } = await resolveMatch(ctx.prisma, req.params.id);
    res.json({ matches: await history(ctx.prisma, match, 20) });
  });

  r.get('/:id/balls', async (req, res) => {
    const raw = req.query.since;
    if (raw !== undefined && (typeof raw !== 'string' || !/^\d{1,9}$/.test(raw))) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'since must be a non-negative integer.', { since: 'Must be a non-negative integer' });
    }
    const { match, cycle } = await resolveMatch(ctx.prisma, req.params.id);
    // `demo` is one unbroken stream across matches, which is what lets a client catch up over a match change.
    const only = req.params.id === match.id ? undefined : cycle;
    res.json({ balls: await ballsSince(ctx.prisma, match.id, Number(raw ?? 0), undefined, only) });
  });

  r.get('/:id/leaderboard', async (req, res) => {
    const { match, cycle } = await resolveMatch(ctx.prisma, req.params.id);
    res.json({ leaderboard: await leaderboard(ctx.prisma, match.id, cycle) });
  });

  r.get('/:id/summaries', async (req, res) => {
    const { match, cycle } = await resolveMatch(ctx.prisma, req.params.id);
    const rows = await ctx.prisma.inningsSummary.findMany({ where: { matchId: match.id, cycle }, orderBy: { innings: 'desc' } });
    res.json({ summaries: rows.map(toSummaryDto) });
  });

  r.post('/:id/ask', async (req, res) => {
    const { question } = parse(askSchema, req.body);
    const limit = await ctx.limiters.ask.hit(req.ip ?? 'unknown');
    if (!limit.allowed) {
      res.setHeader('Retry-After', Math.ceil(limit.retryAfterMs / 1000));
      throw new HttpError(429, 'RATE_LIMITED', 'Too many questions at once. Try again in a minute.');
    }
    const { match, cycle, view } = await resolveMatch(ctx.prisma, req.params.id);
    const balls = await ballsSince(ctx.prisma, match.id, view.cycleStartSeq - 1, undefined, cycle);
    res.json(await askMatch(question, matchFacts(view, balls, squadsFor(match)), ctx.ai));
  });

  r.post('/:id/simulate', requireAuth(ctx), requireRole('admin'), async (req, res) => {
    const id = String(req.params.id);
    const { action, count, outcome } = parse(simulateSchema, req.body);
    const limit = await ctx.limiters.simulate.hit(req.user!.id);
    if (!limit.allowed) {
      res.setHeader('Retry-After', Math.ceil(limit.retryAfterMs / 1000));
      throw new HttpError(429, 'RATE_LIMITED', 'Too many simulation commands. Try again in a minute.');
    }
    await getMatch(ctx.prisma, id);
    ctx.logger.info({ matchId: id, action, count, outcome, admin: req.user!.id }, 'Simulation control');
    const seqs: number[] = [];
    if (action === 'start' || action === 'stop') {
      await ctx.prisma.match.update({ where: { id }, data: { simulator: action === 'start' ? 'running' : 'stopped' } });
      const match = toMatchDto(await getMatch(ctx.prisma, id));
      ctx.bus.publish({ type: 'match', match });
    } else if (action === 'reset') {
      await ctx.balls.reset(id);
    } else {
      for (let i = 0; i < count; i++) {
        seqs.push((await ctx.balls.bowl(id, { outcome })).seq);
      }
    }
    const match = toMatchDto(await getMatch(ctx.prisma, id));
    res.json({ action, simulator: match.simulator, seqs, match });
  });
  return r;
}
