import type { FastifyInstance } from 'fastify';
import { collectDefaultMetrics, Histogram, register } from 'prom-client';
import { redis } from './kv';

collectDefaultMetrics();
const http = new Histogram({ name: 'http_request_seconds', help: 'Request time', labelNames: ['method', 'route', 'status'], buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] });
let samples: number[] = [];
let recent: number[] = [];

export function metrics(app: FastifyInstance) {
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url ?? 'unknown';
    if (route === '/healthz' || route === '/readyz') return;
    http.observe({ method: req.method, route, status: reply.statusCode }, reply.elapsedTime / 1000);
    if (route.startsWith('/api')) samples.push(Math.round(reply.elapsedTime));
  });
  // Every server adds its timings to one shared list, so p95 covers all of them.
  const t = setInterval(() => {
    if (!samples.length) return;
    const batch = samples.slice(-500);
    samples = [];
    if (redis) redis.multi().lpush('latency', ...batch).ltrim('latency', 0, 1999).exec().catch(() => {});
    else recent = [...batch, ...recent].slice(0, 2000);
  }, 5000);
  app.addHook('onClose', async () => clearInterval(t));
  app.get('/metrics', async (_req, reply) => reply.header('content-type', register.contentType).send(await register.metrics()));
}
export async function latency() {
  const all = (redis ? (await redis.lrange('latency', 0, -1).catch(() => [])).map(Number) : [...recent, ...samples]).sort((a, b) => a - b);
  const at = (p: number) => (all.length ? all[Math.min(all.length - 1, Math.floor(all.length * p))]! : null);
  return { requests: all.length, p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}
