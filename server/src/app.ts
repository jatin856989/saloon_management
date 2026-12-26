import { randomUUID } from 'node:crypto';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import * as Sentry from '@sentry/node';
import Fastify from 'fastify';
import { loadSession } from './ctx';
import { sys } from './db';
import { env, isProd } from './env';
import { HttpError } from './http';
import { redis } from './kv';
import { metrics } from './metrics';
import { adminRoutes } from './routes-admin';
import { authRoutes } from './routes-auth';
import { customerRoutes } from './routes-customer';
import { ownerRoutes } from './routes-owner';
import { pageRoutes } from './routes-pages';
import { webhookRoutes } from './routes-webhooks';

export async function buildApp() {
  const app = Fastify({
    trustProxy: isProd, // nginx on the host overwrites X-Forwarded-For
    bodyLimit: 256 * 1024,
    requestTimeout: 30_000,
    genReqId: (req) => (typeof req.headers['x-request-id'] === 'string' && /^[\w-]{8,64}$/.test(req.headers['x-request-id']) ? req.headers['x-request-id'] : randomUUID()),
    logger: env.NODE_ENV === 'test' ? false : { level: 'info', base: { service: 'app', release: env.RELEASE }, redact: ['req.headers.cookie', 'req.headers.authorization'] },
  });
  app.decorateRequest('user', null);
  app.decorateRequest('mfaPending', false);
  app.decorateRequest('tokenHash', null);

  await app.register(helmet, {
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }, // Razorpay opens bank pages
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://checkout.razorpay.com'], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:', 'https://*.razorpay.com'],
      connectSrc: ["'self'", 'https://*.razorpay.com'], frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com'], fontSrc: ["'self'"], objectSrc: ["'none'"], baseUri: ["'self'"], frameAncestors: ["'none'"],
      upgradeInsecureRequests: isProd ? [] : null,
    } },
  });
  await app.register(compress, { threshold: 1024, encodings: ['br', 'gzip'] });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
  await app.register(rateLimit, { global: true, max: env.NODE_ENV === 'test' ? 100000 : 300, timeWindow: '1 minute', redis: redis ?? undefined, skipOnError: true, nameSpace: 'rl:',
    allowList: (req) => ['/healthz', '/readyz', '/metrics'].includes(req.url) || req.url.startsWith('/assets/') || req.url.startsWith('/media/'),
    errorResponseBuilder: (_r, c) => new HttpError(429, `Too many tries. Wait ${c.after} and try again.`) });
  metrics(app);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (!req.url.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    if (req.url.startsWith('/api/webhooks/')) return;
    // Other sites cannot add this header, so they cannot act with a visitor's cookie.
    if (req.method !== 'GET' && req.headers['x-app'] !== '1') throw new HttpError(403, 'Request blocked');
    await loadSession(req);
  });
  app.setErrorHandler((err: any, req, reply) => {
    const status = err instanceof HttpError ? err.status : (err.statusCode ?? 500);
    if (status >= 500) {
      req.log.error({ err }, 'request failed');
      if (!(err instanceof HttpError)) Sentry.captureException(err);
    }
    const known = err instanceof HttpError || status < 500;
    const message = err.code === 'FST_REQ_FILE_TOO_LARGE' ? 'This photo is over 8 MB' : known ? err.message : 'Something went wrong on our side. Please try again.';
    return reply.code(status).send({ error: message, fields: err.fields, requestId: status >= 500 ? req.id : undefined });
  });

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async (_req, reply) => {
    try {
      await sys`select 1`;
      return { ok: true, redis: redis ? redis.status === 'ready' : null, release: env.RELEASE };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });
  await app.register(authRoutes);
  await app.register(customerRoutes);
  await app.register(ownerRoutes);
  await app.register(adminRoutes);
  await app.register(webhookRoutes);
  await pageRoutes(app);
  return app;
}
