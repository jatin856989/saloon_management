/** Local demo: throwaway PostgreSQL, the real server on :4455 and one salon full of data. Stop with Ctrl+C. */
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import * as webpush from 'web-push';

(async () => {
  const port = await new Promise<number>((r) => { const s = createServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  const dir = mkdtempSync(join(tmpdir(), 'salon-demo-'));
  const pg = new EmbeddedPostgres({ databaseDir: dir, port, user: 'postgres', password: 'pw', persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
  await pg.initialise();
  await pg.start();
  try {
  const at = (u: string) => `postgres://${u}:pw@localhost:${port}/postgres`;
  const v = webpush.generateVAPIDKeys();
  Object.assign(process.env, { NODE_ENV: 'development', PORT: '4455', PUBLIC_URL: 'http://localhost:4455', DATABASE_APP_URL: at('salon_app'), DATABASE_SYS_URL: at('salon_sys'), ENCRYPTION_KEY: 'd'.repeat(40), VAPID_PUBLIC: v.publicKey, VAPID_PRIVATE: v.privateKey });
  await (await import('../src/migrate')).migrate(at('postgres'), at('salon_app'), at('salon_sys'));
  const { buildApp } = await import('../src/app');
  const { runDue } = await import('../src/worker');

  process.env.ALLOW_DEMO = '1';
  await (await import('../src/demo')).seedDemo('demo-pass-1');
  const app = await buildApp();
  await app.listen({ port: 4455, host: '127.0.0.1' });
  setInterval(() => void runDue(), 1000);
  console.log('READY http://localhost:4455/s/rose-ritual/  owner 9000000002, admin 9000000001, customer 9000000003, password demo-pass-1');
  const stop = async () => { await pg.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true }); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  } catch (e) { await pg.stop().catch(() => {}); throw e; } // never leave a database behind
})().catch((e) => { console.error(e); process.exit(1); });
