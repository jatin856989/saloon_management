import { createInvoice, quote } from './billing';
import { createAppointment } from './booking';
import { sys, tenant } from './db';
import { createSalon } from './routes-auth';
import { salonById } from './salon';
import { hashPassword } from './security';
import { addDays, localDate, zoned } from './time';
import { inbound } from './whatsapp';
import { runDue } from './worker';

/** Fills an empty database with one busy salon. For local work and staging only, never production. */
export async function seedDemo(password: string) {
  if (process.env.ALLOW_DEMO !== '1') throw new Error('Demo data is allowed only where ALLOW_DEMO=1');
  if ((await sys`select 1 from salons where slug = 'rose-ritual'`).length) throw new Error('Demo data is already there');
  const pw = await hashPassword(password);
  const mk = async (phone: string, name: string, admin = false) => (await sys`insert into users (phone, name, password_hash, is_admin) values (${phone}, ${name}, ${pw}, ${admin}) returning id`)[0]!.id as string;
  await mk('919000000001', 'Platform Admin', true);
  const owner = await mk('919000000002', 'Ritu Malhotra');
  const cust = await mk('919000000003', 'Priya Nair');
  const made = await createSalon({ name: 'Rose & Ritual', city: 'Pune', phone: '919000000002', slug: 'rose-ritual', status: 'active' }, owner, 'Ritu Malhotra');
  await createSalon({ name: 'Kings Barber Club', city: 'Nashik', phone: '919000000009', status: 'pending' }, owner, 'Ritu Malhotra');
  await sys`update salons set tagline = 'Hair, skin and bridal, done slowly', address = '12 Lane 6, Koregaon Park', gst_pct = 5, website_url = 'https://example.com', hours = ${sys.json({ 0: null, 1: ['10:00', '20:00'], 2: ['10:00', '20:00'], 3: ['10:00', '20:00'], 4: ['10:00', '20:00'], 5: ['10:00', '20:00'], 6: ['09:00', '21:00'] })} where id = ${made.id}`;
  const salon = await salonById(made.id);
  const today = localDate(new Date(), salon.timezone);
  await tenant(salon.id, async (tx) => {
    await tx`update staff set bookable = false`;
    const staff = [];
    for (const [name, title] of [['Neha Kapoor', 'Hair artist'], ['Farah Shaikh', 'Skin and facials'], ['Dev Rane', 'Colour specialist']]) staff.push((await tx`insert into staff (salon_id, name, title, commission_pct) values (${salon.id}, ${name!}, ${title!}, 12) returning id`)[0]!.id);
    const sv: any[] = [];
    for (const [c, n, p, d] of [['Hair', 'Haircut and blow-dry', 900, 60], ['Hair', 'Root touch-up', 1800, 90], ['Hair', 'Keratin treatment', 5500, 180], ['Skin', 'Glow facial', 2200, 75], ['Skin', 'Clean-up', 900, 45], ['Nails', 'Gel manicure', 1200, 60], ['Bridal', 'Bridal makeup trial', 3500, 120], ['Spa', 'Head massage', 700, 30]] as const)
      sv.push((await tx`insert into services (salon_id, category, name, price, duration_min) values (${salon.id}, ${c}, ${n}, ${p * 100}, ${d}) returning *`)[0]);
    const pr = (await tx`insert into products (salon_id, name, brand, price, stock) values (${salon.id}, 'Argan serum', 'Moroccan', 85000, 40) returning id`)[0]!.id;
    await tx`insert into products (salon_id, name, brand, price, stock) values (${salon.id}, 'Colour-safe shampoo', 'Wella', 65000, 2)`;
    await tx`insert into coupons (salon_id, code, description, kind, value) values (${salon.id}, 'FIRST15', '15% off your first visit', 'pct', 15)`;
    await tx`insert into membership_plans (salon_id, name, price, validity_days, discount_pct) values (${salon.id}, 'Ritual Gold', 499900, 365, 15)`;
    const people: string[] = [];
    for (const [i, n] of ['Priya Nair', 'Sana Qureshi', 'Aditi Joshi', 'Meher Irani', 'Kavya Reddy', 'Tanvi Shah', 'Isha Menon'].entries())
      people.push((await tx`insert into customers (salon_id, user_id, name, phone) values (${salon.id}, ${i ? null : cust}, ${n}, ${i ? `9198200000${10 + i}` : '919000000003'}) returning id`)[0]!.id);
    for (let i = 0; i < 26; i++) {
      const s = sv[(i * 5) % sv.length], who = people[(i * 3) % people.length]!, st = staff[i % 3]!;
      const q = await quote(tx, salon, { customerId: who, items: [{ kind: 'service', refId: s.id, qty: 1, staffId: st }, ...(i % 4 ? [] : [{ kind: 'product' as const, refId: pr, qty: 1 }])] });
      const inv = await createInvoice(tx, salon, owner, { customerId: who, items: [{ kind: 'service', refId: s.id, qty: 1, staffId: st }, ...(i % 4 ? [] : [{ kind: 'product' as const, refId: pr, qty: 1 }])], payments: [{ method: (['upi', 'cash', 'card'] as const)[i % 3]!, amount: q.total }] });
      await tx`update invoices set created_at = now() - ${Math.floor(i / 2)} * interval '1 day' where id = ${inv.id}`;
    }
    for (const [i, [m, s, st]] of ([[630, 0, 0], [720, 3, 1], [690, 1, 2], [840, 0, 0], [900, 5, 1], [960, 4, 1], [1020, 1, 2], [1080, 7, 0]] as const).entries())
      await createAppointment(tx, salon, { customerId: people[i % people.length]!, serviceIds: [sv[s]!.id], staffId: staff[st], startsAt: zoned(today, m, salon.timezone).toISOString(), source: 'phone', bySalon: true });
    const a = await createAppointment(tx, salon, { customerId: people[0]!, serviceIds: [sv[3]!.id], staffId: staff[1], startsAt: zoned(addDays(today, 2), 660, salon.timezone).toISOString(), source: 'phone', bySalon: true });
    const old = (await tx`insert into appointments (salon_id, customer_id, staff_id, starts_at, ends_at, status, total) values (${salon.id}, ${people[0]!}, ${staff[0]}, now() - interval '9 days', now() - interval '9 days' + interval '1 hour', 'completed', 90000) returning id`)[0]!.id;
    await tx`insert into appointment_items (salon_id, appointment_id, service_id, name, price, duration_min) values (${salon.id}, ${old}, ${sv[0].id}, 'Haircut and blow-dry', 90000, 60)`;
    await tx`insert into reviews (salon_id, customer_id, appointment_id, staff_id, rating, comment) values (${salon.id}, ${people[0]!}, ${old}, ${staff[0]}, 5, 'Neha listened and got the length exactly right.')`;
    await tx`insert into expenses (salon_id, category, amount, spent_on) values (${salon.id}, 'Products', 640000, ${today})`;
    void a;
  });
  await inbound(salon.id, { providerId: 'd1', phone: '919811223344', name: 'Rhea', text: 'Hi, what is the price of bridal makeup?' });
  while (await runDue(100));
}
