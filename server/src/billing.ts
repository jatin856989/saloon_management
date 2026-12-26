import type { Tx } from './db';
import { bad, notFound } from './http';
import { featureOn, type Salon } from './salon';
import { addDays, localDate } from './time';

export type LineInput = { kind: 'service' | 'product' | 'membership'; refId: string; qty: number; staffId?: string | null };
export type BillInput = {
  customerId: string; items: LineInput[]; couponCode?: string; discount?: number; redeemPoints?: number; tip?: number;
};
type Line = LineInput & { name: string; unitPrice: number; amount: number; plan?: any };

/** Works out a bill. All prices come from the database, never from the client. */
export async function quote(tx: Tx, salon: Salon, b: BillInput) {
  if (!b.items.length) throw bad('Add at least one item to the bill');
  const today = localDate(new Date(), salon.timezone);
  const [customer] = await tx`select * from customers where id = ${b.customerId}`;
  if (!customer) throw notFound('Customer');
  const lines: Line[] = [];
  const idsOf = (k: string) => b.items.filter((i) => i.kind === k).map((i) => i.refId);
  const load = async (k: string) => {
    const ids = idsOf(k);
    if (!ids.length) return [];
    if (k === 'service') return tx`select id, name, price from services where id in ${tx(ids)}`;
    if (k === 'product') return tx`select id, name, price, stock from products where id in ${tx(ids)}`;
    return tx`select * from membership_plans where id in ${tx(ids)} and archived_at is null`;
  };
  const found = new Map<string, any>();
  for (const k of ['service', 'product', 'membership']) for (const r of await load(k)) found.set(`${k}:${r.id}`, r);
  for (const i of b.items) {
    const r = found.get(`${i.kind}:${i.refId}`);
    if (!r) throw bad('An item on this bill no longer exists');
    if (i.kind === 'product' && r.stock < i.qty) throw bad(`Only ${r.stock} left of ${r.name}`);
    lines.push({ ...i, name: r.name, unitPrice: r.price, amount: r.price * i.qty, plan: r });
  }
  const sum = (k?: string) => lines.filter((l) => !k || l.kind === k).reduce((n, l) => n + l.amount, 0);
  const subtotal = sum();
  const goods = subtotal - sum('membership'); // a membership itself is never discounted
  const notes: string[] = [];
  let discount = 0;

  const [m] = await tx`select max(discount_pct) pct from memberships where customer_id = ${b.customerId}
    and starts_on <= ${today} and ends_on >= ${today}`;
  if (m?.pct && featureOn(salon, 'memberships')) {
    const d = Math.round((sum('service') * Number(m.pct)) / 100);
    if (d) notes.push(`Membership ${Number(m.pct)}%`);
    discount += d;
  }
  let couponId: string | null = null;
  if (b.couponCode) {
    const [c] = await tx`select * from coupons where code = ${b.couponCode.trim().toUpperCase()} and archived_at is null for update`;
    const no = (msg: string) => bad(msg, { couponCode: msg });
    if (!c) throw no('This code does not exist');
    if (c.ends_on && c.ends_on < today) throw no('This code has expired');
    if (c.usage_limit && c.used >= c.usage_limit) throw no('This code has been fully used');
    if (goods < c.min_amount) throw no(`This code needs a bill of ₹${c.min_amount / 100} or more`);
    let d = c.kind === 'pct' ? Math.round(((goods - discount) * c.value) / 100) : c.value;
    if (c.max_discount) d = Math.min(d, c.max_discount);
    discount += Math.min(d, goods - discount);
    couponId = c.id;
    notes.push(c.code);
  }
  if (b.discount) {
    if (b.discount > goods - discount) throw bad('The discount is more than the bill', { discount: 'More than the bill' });
    discount += b.discount;
    notes.push('Extra discount');
  }
  let pointsValue = 0;
  const redeem = b.redeemPoints ?? 0;
  if (redeem) {
    if (!featureOn(salon, 'loyalty')) throw bad('Points are switched off');
    if (redeem > customer.points) throw bad(`Only ${customer.points} points available`, { redeemPoints: `Only ${customer.points} available` });
    pointsValue = redeem * salon.loyalty.pointValuePaise;
    const cap = Math.floor(((goods - discount) * salon.loyalty.maxRedeemPct) / 100);
    if (pointsValue > cap) throw bad(`Points can cover up to ₹${Math.floor(cap / 100)} of this bill`, { redeemPoints: `Up to ₹${Math.floor(cap / 100)}` });
  }
  const net = subtotal - discount - pointsValue;
  const tax = Math.round((net * salon.gst_pct) / 100);
  const tip = b.tip ?? 0;
  const pointsEarned = featureOn(salon, 'loyalty') ? Math.floor((net * salon.loyalty.earnPer100) / 10000) : 0;
  return {
    lines, subtotal, discount, discountNote: notes.join(' + '), couponId, pointsRedeemed: redeem, pointsValue, pointsEarned,
    tax, tip, total: net + tax + tip, net, goods, pointsAvailable: customer.points as number,
  };
}

