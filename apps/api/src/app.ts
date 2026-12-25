import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Context } from './context';
import { errorHandler, notFound } from './middleware/errors';
import { authRoutes } from './modules/auth/routes';
import { chatRoutes } from './modules/chat/routes';
import { matchRoutes } from './modules/matches/routes';
import { predictionRoutes } from './modules/predictions/routes';

export function createApp(ctx: Context) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: ctx.env.FRONTEND_URL.split(',').map((s) => s.trim().replace(/\/$/, '')), exposedHeaders: ['Retry-After'], maxAge: 86_400 }));
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/matches/:id/predictions', predictionRoutes(ctx));
  app.use('/api/matches/:id/chat', chatRoutes(ctx));
  app.use('/api/matches', matchRoutes(ctx));
  app.use((_req, _res, next) => next(notFound('Endpoint')));
  app.use(errorHandler);
  return app;
}
