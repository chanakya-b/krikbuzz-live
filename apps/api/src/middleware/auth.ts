import type { User } from '@prisma/client';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Context } from '../context';
import { HttpError } from './errors';

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export const signToken = (userId: string, secret: string) =>
  jwt.sign({}, secret, { subject: userId, expiresIn: '7d', algorithm: 'HS256' });

/** The role is read from the database, so a stale or edited token cannot carry privileges. */
async function resolveUser(ctx: Context, req: Request): Promise<User | null> {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return null;
  let sub: string | undefined;
  try {
    sub = (jwt.verify(token, ctx.env.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload).sub;
  } catch {
    throw new HttpError(401, 'INVALID_TOKEN', 'Your session is invalid or has expired. Log in again.');
  }
  const user = sub ? await ctx.prisma.user.findUnique({ where: { id: sub } }) : null;
  if (!user) throw new HttpError(401, 'INVALID_TOKEN', 'Your session is invalid or has expired. Log in again.');
  return user;
}

export const requireAuth = (ctx: Context): RequestHandler => async (req: Request, _res: Response, next: NextFunction) => {
  const user = await resolveUser(ctx, req);
  if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Log in to continue.');
  req.user = user;
  next();
};

export const requireRole = (role: User['role']): RequestHandler => (req, _res, next) => {
  if (req.user?.role !== role) throw new HttpError(403, 'FORBIDDEN', 'You do not have permission to do that.');
  next();
};
