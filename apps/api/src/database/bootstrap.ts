import type { Prisma, PrismaClient } from '@prisma/client';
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

export async function ensureAdmin(prisma: PrismaClient, env: Env) {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    logger.info('No admin seeded: ADMIN_EMAIL or ADMIN_PASSWORD is not set');
    return;
  }
  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing?.role === 'admin' && (await bcrypt.compare(env.ADMIN_PASSWORD, existing.passwordHash))) return;
  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);
  await prisma.user.upsert({
    where: { email },
    create: { email, name: 'Match Admin', passwordHash, role: 'admin' },
    update: { passwordHash, role: 'admin' },
  });
  logger.info('Admin account ready');
}
