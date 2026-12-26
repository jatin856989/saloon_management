import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import { boot } from './kit';

let k: Awaited<ReturnType<typeof boot>>;
before(async () => { k = await boot(); });
after(() => k.close());

const hook = (value: object, secret = 'wa-secret') => {
  const raw = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value }] }] });
  return k.app.inject({ method: 'POST', url: '/api/webhooks/whatsapp', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }, payload: raw });
};
const msg = (id: string, text: string, from = '919900011122') => ({ metadata: { phone_number_id: '1234567890' }, contacts: [{ wa_id: from, profile: { name: 'Kiran' } }], messages: [{ id, from, type: 'text', text: { body: text } }] });

test('Meta verifies the webhook only with our token', async () => {
  const url = (t: string) => `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=42`;
  assert.equal((await k.app.inject(url('verify-me'))).body, '42');
  assert.equal((await k.app.inject(url('nope'))).statusCode, 403);
});

test('connected salon: message in, lead made, auto-reply out, statuses tracked, STOP respected', async () => {
  const s = await k.salon();
  const sent: any[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_u: string, init: any) => {
    if (init?.method !== 'POST') return Response.json({ display_phone_number: '+91 1' });
    sent.push(JSON.parse(init.body));
    return Response.json({ messages: [{ id: `wamid.${sent.length}` }] });
  }) as never;
  try {
    assert.equal((await s.owner.put(`${s.o}/connect/whatsapp`, { phoneNumberId: '1234567890', token: 'T'.repeat(40) })).status, 200);
    const [sec] = await k.sys`select wa_token from salon_secrets where salon_id = ${s.id}`;
    assert.ok(!sec!.wa_token.includes('TTTT'), 'token is encrypted');
    assert.equal((await hook(msg('m1', 'What is the price?'), 'bad')).statusCode, 401);
    await hook(msg('m1', 'What is the price?'));
    await hook(msg('m1', 'What is the price?')); // redelivery
    await k.drain();
    assert.equal(sent.length, 1);
    assert.match(sent[0].text.body, /service menu/);
    const leads = (await s.owner.get(`${s.o}/leads`)).body;
    assert.equal(leads.items.length, 1);
    assert.equal(leads.items[0].source, 'whatsapp');
    await hook({ metadata: { phone_number_id: '1234567890' }, statuses: [{ id: 'wamid.1', status: 'read' }] });
    await k.drain();
    await hook({ metadata: { phone_number_id: '1234567890' }, statuses: [{ id: 'wamid.1', status: 'delivered' }] });
    await k.drain();
    const conv = (await s.owner.get(`${s.o}/inbox`)).body.items[0];
    const thread = (await s.owner.get(`${s.o}/inbox/${conv.id}`)).body;
    assert.equal(thread.messages[1].status, 'read', 'a late "delivered" does not undo "read"');
    // A person replies: delivered, and the bot goes quiet.
    await s.owner.post(`${s.o}/messages`, { phone: conv.phone, body: 'Hello from Olga' });
    await k.drain();
    assert.equal(sent.at(-1).text.body, 'Hello from Olga');
    await hook(msg('m2', 'price again?'));
    await k.drain();
    assert.equal(sent.length, 2);
    await hook(msg('m3', 'STOP'));
    await k.drain();
    assert.equal((await s.owner.get(`${s.o}/leads`)).body.items[0].stage, 'lost');
    // Outside 24 hours free text is not allowed; a template is.
    await k.sys`update wa_conversations set last_inbound_at = now() - interval '2 days'`;
    const { sendWhatsApp } = await import('../src/messaging');
    const { salonById } = await import('../src/salon');
    const salon = await salonById(s.id);
    const plain = await sendWhatsApp(k.sys, salon, { phone: conv.phone, body: 'x', kind: 'chat' });
    await sendWhatsApp(k.sys, salon, { phone: conv.phone, body: 'x', kind: 'chat', template: 'booking_ok:hi', params: ['Kiran'] });
    await k.drain();
    assert.equal((await k.sys`select status from wa_messages where id = ${plain!.id}`)[0]!.status, 'failed');
    assert.deepEqual([sent.at(-1).type, sent.at(-1).template.language.code], ['template', 'hi']);
  } finally { globalThis.fetch = real; }
});

test('not connected: confirmations wait for the owner to send by hand', async () => {
  const s = await k.salon();
  const c = await k.user();
  await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('10:00') });
  await k.drain();
  const box = (await s.owner.get(`${s.o}/outbox`)).body.items;
  assert.equal(box.length, 1);
  assert.match(box[0].body, /^Hi Asha, your booking at Glow Studio is confirmed: Haircut on .* at 10:00 am with Neha/);
  await s.owner.post(`${s.o}/outbox/${box[0].id}`, { status: 'sent' });
  assert.equal((await s.owner.get(`${s.o}/outbox`)).body.items.length, 0);
  assert.equal((await s.owner.get('/api/notifications')).body.items[0].title, 'New booking');
  assert.match((await c.get(`/api/notifications?slug=${s.slug}`)).body.items[0].title, /confirmed/);
  const [r] = await k.sys`select run_at from jobs where kind = 'reminder' and payload->>'salonId' = ${s.id}`;
  assert.equal(r!.run_at.toISOString(), k.t('08:00'), 'reminder two hours before');
});

test('enquiry form makes one lead; birthday wish goes out once a year', async () => {
  const s = await k.salon();
  const anyone = new k.Client();
  for (let i = 0; i < 2; i++) assert.equal((await anyone.post(`${s.s}/enquiry`, { name: 'Lata', phone: '9822200000', interest: 'Bridal makeup' })).status, 200);
  assert.equal((await s.owner.get(`${s.o}/leads`)).body.items.length, 1);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  await s.owner.post(`${s.o}/customers`, { name: 'Birthday Girl', phone: '9822200001', birthday: `1995${today.slice(4)}` });
  const { runScheduled, quietUntil } = await import('../src/worker');
  await runScheduled();
  await runScheduled();
  assert.equal((await k.sys`select 1 from jobs where dedupe_key like 'birthday:%' and payload->>'salonId' = ${s.id}`).length, 1);
  const { salonById } = await import('../src/salon');
  const salon = await salonById(s.id);
  assert.equal(quietUntil(salon, new Date('2026-05-01T22:00:00+05:30'))!.toISOString(), new Date('2026-05-02T09:00:00+05:30').toISOString());
  assert.equal(quietUntil(salon, new Date('2026-05-01T12:00:00+05:30')), null);
});

test('merging a walk-in with the app sign-up keeps history', async () => {
  const s = await k.salon();
  const u = await k.user('Tara');
  const w = (await s.owner.post(`${s.o}/customers`, { name: 'Tara walk-in', phone: u.phone, notes: 'Allergic to ammonia' })).body;
  const mine = (await u.get(`${s.s}/me`)).body;
  assert.notEqual(mine.id, w.id, 'an unverified number does not open the old record');
  assert.equal((await s.owner.post(`${s.o}/customers/${mine.id}/merge`, { from: w.id })).status, 200);
  assert.match((await s.owner.get(`${s.o}/customers/${mine.id}`)).body.notes, /ammonia/);
});
