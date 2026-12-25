import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../config/env';
import { ensureAdmin, ensureDemoMatch } from './bootstrap';

const prisma = new PrismaClient();
await ensureDemoMatch(prisma);
await ensureAdmin(prisma, loadEnv());
await prisma.$disconnect();
console.log('Seed complete: demo match and admin account are ready.');
