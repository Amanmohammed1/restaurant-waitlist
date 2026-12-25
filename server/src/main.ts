import { buildApp } from './app.ts';
import { config } from './config.ts';
import { adminKey } from './crypto.ts';
import { openDb } from './db.ts';
import { startJobs } from './jobs.ts';

// Asks the running app, because only one process may open the built-in database.
if (process.argv[2] === 'reset-password') {
  const res = await fetch(`http://127.0.0.1:${config.port}/api/admin/reset-password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${adminKey()}` },
    body: JSON.stringify({ email: process.argv[3] ?? '' }),
  }).catch(() => null);
  const answer: any = await res?.json();
  console.log(answer ? (answer.error ?? `New password: ${answer.password}`) : 'The app is not running. Start it first.');
  process.exit(res?.ok ? 0 : 1);
}

const db = await openDb();
const app = await buildApp(db);
const stopJobs = startJobs(db);
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`Ready on port ${config.port}, using ${config.databaseUrl ? 'Postgres' : `the built-in database in ${config.dataDir}/`}`);

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    stopJobs();
    await app.close();
    await db.close();
    process.exit(0);
  });
