import { Prisma } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { logger } from '../config/logger';

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}
export const notFound = (what: string) => new HttpError(404, 'NOT_FOUND', `${what} not found.`);

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[i.path.join('.') || 'body'] ??= i.message;
  const [name, message] = Object.entries(fields)[0]!;
  throw new HttpError(400, 'VALIDATION_ERROR', `${name}: ${message}`, fields);
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let e: HttpError;
  const parserStatus = (err as { type?: string; status?: number })?.type ? (err as { status?: number }).status : undefined;
  if (err instanceof HttpError) e = err;
  else if (parserStatus && parserStatus < 500) e = new HttpError(parserStatus, 'BAD_REQUEST', 'The request body could not be read.');
  else {
    const db = err instanceof Prisma.PrismaClientInitializationError;
    logger.error({ err, method: req.method, path: req.path }, 'Unhandled request error');
    e = db
      ? new HttpError(503, 'DATABASE_UNAVAILABLE', 'The service is temporarily unavailable. Try again shortly.')
      : new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Try again shortly.');
  }
  res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.fields && { fields: e.fields }) } });
}
