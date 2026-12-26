import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Secret, TOTP } from 'otpauth';
import sharp from 'sharp';
import { boot } from './kit';

let k: Awaited<ReturnType<typeof boot>>;
before(async () => { k = await boot(); });
after(() => k.close());

test('one salon cannot see or change another, even with its ids', async () => {
  const a = await k.salon('Salon A'), b = await k.salon('Salon B');
  const c = (await b.owner.post(`${b.o}/customers`, { name: 'Private Person', phone: '9800000001' })).body;
  assert.equal((await a.owner.get(`${b.o}/customers`)).status, 404);
  assert.equal((await a.owner.get(`${a.o}/customers/${c.id}`)).status, 404);
  assert.equal((await a.owner.put(`${a.o}/services/${b.service.id}`, { category: 'x', name: 'Hacked', duration_min: 30, price: 1 })).status, 404);
  // Even a query with no filter at all stays inside one salon.
  const { tenant } = await import('../src/db');
  assert.equal((await tenant(a.id, (tx) => tx`select * from customers`)).length, 0);
  assert.equal((await tenant(a.id, (tx) => tx`select * from salons`)).length, 1);
  await assert.rejects(tenant(a.id, (tx) => tx`insert into customers (salon_id, name) values (${b.id}, 'x')`), /row-level security/);
  await assert.rejects(tenant(a.id, (tx) => tx`select * from users`), /permission denied/);
  await assert.rejects(tenant(a.id, (tx) => tx`update salons set status = 'active', plan = 'pro'`), /permission denied/);
});

test('roles: a stylist sees only their own day and no phone numbers', async () => {
  const s = await k.salon();
  const other = (await s.owner.post(`${s.o}/staff`, { name: 'Ravi', role: 'stylist', commission_pct: 0, bookable: true, phone: '9877700001' })).body;
  const link = (await s.owner.post(`${s.o}/staff/${other.id}/login`)).body.link as string;
  const ravi = new k.Client();
  assert.equal((await ravi.post('/api/auth/set-password', { token: link.split('#')[1], password: 'new-password-1' })).status, 200);
  assert.equal((await new k.Client().post('/api/auth/set-password', { token: link.split('#')[1], password: 'new-password-2' })).status, 400, 'link works once');
  const book = (staffId: string) => s.owner.post(`${s.o}/appointments`, { customer: { name: 'Walk In', phone: '9811100000' }, serviceIds: [s.service.id], staffId, startsAt: k.t('14:00') });
  await book(s.stylist.id);
  await book(other.id);
  const day = (await ravi.get(`${s.o}/appointments?from=${k.tomorrow}`)).body;
  assert.equal(day.items.length, 1);
  assert.equal(day.items[0].phone, '');
  for (const p of ['customers', 'invoices', 'reports?from=2026-01-01&to=2026-01-02', 'leads', 'staff']) assert.equal((await ravi.get(`${s.o}/${p}`)).status, 403, p);
  assert.equal((await ravi.get('/api/admin/salons')).status, 403);
  // Owner cannot get a password link for an account already in use.
  assert.equal((await s.owner.post(`${s.o}/staff/${other.id}/login`)).body.link, null);
});

test('a manager cannot make themselves owner', async () => {
  const s = await k.salon();
  const m = (await s.owner.post(`${s.o}/staff`, { name: 'Manu', role: 'manager', commission_pct: 0, bookable: false, phone: '9877700002' })).body;
  const c = new k.Client();
  await c.post('/api/auth/set-password', { token: (await s.owner.post(`${s.o}/staff/${m.id}/login`)).body.link.split('#')[1], password: 'new-password-1' });
  assert.equal((await c.put(`${s.o}/staff/${m.id}`, { name: 'Manu', role: 'owner', commission_pct: 0, bookable: false })).status, 403);
  assert.equal((await c.put(`${s.o}/connect/whatsapp`, { phoneNumberId: '12345678901', token: 'x'.repeat(30) })).status, 403);
});

