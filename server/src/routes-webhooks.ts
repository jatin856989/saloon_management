import type { FastifyInstance } from 'fastify';
import { idParam } from './ctx';
import { sys } from './db';
import { env } from './env';
import { HttpError } from './http';
import { enqueue } from './jobs';
import { markPaid } from './routes-customer';
import { secretsOf } from './salon';
import { decrypt, hmacMatches, sha256 } from './security';

/** Signatures cover the exact bytes sent, so bodies stay raw here until they are checked. */
export async function webhookRoutes(app: FastifyInstance) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_req, body, done) => done(null, body));

  app.get('/api/webhooks/whatsapp', async (req, reply) => {
    const q = req.query as Record<string, string>;
    if (env.WA_VERIFY_TOKEN && q['hub.mode'] === 'subscribe' && q['hub.verify_token'] === env.WA_VERIFY_TOKEN) return reply.type('text/plain').send(q['hub.challenge']);
    throw new HttpError(403, 'Wrong verify token');
  });
  app.post('/api/webhooks/whatsapp', async (req) => {
    const raw = req.body as Buffer;
    const sig = String(req.headers['x-hub-signature-256'] ?? '').replace('sha256=', '');
    if (!Buffer.isBuffer(raw) || !hmacMatches(env.WA_APP_SECRET, raw, sig)) throw new HttpError(401, 'Bad signature');
    const body = JSON.parse(raw.toString('utf8')) as { entry?: { changes?: { field: string; value: object }[] }[] };
    // Answer Meta at once; the worker does the rest.
    for (const e of body.entry ?? []) for (const c of e.changes ?? [])
      if (c.field === 'messages') await enqueue(sys, 'wa_inbound', { value: c.value }, { dedupe: `in:${sha256(JSON.stringify(c.value))}` });
    return { ok: true };
  });

  app.post('/api/webhooks/razorpay/:salonId', async (req) => {
    const salonId = idParam(req, 'salonId');
    const raw = req.body as Buffer;
    const s = await secretsOf(salonId);
    if (!s.rzpHook || !Buffer.isBuffer(raw) || !hmacMatches(decrypt(s.rzpHook), raw, String(req.headers['x-razorpay-signature'] ?? ''))) throw new HttpError(401, 'Bad signature');
    const b = JSON.parse(raw.toString('utf8')) as { event: string; payload?: { payment?: { entity?: { id: string; order_id?: string; amount: number } } } };
    const p = b.payload?.payment?.entity;
    if (b.event === 'payment.captured' && p?.order_id) await markPaid(salonId, p.order_id, p.id, p.amount);
    if (b.event === 'payment.failed' && p?.order_id) await sys`update payments set status = 'failed' where provider_order_id = ${p.order_id} and salon_id = ${salonId} and status = 'created'`;
    return { ok: true };
  });
}
