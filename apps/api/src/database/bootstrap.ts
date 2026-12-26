import type { Prisma, PrismaClient, Role } from '@prisma/client';
import { createMatch, DEMO_SQUADS } from '@krikbuzz/shared';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import type { Env } from '../config/env';
import { logger } from '../config/logger';
import { closeInstance, openInstance } from '../modules/matches/instances';
import { stateOf } from '../modules/matches/service';

export const DEMO_ID = 'demo';

/** Idempotent. An existing demo match keeps its state, so a restart resumes where it stopped. */
export async function ensureDemoMatch(prisma: PrismaClient) {
  const { A, B } = DEMO_SQUADS;
  await prisma.match.createMany({
    skipDuplicates: true,
    data: {
      id: DEMO_ID,
      title: `${A.name} vs ${B.name}`,
      teamA: A.name, teamB: B.name, teamAShort: A.short, teamBShort: B.short,
      status: 'live',
      format: 'T20',
      venue: 'Harbour Lights Stadium, Mumbai',
      state: createMatch(1, DEMO_SQUADS) as unknown as Prisma.InputJsonValue,
      seed: randomInt(1, 2 ** 31 - 1),
    },
  });
  // The demo is always live: a manual stop does not outlast a restart.
  const m = await prisma.match.update({ where: { id: DEMO_ID }, data: { simulator: 'running' } });
  await openInstance(prisma, m.id, m.cycle, m.cycleStartSeq);
  if (m.status === 'completed') await closeInstance(prisma, m, stateOf(m), m.lastSeq, m.lastBallAt ?? undefined);
}

async function ensureUser(prisma: PrismaClient, user: { email: string; name: string; password: string; role: Role }) {
  const { email, name, password, role } = user;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.role === role && (await bcrypt.compare(password, existing.passwordHash))) return;
  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.user.upsert({ where: { email }, create: { email, name, passwordHash, role }, update: { passwordHash, role } });
  logger.info({ role }, 'Seeded account ready');
}

/** Public logins for evaluators, separate from the owner's admin account. */
export const EVALUATORS = [
  { email: 'fan.test@krikbuzz.test', name: 'Test Fan', role: 'fan' },
  { email: 'admin.test@krikbuzz.test', name: 'Test Admin', role: 'admin' },
] as const;

export async function ensureAccounts(prisma: PrismaClient, env: Env) {
  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    await ensureUser(prisma, { email: env.ADMIN_EMAIL.trim().toLowerCase(), name: 'Match Admin', password: env.ADMIN_PASSWORD, role: 'admin' });
  } else logger.info('No admin seeded: ADMIN_EMAIL or ADMIN_PASSWORD is not set');
  if (env.EVALUATOR_PASSWORD) for (const e of EVALUATORS) await ensureUser(prisma, { ...e, password: env.EVALUATOR_PASSWORD });
}
