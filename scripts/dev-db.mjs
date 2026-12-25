// Runs a real PostgreSQL inside the project (.data/), so nothing is installed system-wide.
import { existsSync } from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const databaseDir = path.resolve('.data/postgres');
const port = Number(process.env.DEV_DB_PORT ?? 5433);
const pg = new EmbeddedPostgres({
  databaseDir, port, user: 'postgres', password: 'postgres', persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {}, onError: (e) => e && console.error(String(e)),
});
if (!existsSync(path.join(databaseDir, 'PG_VERSION'))) await pg.initialise();
await pg.start();
for (const db of ['krikbuzz', 'krikbuzz_test']) await pg.createDatabase(db).catch(() => {});
console.log(`PostgreSQL ready on localhost:${port} (databases: krikbuzz, krikbuzz_test). Ctrl+C to stop.`);
const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
