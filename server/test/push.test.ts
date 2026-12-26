import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import * as webpush from 'web-push';
import { boot } from './kit';

// Push is off without keys, so this file sets them before the app loads.
const v = webpush.generateVAPIDKeys();
Object.assign(process.env, { VAPID_PUBLIC: v.publicKey, VAPID_PRIVATE: v.privateKey, VAPID_SUBJECT: 'https://salon.test' });
let k: Awaited<ReturnType<typeof boot>>;
before(async () => { k = await boot(); });
after(() => k.close());

test('a new booking queues a device push; an unreachable phone is retried, not lost', async () => {
  const s = await k.salon();
  const c = await k.user();
  assert.equal((await c.get('/api/me')).body.vapid, v.publicKey);
  const ec = createECDH('prime256v1');
  ec.generateKeys();
  const keys = { p256dh: ec.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') };
  assert.equal((await s.owner.post('/api/push', { endpoint: 'https://evil.example/x', keys })).status, 400, 'only real push services');
  assert.equal((await s.owner.post('/api/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys })).status, 200);
  const d = webpush.generateRequestDetails({ endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys }, 'hello', { vapidDetails: { subject: 'https://salon.test', publicKey: v.publicKey, privateKey: v.privateKey } });
  assert.ok(d.body && String((d.headers as any).Authorization).startsWith('vapid'));
  await k.sys`update push_subscriptions set endpoint = 'https://127.0.0.1:1/x'`;
  await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('10:00') });
  await k.drain();
  const [job] = await k.sys`select * from jobs where kind = 'push' and payload->>'title' = 'New booking'`;
  assert.equal(job!.attempts, 1);
  assert.match(job!.last_error, /ECONNREFUSED/);
  assert.ok(job!.run_at > new Date() && !job!.failed_at);
});
