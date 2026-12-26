// Production start: checks migrations and runs the API in one process, because every extra process slows a cold start.
import { migrate } from './migrate.mjs';

try {
  await migrate();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
await import('../apps/api/dist/server.js');
