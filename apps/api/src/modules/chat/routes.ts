import { chatSchema, type ChatDto } from '@krikbuzz/shared';
import { Router } from 'express';
import type { Context } from '../../context';
import { requireAuth } from '../../middleware/auth';
import { HttpError, parse } from '../../middleware/errors';
import { resolveMatch } from '../matches/instances';
import { moderate } from './moderation';

export function chatRoutes(ctx: Context) {
  const r = Router({ mergeParams: true });

  r.get<{ id: string }>('/', async (req, res) => {
    const { match, cycle } = await resolveMatch(ctx.prisma, req.params.id);
    const rows = await ctx.prisma.chatMessage.findMany({
      where: { matchId: match.id, cycle }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50, include: { user: { select: { name: true } } },
    });
    const messages: ChatDto[] = rows.reverse().map((m) => ({
      id: m.id, cycle: m.cycle, userId: m.userId, name: m.user.name, text: m.text, createdAt: m.createdAt.toISOString(),
    }));
    res.json({ messages });
  });

  r.post<{ id: string }>('/', requireAuth(ctx), async (req, res) => {
    const { text } = parse(chatSchema, req.body);
    // Moderation takes a moment. The message stays with the match it was written in, even if the next one starts meanwhile.
    const { match, cycle, current } = await resolveMatch(ctx.prisma, req.params.id);
    if (!current) throw new HttpError(409, 'MATCH_OVER', 'That match has finished, so its chat is closed. Join the chat for the new match.');
    const user = req.user!;
    // Counted before moderation, so rejected messages cannot be used to flood the model.
    const limit = await ctx.limiters.chat.hit(user.id);
    if (!limit.allowed) {
      const seconds = Math.ceil(limit.retryAfterMs / 1000);
      res.setHeader('Retry-After', seconds);
      throw new HttpError(429, 'RATE_LIMITED', `You are sending messages too quickly. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`);
    }
    const verdict = await moderate(text, ctx.ai);
    if (!verdict.allowed) {
      throw new HttpError(422, 'MESSAGE_REJECTED', 'This message breaks the chat rules, so it was not sent. Please rephrase it.');
    }
    const saved = await ctx.prisma.chatMessage.create({ data: { userId: user.id, matchId: match.id, cycle, text, moderationStatus: verdict.by } });
    const message: ChatDto = { id: saved.id, cycle, userId: user.id, name: user.name, text, createdAt: saved.createdAt.toISOString() };
    ctx.bus.publish({ type: 'chat', matchId: match.id, message });
    res.status(201).json({ message });
  });
  return r;
}
