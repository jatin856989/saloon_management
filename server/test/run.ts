/** Starts one throwaway PostgreSQL, then runs the test files in parallel, each in its own database. */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

(async () => {
  const port = await new Promise<number>((r) => { const s = createServer().listen(0, () => { const p = (s.address() as any).port; s.close(() => r(p)); }); });
  const dir = mkdtempSync(join(tmpdir(), 'salon-pg-'));
  const pg = new EmbeddedPostgres({ databaseDir: dir, port, user: 'postgres', password: 'pw', persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'fsync=off', '-c', 'max_connections=200'], onLog: () => {}, onError: () => {} });
  let code = 1;
  try {
    await pg.initialise();
    await pg.start();
    const only = process.argv.slice(2);
    const files = readdirSync(__dirname).filter((f) => f.endsWith('.test.ts') && (!only.length || only.some((o) => f.includes(o)))).map((f) => join(__dirname, f));
    code = await new Promise<number>((r) => spawn(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=4', '--test-reporter=spec', ...files], { stdio: 'inherit', env: { ...process.env, TEST_PG: `localhost:${port}` } }).on('exit', (c) => r(c ?? 1)));
  } finally {
    await pg.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  process.exit(code);
})();
