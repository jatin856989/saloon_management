import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import { boot } from './kit';

let k: Awaited<ReturnType<typeof boot>>;
before(async () => { k = await boot(); });
after(() => k.close());
const cust = async (s: any, name = 'Meera Shah', phone = '9811122233') => (await s.owner.post(`${s.o}/customers`, { name, phone })).body;

test('a full bill: coupon, GST, tip, split payment, stock, points, commission, then void', async () => {
  const s = await k.salon();
  const c = await cust(s);
  await s.owner.put(`${s.o}/settings`, { gst_pct: 18 });
  const p = (await s.owner.post(`${s.o}/products`, { name: 'Serum', price: 30000 })).body;
  await s.owner.post(`${s.o}/products/${p.id}/stock`, { qty: 5 });
  await s.owner.post(`${s.o}/coupons`, { code: 'glow10', kind: 'pct', value: 10 });
  const bill = { customerId: c.id, items: [{ kind: 'service', refId: s.service.id, qty: 1, staffId: s.stylist.id }, { kind: 'product', refId: p.id, qty: 2 }], couponCode: 'GLOW10', tip: 5000 };
  const q = (await s.owner.post(`${s.o}/quote`, bill)).body;
  // 500 + 600 = 1100, less 10% = 990, GST 178.20, tip 50
  assert.deepEqual([q.subtotal, q.discount, q.tax, q.total, q.pointsEarned], [110000, 11000, 17820, 121820, 49]);
  assert.equal((await s.owner.post(`${s.o}/invoices`, { ...bill, payments: [{ method: 'cash', amount: 100 }] })).status, 400);
  const inv = await s.owner.post(`${s.o}/invoices`, { ...bill, payments: [{ method: 'cash', amount: 21820 }, { method: 'upi', amount: 100000 }] });
  assert.equal(inv.status, 201);
  assert.equal(inv.body.number, 1);
  assert.equal((await s.owner.get(`${s.o}/products`)).body.items[0].stock, 3);
  const [item] = await k.sys`select commission from invoice_items where invoice_id = ${inv.body.id} and kind = 'service'`;
  assert.equal(item!.commission, 4500, '10% of 500 less the 10% discount');
  let full = (await s.owner.get(`${s.o}/customers/${c.id}`)).body;
  assert.deepEqual([full.points, full.visits, full.spent], [49, 1, 116820]);
  const rep = (await s.owner.get(`${s.o}/reports?from=${k.tomorrow.slice(0, 4)}-01-01&to=${k.tomorrow}`)).body;
  if (rep.bills !== undefined && rep.bills) assert.equal(rep.revenue, 121820);
  assert.equal((await s.owner.post(`${s.o}/invoices/${inv.body.id}/void`)).status, 200);
  assert.equal((await s.owner.post(`${s.o}/invoices/${inv.body.id}/void`)).status, 404, 'only once');
  full = (await s.owner.get(`${s.o}/customers/${c.id}`)).body;
  assert.deepEqual([full.points, full.visits, full.spent], [0, 0, 0]);
  assert.equal((await s.owner.get(`${s.o}/products`)).body.items[0].stock, 5);
});

test('membership discount applies on the next bill, and points cannot be spent twice at once', async () => {
  const s = await k.salon();
  const c = await cust(s);
  const plan = (await s.owner.post(`${s.o}/membership_plans`, { name: 'Gold', price: 200000, validity_days: 365, discount_pct: 20 })).body;
  await s.owner.post(`${s.o}/invoices`, { customerId: c.id, items: [{ kind: 'membership', refId: plan.id, qty: 1 }], payments: [{ method: 'card', amount: 200000 }] });
  const item = { kind: 'service', refId: s.service.id, qty: 1 };
  assert.equal((await s.owner.post(`${s.o}/quote`, { customerId: c.id, items: [item] })).body.total, 40000);
  assert.equal((await s.owner.get(`${s.o}/customers/${c.id}`)).body.points, 100);
  const spend = { customerId: c.id, items: [item], redeemPoints: 100, payments: [{ method: 'cash', amount: 30000 }] };
  const r = await Promise.all([s.owner.post(`${s.o}/invoices`, spend), s.owner.post(`${s.o}/invoices`, spend)]);
  assert.deepEqual(r.map((x) => x.status).sort(), [201, 400]);
});

test('online payment: real signature needed, webhook is safe to repeat, bill uses the prepayment', async () => {
  const s = await k.salon();
  const u = await k.user();
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string) => String(url).includes('?count') ? Response.json({ items: [] }) : Response.json({ id: 'order_1' })) as never;
  try {
    assert.equal((await s.owner.put(`${s.o}/connect/razorpay`, { keyId: 'rzp_test_abc', secret: 'super-secret-1', webhookSecret: 'hook-secret' })).status, 200);
    const b = (await u.post(`${s.s}/bookings`, { serviceIds: [s.service.id], startsAt: k.t('10:00') })).body;
    const o = (await u.post(`${s.s}/bookings/${b.id}/pay`)).body;
    assert.equal(o.amount, 50000);
    const v = (sig: string) => u.post(`${s.s}/pay/verify`, { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: sig });
    assert.equal((await v('f'.repeat(64))).status, 400);
    const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 50000 } } } });
    const hook = (secret: string) => k.app.inject({ method: 'POST', url: `/api/webhooks/razorpay/${s.id}`, headers: { 'content-type': 'application/json', 'x-razorpay-signature': createHmac('sha256', secret).update(raw).digest('hex') }, payload: raw });
    assert.equal((await hook('wrong')).statusCode, 401);
    assert.equal((await hook('hook-secret')).statusCode, 200);
    assert.equal((await hook('hook-secret')).statusCode, 200);
    assert.equal((await v(createHmac('sha256', 'super-secret-1').update('order_1|pay_1').digest('hex'))).status, 200);
    assert.equal((await k.sys`select 1 from payments where status = 'paid'and appointment_id = ${b.id}`).length, 1);
    const inv = await s.owner.post(`${s.o}/invoices`, { customerId: b.customer_id, appointmentId: b.id, items: [{ kind: 'service', refId: s.service.id, qty: 1 }], payments: [] });
    assert.equal(inv.status, 201, inv.text);
    const home = (await u.get(s.s)).text;
    assert.ok(!home.includes('super-secret') && !home.includes('hook-secret'));
  } finally { globalThis.fetch = real; }
});