test('two-step sign-in: password alone is not enough and a code works once', async () => {
  const u = await k.user();
  const { secret } = (await u.post('/api/account/2fa/setup')).body;
  const code = (step = 0) => new TOTP({ secret: Secret.fromBase32(secret) }).generate({ timestamp: Date.now() + step * 30000 });
  assert.equal((await u.post('/api/account/2fa/enable', { code: code() })).status, 200);
  const c = new k.Client();
  assert.equal((await c.post('/api/auth/login', { phone: u.phone, password: 'secret-pass-1' })).body.mfa, true);
  assert.equal((await c.get('/api/me')).body.user, null);
  assert.equal((await c.post('/api/auth/mfa', { code: code() })).status, 400, 'code already used');
  assert.equal((await c.post('/api/auth/mfa', { code: code(1) })).status, 200);
  assert.equal((await c.get('/api/me')).body.user.id, u.id);
});

test('requests from other sites, bad input and wrong passwords are refused', async () => {
  const u = await k.user();
  assert.equal((await u.req('POST', '/api/auth/logout', {}, { 'x-app': '' })).status, 403);
  assert.equal((await u.get("/api/s/x'%20or%201=1--")).status, 404);
  const c = new k.Client();
  for (let i = 0; i < 10; i++) assert.equal((await c.post('/api/auth/login', { phone: u.phone, password: 'nope' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { phone: u.phone, password: 'secret-pass-1' })).status, 429);
  const r = await c.post('/api/auth/register', { name: 'A', phone: '12', password: 'x' });
  assert.deepEqual(Object.keys(r.body.fields).sort(), ['name', 'password', 'phone']);
});

test('photos become WebP, other files are refused', async () => {
  const s = await k.salon();
  const send = (data: Buffer) => {
    const head = Buffer.from('--b\r\ncontent-disposition: form-data; name="file"; filename="a.png"\r\ncontent-type: image/png\r\n\r\n');
    return s.owner.req('POST', `${s.o}/media`, undefined, {}).then(() => k.app.inject({ method: 'POST', url: `${s.o}/media`, headers: { 'x-app': '1', cookie: s.owner.cookie, 'content-type': 'multipart/form-data; boundary=b' }, payload: Buffer.concat([head, data, Buffer.from('\r\n--b--\r\n')]) }));
  };
  const ok = await send(await sharp({ create: { width: 2000, height: 1000, channels: 3, background: 'red' } }).png().toBuffer());
  assert.equal(ok.statusCode, 201, ok.body);
  assert.equal(ok.json().width, 1280);
  const img = await k.app.inject(`/media/${ok.json().id}-s.webp`);
  assert.equal(img.headers['content-type'], 'image/webp');
  assert.equal((await sharp(img.rawPayload).metadata()).width, 400);
  assert.equal((await send(Buffer.from('<script>alert(1)</script>'))).statusCode, 400);
});

test('pages and icons of a salon, and a suspended salon disappears', async () => {
  const s = await k.salon('Rose & <b>Co</b>');
  const m = JSON.parse((await k.app.inject(`/s/${s.slug}/manifest.webmanifest`)).body);
  assert.equal(m.scope, `/s/${s.slug}/`);
  assert.equal((await k.app.inject(m.icons[0].src)).headers['content-type'], 'image/png');
  const page = await k.app.inject(`/s/${s.slug}/`);
  assert.ok(!page.body.includes('<b>Co'));
  const admin = await k.user('Admin');
  await k.sys`update users set is_admin = true where id = ${admin.id}`;
  assert.equal((await admin.patch(`/api/admin/salons/${s.id}`, { status: 'suspended' })).status, 200);
  assert.equal((await admin.get(s.s)).status, 404);
  assert.equal((await s.owner.get(s.o)).status, 403);
  assert.equal((await admin.patch(`/api/admin/salons/${s.id}`, { status: 'active', features: { booking: false }, website_url: 'https://rose.example' })).status, 200);
  assert.equal((await admin.get(s.s)).body.salon.website_url, 'https://rose.example');
  const c = await k.user();
  assert.equal((await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('10:00') })).status, 400, 'feature switched off');
});
