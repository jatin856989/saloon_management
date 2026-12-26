import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { boot } from './kit';

let k: Awaited<ReturnType<typeof boot>>;
before(async () => { k = await boot(); });
after(() => k.close());

test('slots shrink around a booking and respect time off', async () => {
  const s = await k.salon();
  const c = await k.user();
  const url = `${s.s}/slots?date=${k.tomorrow}&services=${s.service.id}`;
  assert.ok((await c.get(url)).body.some((x: any) => x.time === '11:00'));
  assert.equal((await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('11:00') })).status, 201);
  const times = (await c.get(url)).body.map((x: any) => x.time);
  assert.ok(times.includes('10:00') && times.includes('12:00'));
  for (const x of ['10:15', '11:00', '11:45']) assert.ok(!times.includes(x), x);
  await s.owner.post(`${s.o}/staff/${s.stylist.id}/time-off`, { from: k.tomorrow, to: k.tomorrow });
  assert.deepEqual((await c.get(url)).body, []);
});

test('ten people racing for one slot: exactly one wins', async () => {
  const s = await k.salon();
  const people = await Promise.all(Array.from({ length: 10 }, (_, i) => k.user(`Racer ${i}`)));
  const r = await Promise.all(people.map((p) => p.post(`${s.s}/bookings`, { serviceIds: [s.service.id], staffId: s.stylist.id, startsAt: k.t('15:00') })));
  assert.equal(r.filter((x) => x.status === 201).length, 1);
  assert.equal(r.filter((x) => x.status === 409).length, 9);
});

test('the same idempotency key books once', async () => {
  const s = await k.salon();
  const c = await k.user();
  const body = { serviceIds: [s.service.id], startsAt: k.t('09:00') };
  const a = await c.post(`${s.s}/bookings`, body, 'same-key-123');
  const b = await c.post(`${s.s}/bookings`, body, 'same-key-123');
  assert.equal(a.body.id, b.body.id);
  assert.equal((await c.post(`${s.s}/bookings`, { ...body, note: 'x' }, 'same-key-123')).status, 422);
  assert.equal((await c.get(`${s.s}/bookings`)).body.items.length, 1);
});

test('cancel, undo, and move', async () => {
  const s = await k.salon();
  const c = await k.user();
  const { id } = (await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('12:00') })).body;
  assert.equal((await c.post(`${s.s}/bookings/${id}/cancel`)).body.status, 'cancelled');
  assert.equal((await c.post(`${s.s}/bookings/${id}/restore`)).body.status, 'confirmed');
  assert.equal((await c.post(`${s.s}/bookings/${id}/move`, { startsAt: k.t('12:30') })).status, 200, 'may overlap its own old time');
  await s.owner.post(`${s.o}/appointments/${id}/status`, { status: 'cancelled' });
  assert.equal((await c.post(`${s.s}/bookings/${id}/restore`)).status, 400, 'a salon cancellation is final for the customer');
});

test('late changes are refused after the cut-off', async () => {
  const s = await k.salon();
  const c = await k.user();
  const { id } = (await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('12:00') })).body;
  await s.owner.put(`${s.o}/settings`, { booking: { slotMin: 15, leadMin: 0, maxDays: 30, cancelHours: 168, autoConfirm: true } });
  assert.equal((await c.post(`${s.s}/bookings/${id}/cancel`)).status, 400);
});

test('manual approval: undoing a cancellation does not approve the booking', async () => {
  const s = await k.salon();
  const c = await k.user();
  await s.owner.put(`${s.o}/settings`, { booking: { slotMin: 15, leadMin: 0, maxDays: 30, cancelHours: 0, autoConfirm: false } });
  const b = (await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('12:00') })).body;
  assert.equal(b.status, 'pending');
  await c.post(`${s.s}/bookings/${b.id}/cancel`);
  assert.equal((await c.post(`${s.s}/bookings/${b.id}/restore`)).body.status, 'pending');
});

test('only a finished visit can be reviewed', async () => {
  const s = await k.salon();
  const c = await k.user();
  const { id } = (await c.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('12:00') })).body;
  assert.equal((await c.post(`${s.s}/bookings/${id}/review`, { rating: 5 })).status, 400);
  await s.owner.post(`${s.o}/appointments/${id}/status`, { status: 'completed' });
  assert.equal((await c.post(`${s.s}/bookings/${id}/review`, { rating: 5, comment: 'Lovely' })).status, 200);
  assert.equal((await c.get(s.s)).body.score.avg, 5);
});