export async function createInvoice(tx: Tx, salon: Salon, userId: string, b: BillInput & {
  appointmentId?: string | null; payments: { method: 'cash' | 'upi' | 'card'; amount: number }[];
}) {
  // Lock the customer so two bills cannot spend the same points.
  await tx`select 1 from customers where id = ${b.customerId} for update`;
  const q = await quote(tx, salon, b);
  let prepaid = 0;
  if (b.appointmentId) {
    const [a] = await tx`select customer_id, status from appointments where id = ${b.appointmentId} for update`;
    if (!a) throw notFound('Booking');
    if (a.customer_id !== b.customerId) throw bad('This booking belongs to another customer');
    if (a.status === 'cancelled') throw bad('This booking was cancelled');
    const [dup] = await tx`select number from invoices where appointment_id = ${b.appointmentId} and status = 'paid'`;
    if (dup) throw bad(`This booking is already billed (#${dup.number})`);
    const [p] = await tx`select coalesce(sum(amount), 0)::int n from payments
      where appointment_id = ${b.appointmentId} and status = 'paid' and invoice_id is null`;
    prepaid = p!.n;
  }
  const paid = b.payments.reduce((n, p) => n + p.amount, 0);
  if (prepaid > q.total) throw bad(`₹${prepaid / 100} was already paid online, more than this bill. Refund the difference in Razorpay or add items.`);
  if (paid + prepaid !== q.total) throw bad(`Payments add up to ₹${(paid + prepaid) / 100}, the bill is ₹${q.total / 100}`);

  const [counter] = await tx`insert into invoice_counters (salon_id, last) values (${salon.id}, 1)
    on conflict (salon_id) do update set last = invoice_counters.last + 1 returning last`;
  const [inv] = await tx`insert into invoices ${tx({
    salon_id: salon.id, number: counter!.last, customer_id: b.customerId, appointment_id: b.appointmentId ?? null,
    subtotal: q.subtotal, discount: q.discount, discount_note: q.discountNote, coupon_id: q.couponId,
    points_redeemed: q.pointsRedeemed, points_value: q.pointsValue, points_earned: q.pointsEarned, tax: q.tax, tip: q.tip,
    total: q.total, created_by: userId,
  })} returning *`;

  const staffIds = [...new Set(q.lines.map((l) => l.staffId).filter((x): x is string => !!x))];
  const pct = new Map<string, number>();
  if (staffIds.length) for (const s of await tx`select id, commission_pct from staff where id in ${tx(staffIds)}`) pct.set(s.id, Number(s.commission_pct));
  if (pct.size !== staffIds.length) throw notFound('Stylist');
  // Discounts reduce commission in the same proportion.
  const kept = q.goods ? (q.goods - q.discount - q.pointsValue) / q.goods : 1;
  const today = localDate(new Date(), salon.timezone);
  await tx`insert into invoice_items ${tx(q.lines.map((l) => ({
    salon_id: salon.id, invoice_id: inv!.id, kind: l.kind, ref_id: l.refId, name: l.name, qty: l.qty, unit_price: l.unitPrice,
    staff_id: l.staffId ?? null,
    commission: l.staffId ? Math.round((l.amount * (l.kind === 'membership' ? 1 : kept) * pct.get(l.staffId)!) / 100) : 0,
  })))}`;
  for (const l of q.lines) {
    if (l.kind === 'product') {
      const [p] = await tx`update products set stock = stock - ${l.qty} where id = ${l.refId} and stock >= ${l.qty} returning id`;
      if (!p) throw bad(`Not enough stock of ${l.name}`);
      await tx`insert into stock_moves (salon_id, product_id, qty, reason) values (${salon.id}, ${l.refId}, ${-l.qty}, ${`Bill #${inv!.number}`})`;
    }
    if (l.kind === 'membership') await tx`insert into memberships ${tx({
      salon_id: salon.id, customer_id: b.customerId, plan_id: l.refId, discount_pct: l.plan.discount_pct, starts_on: today,
      ends_on: addDays(today, l.plan.validity_days - 1), invoice_id: inv!.id,
    })}`;
  }
  const pays = b.payments.filter((p) => p.amount > 0);
  if (pays.length) await tx`insert into payments ${tx(pays.map((p) => ({ salon_id: salon.id, invoice_id: inv!.id, method: p.method, amount: p.amount })))}`;
  if (prepaid) await tx`update payments set invoice_id = ${inv!.id} where appointment_id = ${b.appointmentId!} and status = 'paid' and invoice_id is null`;
  if (q.couponId) await tx`update coupons set used = used + 1 where id = ${q.couponId}`;
  await tx`update customers set points = points - ${q.pointsRedeemed} + ${q.pointsEarned}, spent = spent + ${q.total - q.tip},
    visits = visits + 1, last_visit_at = now() where id = ${b.customerId}`;
  return inv!;
}

export async function voidInvoice(tx: Tx, salon: Salon, id: string) {
  const [inv] = await tx`update invoices set status = 'void' where id = ${id} and status = 'paid' returning *`;
  if (!inv) throw notFound('Paid bill');
  for (const l of await tx`select ref_id, qty from invoice_items where invoice_id = ${id} and kind = 'product'`) {
    await tx`update products set stock = stock + ${l.qty} where id = ${l.ref_id}`;
    await tx`insert into stock_moves (salon_id, product_id, qty, reason) values (${salon.id}, ${l.ref_id}, ${l.qty}, ${`Bill #${inv.number} voided`})`;
  }
  await tx`delete from memberships where invoice_id = ${id}`;
  if (inv.coupon_id) await tx`update coupons set used = greatest(used - 1, 0) where id = ${inv.coupon_id}`;
  // An online prepayment goes back to the booking so a corrected bill can use it.
  await tx`update payments set invoice_id = null where invoice_id = ${id} and appointment_id is not null`;
  await tx`update customers set points = greatest(points + ${inv.points_redeemed} - ${inv.points_earned}, 0),
    spent = greatest(spent - ${inv.total - inv.tip}, 0), visits = greatest(visits - 1, 0) where id = ${inv.customer_id}`;
  return inv;
}
