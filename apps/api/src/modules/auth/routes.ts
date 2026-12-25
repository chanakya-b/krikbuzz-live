import { Prisma, type User } from '@prisma/client';
import { loginSchema, signupSchema, type AuthResponse, type UserDto } from '@krikbuzz/shared';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { logger } from '../../config/logger';
import type { Context } from '../../context';
import { requireAuth, signToken } from '../../middleware/auth';
import { HttpError, parse } from '../../middleware/errors';

const toDto = (u: User): UserDto => ({ id: u.id, name: u.name, email: u.email, role: u.role });
// Compared when the email is unknown, so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export function authRoutes(ctx: Context) {
  const r = Router();
  const respond = (u: User): AuthResponse => ({ token: signToken(u.id, ctx.env.JWT_SECRET), user: toDto(u) });

  r.post('/signup', async (req, res) => {
    // The schema drops unknown keys, so a client-supplied role is ignored.
    const { name, email, password } = parse(signupSchema, req.body);
    const passwordHash = await bcrypt.hash(password, 10);
    try {
      const user = await ctx.prisma.user.create({ data: { name, email, passwordHash } });
      res.status(201).json(respond(user));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists.', { email: 'Already registered' });
      }
      throw err;
    }
  });

  r.post('/login', async (req, res) => {
    const { email, password } = parse(loginSchema, req.body);
    const limit = await ctx.limiters.login.hit(`${req.ip}:${email}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', Math.ceil(limit.retryAfterMs / 1000));
      throw new HttpError(429, 'RATE_LIMITED', 'Too many login attempts. Wait a minute and try again.');
    }
    const user = await ctx.prisma.user.findUnique({ where: { email } });
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) {
      logger.warn({ ip: req.ip }, 'Failed login');
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    res.json(respond(user));
  });

  r.get('/me', requireAuth(ctx), (req, res) => {
    res.json({ user: toDto(req.user!) });
  });
  return r;
}
