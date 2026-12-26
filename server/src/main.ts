import * as Sentry from '@sentry/node';
import { buildApp } from './app';
import { closeDb } from './db';
import { env } from './env';
import { redis } from './kv';

if (env.SENTRY_DSN) Sentry.init({ dsn: env.SENTRY_DSN, release: env.RELEASE, environment: env.NODE_ENV });
(async () => {
  const app = await buildApp();
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  const stop = async () => {
    await app.close(); // finishes requests in progress first
    await closeDb();
    redis?.disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
