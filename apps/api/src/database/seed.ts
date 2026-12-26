import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../config/env';
import { ensureAccounts, ensureDemoMatch } from './bootstrap';

const prisma = new PrismaClient();
await ensureDemoMatch(prisma);
await ensureAccounts(prisma, loadEnv());
await prisma.$disconnect();
console.log('Seed complete: demo match and accounts are ready.');
