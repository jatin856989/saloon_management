import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { z } from 'zod';
import { createInvoice, quote, voidInvoice } from './billing';
import { createAppointment, reschedule, setStatus } from './booking';
import { access, dateField, idempotent, idParam, nameField, pageOf, paise, parse, phoneField, search, uuid, type Access } from './ctx';
import { sys, tenant, type Tx } from './db';
import { env } from './env';
import { bad, callOut, HttpError, notFound } from './http';
import { audit, enqueue } from './jobs';
import { AUTOMATIONS, automate, normalPhone, paramsOf, baseVars, fill, sendWhatsApp } from './messaging';
import { featureOn, salonChanged, secretsOf, THEMES, type Feature } from './salon';
import { encrypt } from './security';
import { passwordLink } from './routes-auth';
import { addDays, localDate, zoned } from './time';

const text = (max: number) => z.string().trim().max(max, 'Too long');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const day = z.tuple([hhmm, hhmm]).refine(([a, b]) => a < b, 'Closing must be after opening').nullable();
const hours = z.object({ 0: day, 1: day, 2: day, 3: day, 4: day, 5: day, 6: day });
const media = uuid.nullable().optional();

/** Simple catalogue tables share one set of list, create, edit and archive routes. */
const CATALOG = {
  services: { feature: null, title: 'Service', perm: 'catalog', schema: z.object({
    category: text(40).min(1, 'Choose a category'), name: text(80).min(2, 'Enter a name'), description: text(400).default(''),
    duration_min: z.number().int().min(5, 'At least 5 minutes').max(600), price: paise, audience: z.enum(['all', 'women', 'men', 'kids']).default('all'), image_media: media }) },
  products: { feature: 'inventory', title: 'Product', perm: 'catalog', schema: z.object({
    name: text(80).min(2, 'Enter a name'), brand: text(60).default(''), price: paise, cost: paise.default(0), low_stock: z.number().int().min(0).max(9999).default(3) }) },
  coupons: { feature: null, title: 'Offer', perm: 'marketing', schema: z.object({
    code: text(20).min(3, 'At least 3 letters').toUpperCase().regex(/^[A-Z0-9]+$/, 'Letters and numbers only'), description: text(120).default(''), kind: z.enum(['pct', 'flat']),
    value: z.number().int().min(1, 'Enter a value'), min_amount: paise.default(0), max_discount: paise.nullable().default(null),
    ends_on: dateField.nullable().default(null), usage_limit: z.number().int().min(1).nullable().default(null), is_public: z.boolean().default(true) })
    .refine((c) => c.kind === 'flat' || c.value <= 100, { path: ['value'], message: 'At most 100%' }) },
  membership_plans: { feature: 'memberships', title: 'Membership', perm: 'marketing', schema: z.object({
    name: text(60).min(2, 'Enter a name'), description: text(200).default(''), price: paise, validity_days: z.number().int().min(1, 'At least 1 day').max(1825), discount_pct: z.number().min(0).max(100) }) },
  expenses: { feature: null, title: 'Expense', perm: 'reports', schema: z.object({
    category: text(40).min(1, 'Choose a category'), amount: paise.min(1, 'Enter an amount'), note: text(200).default(''), spent_on: dateField }) },
} as const;
type Cat = keyof typeof CATALOG;
const requireFeature = (a: Access, f: Feature | null) => {
  if (f && !featureOn(a.salon, f)) throw new HttpError(403, 'This feature is switched off for your salon');
};

const newCustomer = z.object({ name: nameField, phone: phoneField.or(z.literal('')).default('') });
async function resolveCustomer(tx: Tx, salonId: string, b: { customerId?: string | null; customer?: { name: string; phone: string } | null }) {
  if (b.customerId) return b.customerId;
  if (!b.customer) throw bad('Choose a customer', { customerId: 'Choose a customer' });
  const phone = b.customer.phone ? normalPhone(b.customer.phone) : '';
  if (phone) {
    const [c] = await tx`select id from customers where phone = ${phone} order by visits desc limit 1`;
    if (c) return c.id as string;
  }
  const [n] = await tx`insert into customers (salon_id, name, phone) values (${salonId}, ${b.customer.name}, ${phone}) returning id`;
  return n!.id as string;
}
const cell = (v: unknown) => {
  const s = v instanceof Date ? v.toISOString() : String(v ?? '');
  return `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; // a leading = would run as a formula in Excel
};
const csv = (rows: readonly any[]) => (rows.length ? [Object.keys(rows[0]).join(','), ...rows.map((r) => Object.values(r).map(cell).join(','))].join('\r\n') : 'No data');

export async function ownerRoutes(app: FastifyInstance) {
  const P = '/api/o/:salonId';

  app.get(P, async (req) => {
    const a = await access(req, 'own_calendar');
    const s = await secretsOf(a.salon.id);
    return { salon: a.salon, role: a.role, perms: a.perms, staffId: a.staffId,
      connected: { whatsapp: Boolean(s.waPhoneId && s.waToken), razorpay: Boolean(s.rzpKey && s.rzpSecret) } };
  });

  app.get(`${P}/dashboard`, async (req) => {
    const a = await access(req, 'calendar');
    const tz = a.salon.timezone;
    const today = localDate(new Date(), tz);
    const from = zoned(today, 0, tz), to = zoned(addDays(today, 1), 0, tz), week = zoned(addDays(today, -6), 0, tz);
    const money = a.perms.includes('reports');
    return tenant(a.salon.id, async (tx) => {
      const [n] = await tx`select count(*) filter (where status <> 'cancelled')::int bookings, count(*) filter (where status = 'pending')::int pending,
        count(*) filter (where status = 'completed')::int completed from appointments where starts_at >= ${from} and starts_at < ${to}`;
      const [m] = await tx`select coalesce(sum(total), 0)::bigint::text revenue, count(*)::int bills from invoices where status = 'paid' and created_at >= ${from} and created_at < ${to}`;
      const [c] = await tx`select count(*)::int n from customers where created_at >= ${from}`;
      const [l] = await tx`select count(*)::int n from leads where stage = 'new'`;
      const [w] = await tx`select coalesce(sum(unread), 0)::int n from wa_conversations`;
      const [manual] = await tx`select count(*)::int n from wa_messages where status = 'manual' and created_at > now() - interval '3 days'`;
      const [wait] = await tx`select count(*)::int n from appointments where status = 'pending' and starts_at > now()`;
      const low = featureOn(a.salon, 'inventory') ? await tx`select id, name, stock from products where archived_at is null and stock <= low_stock order by stock limit 5` : [];
      const days = money ? await tx`select to_char(created_at at time zone ${tz}, 'YYYY-MM-DD') d, sum(total)::bigint::text total from invoices
        where status = 'paid' and created_at >= ${week} group by 1` : [];
      const byDay = new Map(days.map((d) => [d.d, Number(d.total)]));
      const next = await tx`select a.id, a.starts_at, a.status, c.name customer, s.name staff,
          (select string_agg(name, ', ') from appointment_items i where i.appointment_id = a.id) services
        from appointments a join customers c on c.id = a.customer_id join staff s on s.id = a.staff_id
        where a.ends_at > now() and a.starts_at < ${to} and a.status in ('pending','confirmed','in_service') order by a.starts_at limit 6`;
      const [setup] = await tx`select (select count(*) from services where archived_at is null)::int services, (select count(*) from staff where archived_at is null and bookable)::int staff`;
      return { ...n, revenue: money ? Number(m!.revenue) : null, bills: m!.bills, newCustomers: c!.n, newLeads: l!.n, unread: w!.n, toSend: manual!.n, waiting: wait!.n, low, next, setup,
        week: money ? Array.from({ length: 7 }, (_, i) => { const d = addDays(today, i - 6); return { d, total: byDay.get(d) ?? 0 }; }) : [] };
    });
  });

  // Calendar
  app.get(`${P}/appointments`, async (req) => {
    const a = await access(req, 'own_calendar');
    const q = parse(z.object({ from: dateField, days: z.coerce.number().int().min(1).max(31).default(1) }), req.query);
    const tz = a.salon.timezone;
    const mineOnly = !a.perms.includes('calendar');
    return tenant(a.salon.id, async (tx) => {
      const start = zoned(q.from, 0, tz), end = zoned(addDays(q.from, q.days), 0, tz);
      const items = await tx`select a.id, a.starts_at, a.ends_at, a.status, a.source, a.note, a.total, a.cancel_reason, a.staff_id, a.customer_id, c.name customer, ${mineOnly ? tx`'' phone` : tx`c.phone`},
          c.notes customer_notes, (select json_agg(json_build_object('id', i.service_id, 'name', i.name, 'price', i.price)) from appointment_items i where i.appointment_id = a.id) items,
          (select v.id from invoices v where v.appointment_id = a.id and v.status = 'paid') invoice_id,
          (select coalesce(sum(p.amount), 0)::int from payments p where p.appointment_id = a.id and p.status = 'paid') prepaid
        from appointments a join customers c on c.id = a.customer_id where a.starts_at >= ${start} and a.starts_at < ${end}
          ${mineOnly ? tx`and a.staff_id = ${a.staffId}` : tx``} order by a.starts_at limit 1000`;
      const staff = await tx`select id, name, title, hours, photo_media from staff where archived_at is null and bookable ${mineOnly ? tx`and id = ${a.staffId}` : tx``} order by created_at`;
      const off = await tx`select id, staff_id, starts_at, ends_at, reason from staff_time_off where starts_at < ${end} and ends_at > ${start} ${mineOnly ? tx`and staff_id = ${a.staffId}` : tx``}`;
      return { items, staff, off };
    });
  });
  app.post(`${P}/appointments`, async (req, reply) => {
    const a = await access(req, 'calendar');
    const b = parse(z.object({ customerId: uuid.nullish(), customer: newCustomer.nullish(), serviceIds: z.array(uuid).min(1, 'Pick a service').max(10), staffId: uuid, startsAt: z.iso.datetime(),
      note: text(300).default(''), source: z.enum(['walk_in', 'phone', 'whatsapp']).default('walk_in') }), req.body);
    reply.code(201);
    return idempotent(req, a.user.id, () => tenant(a.salon.id, async (tx) => {
      const customerId = await resolveCustomer(tx, a.salon.id, b);
      return createAppointment(tx, a.salon, { ...b, customerId, bySalon: true });
    }));
  });
  app.post(`${P}/appointments/:id/status`, async (req) => {
    const a = await access(req, 'own_calendar');
    const b = parse(z.object({ status: z.enum(['pending', 'confirmed', 'in_service', 'completed', 'cancelled', 'no_show']), reason: text(200).default('') }), req.body);
    return tenant(a.salon.id, async (tx) => {
      if (!a.perms.includes('calendar')) {
        const [mine] = await tx`select 1 from appointments where id = ${idParam(req)} and staff_id = ${a.staffId}`;
        if (!mine) throw notFound('Booking');
        if (['cancelled', 'no_show'].includes(b.status)) throw new HttpError(403, 'Ask the front desk to cancel');
      }
      return setStatus(tx, a.salon, idParam(req), b.status, 'salon', b.reason);
    });
  });
  app.post(`${P}/appointments/:id/move`, async (req) => {
    const a = await access(req, 'calendar');
    const b = parse(z.object({ startsAt: z.iso.datetime(), staffId: uuid.nullish() }), req.body);
    return tenant(a.salon.id, (tx) => reschedule(tx, a.salon, idParam(req), b.startsAt, b.staffId ?? null, true));
  });

  // Catalogue
  for (const table of Object.keys(CATALOG) as Cat[]) {
    const { schema, perm, feature, title } = CATALOG[table];
    app.get(`${P}/${table}`, async (req) => {
      // The front desk needs the lists to bill, but not to edit them. Expenses stay with managers.
      const a = await access(req, table === 'expenses' ? 'reports' : 'calendar');
      const q = search(req);
      const page = pageOf(req, table === 'expenses' ? 30 : 200);
      const archived = (req.query as any).archived === '1';
      return tenant(a.salon.id, async (tx) => page.wrap(await tx`select * from ${tx(table)} where archived_at is ${archived ? tx`not null` : tx`null`}
        ${q && 'name' in schema.shape ? tx`and name ilike ${`%${q}%`}` : tx``}
        order by ${table === 'expenses' ? tx`spent_on desc, created_at desc` : table === 'services' ? tx`category, name` : tx`created_at desc`}
        limit ${page.size + 1} offset ${page.offset}`));
    });
    app.post(`${P}/${table}`, async (req, reply) => {
      const a = await access(req, perm);
      requireFeature(a, feature);
      const b = parse(schema as z.ZodType<Record<string, any>>, req.body);
      const row = await tenant(a.salon.id, async (tx) => (await tx`insert into ${tx(table)} ${tx({ ...b, salon_id: a.salon.id } as any)} returning *`)[0]);
      await salonChanged(a.salon);
      reply.code(201);
      return row;
    });
    app.put(`${P}/${table}/:id`, async (req) => {
      const a = await access(req, perm);
      const b = parse(schema as z.ZodType<Record<string, any>>, req.body);
      const row = await tenant(a.salon.id, async (tx) => (await tx`update ${tx(table)} set ${tx(b as any)} where id = ${idParam(req)} returning *`)[0]);
      if (!row) throw notFound(title);
      await salonChanged(a.salon);
      return row;
    });
    // Delete is always an archive, so Undo can bring it back and old bills keep their references.
    app.post(`${P}/${table}/:id/archive`, async (req) => {
      const a = await access(req, perm);
      const { archived } = parse(z.object({ archived: z.boolean() }), req.body);
      const row = await tenant(a.salon.id, async (tx) => (await tx`update ${tx(table)} set archived_at = ${archived ? new Date() : null} where id = ${idParam(req)} returning id`)[0]);
      if (!row) throw notFound(title);
      await salonChanged(a.salon);
      return { ok: true };
    });
  }
  app.post(`${P}/products/:id/stock`, async (req) => {
    const a = await access(req, 'catalog');
    const b = parse(z.object({ qty: z.number().int().min(-9999).max(9999).refine((n) => n !== 0, 'Enter a quantity'), reason: text(80).default('Stock added') }), req.body);
    return tenant(a.salon.id, async (tx) => {
      const [p] = await tx`update products set stock = stock + ${b.qty} where id = ${idParam(req)} and stock + ${b.qty} >= 0 returning *`;
      if (!p) throw bad('Stock cannot go below zero', { qty: 'Not that many in stock' });
      await tx`insert into stock_moves (salon_id, product_id, qty, reason) values (${a.salon.id}, ${p.id}, ${b.qty}, ${b.reason})`;
      return p;
    });
  });

  // Staff
  app.get(`${P}/staff`, async (req) => {
    const a = await access(req, 'calendar');
    const full = a.perms.includes('staff');
    return tenant(a.salon.id, async (tx) => {
      const items = await tx`select s.id, s.name, s.title, s.role, s.bookable, s.hours, s.photo_media, ${full ? tx`s.phone, s.commission_pct::float, s.user_id is not null has_login,` : tx``}
          coalesce((select array_agg(x.service_id) from staff_services x where x.staff_id = s.id), '{}') service_ids
        from staff s where s.archived_at is null order by s.created_at`;
      const off = await tx`select * from staff_time_off where ends_at > now() order by starts_at limit 200`;
      return { items, off };
    });
  });
  const staffBody = z.object({ name: nameField, phone: phoneField.or(z.literal('')).default(''), role: z.enum(['owner', 'manager', 'receptionist', 'stylist']), title: text(60).default(''),
    commission_pct: z.number().min(0).max(100), bookable: z.boolean(), hours: hours.nullable().default(null), photo_media: media, service_ids: z.array(uuid).max(300).default([]) });
  const saveStaff = async (a: Access, b: z.infer<typeof staffBody>, id?: string) => {
    const { service_ids, ...cols } = b;
    const row = await tenant(a.salon.id, async (tx) => {
      const [old] = id ? await tx`select role from staff where id = ${id} and archived_at is null for update` : [];
      if (id && !old) throw notFound('Team member');
      if (a.role !== 'owner' && (b.role === 'owner' || old?.role === 'owner')) throw new HttpError(403, 'Only an owner can change an owner');
      if (old?.role === 'owner' && b.role !== 'owner') {
        const [n] = await tx`select count(*)::int n from staff where role = 'owner' and archived_at is null`;
        if (n!.n < 2) throw bad('A salon needs at least one owner', { role: 'Add another owner first' });
      }
      const data = { ...cols, phone: b.phone ? normalPhone(b.phone) : '', hours: b.hours ? tx.json(b.hours as never) : null } as any;
      const [s] = id ? await tx`update staff set ${tx(data)} where id = ${id} returning id` : await tx`insert into staff ${tx({ ...data, salon_id: a.salon.id })} returning id`;
      await tx`delete from staff_services where staff_id = ${s!.id}`;
      if (service_ids.length) await tx`insert into staff_services (salon_id, staff_id, service_id) select ${a.salon.id}, ${s!.id}, id from services where id in ${tx(service_ids)}`;
      await audit(tx, a.salon.id, a.user.id, id ? 'staff.updated' : 'staff.added', { name: b.name, role: b.role });
      return s!;
    });
    await salonChanged(a.salon);
    return row;
  };
  app.post(`${P}/staff`, async (req, reply) => {
    const a = await access(req, 'staff');
    reply.code(201);
    return saveStaff(a, parse(staffBody, req.body));
  });
  app.put(`${P}/staff/:id`, async (req) => {
    const a = await access(req, 'staff');
    return saveStaff(a, parse(staffBody, req.body), idParam(req));
  });
  app.post(`${P}/staff/:id/archive`, async (req) => {
    const a = await access(req, 'staff');
    const { archived } = parse(z.object({ archived: z.boolean() }), req.body);
    await tenant(a.salon.id, async (tx) => {
      const [s] = await tx`select role from staff where id = ${idParam(req)}`;
      if (!s) throw notFound('Team member');
      if (s.role === 'owner') throw bad('Change this person\'s role first. Owners cannot be removed.');
      const [n] = await tx`select count(*)::int n from appointments where staff_id = ${idParam(req)} and starts_at > now() and status in ('pending','confirmed')`;
      if (archived && n!.n) throw bad(`Move or cancel ${n!.n} upcoming booking${n!.n > 1 ? 's' : ''} first`);
      await tx`update staff set archived_at = ${archived ? new Date() : null} where id = ${idParam(req)}`;
      await audit(tx, a.salon.id, a.user.id, archived ? 'staff.removed' : 'staff.restored', { id: idParam(req) });
    });
    await salonChanged(a.salon);
    return { ok: true };
  });
  app.post(`${P}/staff/:id/login`, async (req) => {
    const a = await access(req, 'staff');
    const [s] = await sys`select s.*, u.password_hash from staff s left join users u on u.id = s.user_id where s.id = ${idParam(req)} and s.salon_id = ${a.salon.id} and s.archived_at is null`;
    if (!s) throw notFound('Team member');
    if (!s.phone) throw bad('Add a mobile number first', { phone: 'Needed for sign-in' });
    if (s.role === 'owner' && a.role !== 'owner') throw new HttpError(403, 'Only an owner can do this');
    let userId = s.user_id as string | null;
    let fresh = s.password_hash === '!';
    if (!userId) {
      const [n] = await sys`insert into users (phone, name, password_hash) values (${s.phone}, ${s.name}, '!') on conflict (phone) do nothing returning id`;
      fresh = Boolean(n);
      userId = n?.id ?? (await sys`select id from users where phone = ${s.phone}`)[0]!.id;
      const [taken] = await sys`select name from staff where salon_id = ${a.salon.id} and user_id = ${userId}`;
      if (taken) throw bad(`This number already signs in as ${taken.name}`);
      await sys`update staff set user_id = ${userId} where id = ${s.id}`;
      await audit(sys, a.salon.id, a.user.id, 'staff.login_given', { name: s.name });
    }
    // Never hand out a password link for an account somebody already uses.
    return { link: fresh ? await passwordLink(userId!) : null };
  });
  app.post(`${P}/staff/:id/time-off`, async (req, reply) => {
    const a = await access(req, 'staff');
    const b = parse(z.object({ from: dateField, to: dateField, start: hhmm.nullish(), end: hhmm.nullish(), reason: text(100).default('') }).refine((x) => x.to >= x.from, { path: ['to'], message: 'Ends before it starts' }), req.body);
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const starts = zoned(b.from, b.start ? mins(b.start) : 0, a.salon.timezone);
    const ends = b.end ? zoned(b.to, mins(b.end), a.salon.timezone) : zoned(addDays(b.to, 1), 0, a.salon.timezone);
    if (ends <= starts) throw bad('End time must be after the start', { end: 'Too early' });
    reply.code(201);
    return tenant(a.salon.id, async (tx) => {
      const [s] = await tx`select 1 from staff where id = ${idParam(req)}`;
      if (!s) throw notFound('Team member');
      const [n] = await tx`select count(*)::int n from appointments where staff_id = ${idParam(req)} and status in ('pending','confirmed') and starts_at < ${ends} and ends_at > ${starts}`;
      const [row] = await tx`insert into staff_time_off (salon_id, staff_id, starts_at, ends_at, reason) values (${a.salon.id}, ${idParam(req)}, ${starts}, ${ends}, ${b.reason}) returning *`;
      return { ...row, clashes: n!.n };
    });
  });
  app.delete(`${P}/time-off/:id`, async (req) => {
    const a = await access(req, 'staff');
    await tenant(a.salon.id, (tx) => tx`delete from staff_time_off where id = ${idParam(req)}`);
    return { ok: true };
  });

  // Customers
  app.get(`${P}/customers`, async (req) => {
    const a = await access(req, 'customers');
    const q = search(req);
    const digits = q.replace(/\D/g, '');
    const seg = String((req.query as any).segment ?? '');
    const page = pageOf(req);
    return tenant(a.salon.id, async (tx) => page.wrap(await tx`select c.id, c.name, c.phone, c.tags, c.points, c.visits, c.spent::float, c.last_visit_at, c.user_id is not null has_app,
        c.phone <> '' and exists (select 1 from customers d where d.phone = c.phone and d.id <> c.id) duplicate
      from customers c where true ${q ? tx`and (c.name ilike ${`%${q}%`} ${digits.length >= 3 ? tx`or c.phone like ${`%${digits}%`}` : tx``})` : tx``} ${segment(tx, seg)}
      order by ${q ? tx`c.name` : tx`c.created_at desc`}, c.id limit ${page.size + 1} offset ${page.offset}`));
  });
  app.get(`${P}/customers/:id`, async (req) => {
    const a = await access(req, 'customers');
    const id = idParam(req);
    return tenant(a.salon.id, async (tx) => {
      const [c] = await tx`select *, spent::float from customers where id = ${id}`;
      if (!c) throw notFound('Customer');
      const visits = await tx`select a.id, a.starts_at, a.status, a.total, s.name staff, (select string_agg(name, ', ') from appointment_items i where i.appointment_id = a.id) services
        from appointments a join staff s on s.id = a.staff_id where a.customer_id = ${id} order by a.starts_at desc limit 30`;
      const bills = await tx`select id, number, total, status, created_at from invoices where customer_id = ${id} order by created_at desc limit 30`;
      const memberships = await tx`select m.id, p.name, m.discount_pct::float, m.starts_on, m.ends_on from memberships m join membership_plans p on p.id = m.plan_id where m.customer_id = ${id} order by m.ends_on desc`;
      const duplicates = c.phone ? await tx`select id, name, visits, user_id is not null has_app from customers where phone = ${c.phone} and id <> ${id}` : [];
      return { ...c, visits_list: visits, bills, memberships, duplicates };
    });
  });
  const customerBody = z.object({ name: nameField, phone: phoneField.or(z.literal('')).default(''), gender: z.enum(['', 'female', 'male', 'other']).default(''), birthday: dateField.nullable().default(null),
    notes: text(1000).default(''), tags: z.array(text(24).min(1)).max(10).default([]), marketing_ok: z.boolean().default(true) });
  app.post(`${P}/customers`, async (req, reply) => {
    const a = await access(req, 'customers');
    const b = parse(customerBody, req.body);
    const phone = b.phone ? normalPhone(b.phone) : '';
    reply.code(201);
    return tenant(a.salon.id, async (tx) => {
      const [dup] = phone ? await tx`select name from customers where phone = ${phone}` : [];
      if (dup) throw bad(`${dup.name} already has this number`, { phone: `Already saved as ${dup.name}` });
      return (await tx`insert into customers ${tx({ ...b, phone, salon_id: a.salon.id } as any)} returning *`)[0];
    });
  });
  app.put(`${P}/customers/:id`, async (req) => {
    const a = await access(req, 'customers');
    const b = parse(customerBody, req.body);
    const [c] = await tenant(a.salon.id, (tx) => tx`update customers set ${tx({ ...b, phone: b.phone ? normalPhone(b.phone) : '' } as any)} where id = ${idParam(req)} returning *`);
    if (!c) throw notFound('Customer');
    return c;
  });
  // A walk-in record and an app sign-up with the same number are joined by the salon, who knows the person.
  app.post(`${P}/customers/:id/merge`, async (req) => {
    const a = await access(req, 'customers');
    const { from } = parse(z.object({ from: uuid }), req.body);
    const into = idParam(req);
    if (from === into) throw bad('Choose two different customers');
    await tenant(a.salon.id, async (tx) => {
      const rows = await tx`select * from customers where id in ${tx([from, into])} order by id for update`;
      const x = rows.find((r) => r.id === from), y = rows.find((r) => r.id === into);
      if (!x || !y) throw notFound('Customer');
      if (x.user_id && y.user_id) throw bad('Both have their own app login, so they cannot be merged');
      if (!x.phone || x.phone !== y.phone) throw bad('Only customers with the same number can be merged');
      for (const t of ['appointments', 'invoices', 'memberships', 'reviews']) await tx`update ${tx(t)} set customer_id = ${into} where customer_id = ${from}`;
      await tx`insert into favorites (salon_id, customer_id, service_id) select salon_id, ${into}, service_id from favorites where customer_id = ${from} on conflict do nothing`;
      await tx`delete from customers where id = ${from}`;
      await tx`update customers set user_id = ${y.user_id ?? x.user_id}, points = points + ${x.points}, visits = visits + ${x.visits}, spent = spent + ${x.spent},
        last_visit_at = greatest(last_visit_at, ${x.last_visit_at}), notes = trim(both E'\n' from notes || E'\n' || ${x.notes}), birthday = coalesce(birthday, ${x.birthday}),
        tags = array(select distinct unnest(tags || ${x.tags}::text[])), marketing_ok = marketing_ok and ${x.marketing_ok} where id = ${into}`;
      await audit(tx, a.salon.id, a.user.id, 'customer.merged', { from: x.name, into: y.name });
    });
    return { ok: true };
  });

  // Billing
  const line = z.object({ kind: z.enum(['service', 'product', 'membership']), refId: uuid, qty: z.number().int().min(1).max(999), staffId: uuid.nullish() });
  const bill = { items: z.array(line).min(1, 'Add an item').max(50), couponCode: text(20).optional(), discount: paise.default(0), redeemPoints: z.number().int().min(0).default(0), tip: paise.default(0) };
  app.post(`${P}/quote`, async (req) => {
    const a = await access(req, 'billing');
    const b = parse(z.object({ ...bill, customerId: uuid }), req.body);
    const { lines, couponId: _, goods: __, ...q } = await tenant(a.salon.id, (tx) => quote(tx, a.salon, b));
    return { ...q, lines: lines.map(({ plan: _p, ...l }) => l) };
  });
  app.post(`${P}/invoices`, async (req, reply) => {
    const a = await access(req, 'billing');
    const b = parse(z.object({ ...bill, customerId: uuid, appointmentId: uuid.nullish(), payments: z.array(z.object({ method: z.enum(['cash', 'upi', 'card']), amount: paise })).max(5) }), req.body);
    reply.code(201);
    return idempotent(req, a.user.id, () => tenant(a.salon.id, async (tx) => {
      const inv = await createInvoice(tx, a.salon, a.user.id, b);
      if (b.appointmentId) {
        const [ap] = await tx`select status from appointments where id = ${b.appointmentId}`;
        if (['confirmed', 'in_service'].includes(ap!.status)) await setStatus(tx, a.salon, b.appointmentId, 'completed', 'salon');
      }
      return inv;
    }));
  });
  app.get(`${P}/invoices`, async (req) => {
    const a = await access(req, 'billing');
    const page = pageOf(req);
    const q = search(req);
    return tenant(a.salon.id, async (tx) => page.wrap(await tx`select v.id, v.number, v.total, v.status, v.created_at, c.name customer,
        (select string_agg(distinct p.method, ', ') from payments p where p.invoice_id = v.id and p.status = 'paid') methods
      from invoices v join customers c on c.id = v.customer_id where true ${q ? (/^\d+$/.test(q) ? tx`and v.number = ${Math.min(Number(q), 2147483647)}` : tx`and c.name ilike ${`%${q}%`}`) : tx``}
      order by v.created_at desc limit ${page.size + 1} offset ${page.offset}`));
  });
  app.get(`${P}/invoices/:id`, async (req) => {
    const a = await access(req, 'billing');
    return tenant(a.salon.id, async (tx) => {
      const [inv] = await tx`select v.*, c.name customer, c.phone from invoices v join customers c on c.id = v.customer_id where v.id = ${idParam(req)}`;
      if (!inv) throw notFound('Bill');
      const items = await tx`select i.kind, i.name, i.qty, i.unit_price, s.name staff from invoice_items i left join staff s on s.id = i.staff_id where i.invoice_id = ${inv.id}`;
      const payments = await tx`select method, amount from payments where invoice_id = ${inv.id} and status = 'paid'`;
      const { name, address, city, phone, gst_number } = a.salon;
      return { ...inv, items, payments, salon: { name, address, city, phone, gst_number } };
    });
  });
  app.post(`${P}/invoices/:id/void`, async (req) => {
    const a = await access(req, 'void');
    return tenant(a.salon.id, async (tx) => {
      const inv = await voidInvoice(tx, a.salon, idParam(req));
      await audit(tx, a.salon.id, a.user.id, 'invoice.voided', { number: inv.number, total: inv.total });
      return { ok: true };
    });
  });

  // Reports
  app.get(`${P}/reports`, async (req) => {
    const a = await access(req, 'reports');
    const q = parse(z.object({ from: dateField, to: dateField }).refine((x) => x.to >= x.from, 'End date is before the start').refine((x) => addDays(x.from, 400) > x.to, 'Pick at most 13 months'), req.query);
    const tz = a.salon.timezone;
    const s = zoned(q.from, 0, tz), e = zoned(addDays(q.to, 1), 0, tz);
    return tenant(a.salon.id, async (tx) => {
      const [t] = await tx`select coalesce(sum(total), 0)::float revenue, coalesce(sum(tax), 0)::float tax, coalesce(sum(tip), 0)::float tips, coalesce(sum(discount + points_value), 0)::float discounts, count(*)::int bills
        from invoices where status = 'paid' and created_at >= ${s} and created_at < ${e}`;
      const [x] = await tx`select coalesce(sum(amount), 0)::float n from expenses where archived_at is null and spent_on between ${q.from} and ${q.to}`;
      const days = await tx`select to_char(created_at at time zone ${tz}, 'YYYY-MM-DD') d, sum(total)::float total from invoices where status = 'paid' and created_at >= ${s} and created_at < ${e} group by 1 order by 1`;
      const methods = await tx`select p.method, sum(p.amount)::float total from payments p join invoices v on v.id = p.invoice_id and v.status = 'paid' where p.status = 'paid' and v.created_at >= ${s} and v.created_at < ${e} group by 1 order by 2 desc`;
      const items = await tx`select i.kind, i.name, sum(i.qty)::int qty, sum(i.qty * i.unit_price)::float total from invoice_items i join invoices v on v.id = i.invoice_id and v.status = 'paid'
        where v.created_at >= ${s} and v.created_at < ${e} group by 1, 2 order by 4 desc limit 10`;
      const staff = await tx`select t.id, t.name, sum(i.qty)::int items, sum(i.qty * i.unit_price)::float sales, sum(i.commission)::float commission from invoice_items i join invoices v on v.id = i.invoice_id and v.status = 'paid'
        join staff t on t.id = i.staff_id where v.created_at >= ${s} and v.created_at < ${e} group by 1, 2 order by 4 desc`;
      const [b] = await tx`select count(*)::int total, count(*) filter (where status = 'no_show')::int no_show, count(*) filter (where status = 'cancelled')::int cancelled, count(*) filter (where source = 'app')::int online
        from appointments where starts_at >= ${s} and starts_at < ${e}`;
      const [c] = await tx`select count(distinct v.customer_id)::int seen, count(distinct v.customer_id) filter (where c.created_at >= ${s})::int fresh from invoices v join customers c on c.id = v.customer_id where v.status = 'paid' and v.created_at >= ${s} and v.created_at < ${e}`;
      return { ...t, expenses: x!.n, days, methods, items, staff, bookings: b, customers: c };
    });
  });
  app.get(`${P}/export/:what`, async (req, reply) => {
    const a = await access(req, 'reports');
    const { what } = parse(z.object({ what: z.enum(['customers', 'bills', 'expenses']) }), req.params);
    const rows = await tenant(a.salon.id, async (tx): Promise<readonly any[]> => what === 'customers'
      ? tx`select name, phone, gender, birthday, points, visits, (spent / 100.0)::numeric(12,2) spent, last_visit_at, source, created_at from customers order by created_at desc limit 50000`
      : what === 'bills'
        ? tx`select v.number, v.created_at, c.name customer, (v.subtotal / 100.0)::numeric(12,2) subtotal, (v.discount / 100.0)::numeric(12,2) discount, (v.tax / 100.0)::numeric(12,2) gst, (v.tip / 100.0)::numeric(12,2) tip, (v.total / 100.0)::numeric(12,2) total, v.status from invoices v join customers c on c.id = v.customer_id order by v.number desc limit 50000`
        : tx`select spent_on, category, (amount / 100.0)::numeric(12,2) amount, note from expenses where archived_at is null order by spent_on desc limit 50000`);
    await audit(sys, a.salon.id, a.user.id, 'export', { what, rows: rows.length });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${a.salon.slug}-${what}.csv"`);
    return '\ufeff' + csv(rows);
  });

  // Reviews and gallery
  app.get(`${P}/reviews`, async (req) => {
    const a = await access(req, 'marketing');
    const page = pageOf(req);
    return tenant(a.salon.id, async (tx) => page.wrap(await tx`select r.*, c.name customer, s.name staff from reviews r join customers c on c.id = r.customer_id left join staff s on s.id = r.staff_id order by r.created_at desc limit ${page.size + 1} offset ${page.offset}`));
  });
  app.patch(`${P}/reviews/:id`, async (req) => {
    const a = await access(req, 'marketing');
    const b = parse(z.object({ reply: text(500).optional(), hidden: z.boolean().optional() }).refine((x) => Object.keys(x).length, 'Nothing to save'), req.body);
    const [r] = await tenant(a.salon.id, (tx) => tx`update reviews set ${tx(b as any)} where id = ${idParam(req)} returning id`);
    if (!r) throw notFound('Review');
    await salonChanged(a.salon);
    return { ok: true };
  });
  app.post(`${P}/media`, { config: { rateLimit: { max: 40, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const a = await access(req, 'catalog');
    const file = await (req as any).file();
    if (!file) throw bad('Choose a photo');
    const input: Buffer = await file.toBuffer();
    const img = () => sharp(input, { limitInputPixels: 50_000_000 }).rotate();
    let big, thumb;
    try {
      big = await img().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer({ resolveWithObject: true });
      thumb = await img().resize(400, 400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
    } catch {
      throw bad('This file is not a photo we can read. Use JPG, PNG or WebP.');
    }
    const [m] = await tenant(a.salon.id, async (tx) => {
      const [n] = await tx`select count(*)::int n from media`;
      if (n!.n >= 1000) throw bad('Photo limit reached. Contact support.');
      return tx`insert into media (salon_id, bytes, thumb, width, height) values (${a.salon.id}, ${big.data}, ${thumb}, ${big.info.width}, ${big.info.height}) returning id, width, height`;
    });
    reply.code(201);
    return m;
  });
  app.get(`${P}/gallery`, async (req) => {
    const a = await access(req, 'marketing');
    return tenant(a.salon.id, (tx) => tx`select id, media_id, caption from gallery order by created_at desc`);
  });
  app.post(`${P}/gallery`, async (req, reply) => {
    const a = await access(req, 'marketing');
    const b = parse(z.object({ media_id: uuid, caption: text(100).default('') }), req.body);
    const [g] = await tenant(a.salon.id, async (tx) => {
      const [m] = await tx`select 1 from media where id = ${b.media_id}`;
      if (!m) throw notFound('Photo');
      return tx`insert into gallery ${tx({ ...b, salon_id: a.salon.id })} returning *`;
    });
    await salonChanged(a.salon);
    reply.code(201);
    return g;
  });
  app.delete(`${P}/gallery/:id`, async (req) => {
    const a = await access(req, 'marketing');
    await tenant(a.salon.id, (tx) => tx`delete from gallery where id = ${idParam(req)}`);
    await salonChanged(a.salon);
    return { ok: true };
  });

  // Leads
  app.get(`${P}/leads`, async (req) => {
    const a = await access(req, 'inbox');
    const stage = String((req.query as any).stage ?? '');
    const page = pageOf(req);
    return tenant(a.salon.id, async (tx) => ({
      ...page.wrap(await tx`select * from leads where true ${stage ? tx`and stage = ${stage}` : tx``} order by created_at desc limit ${page.size + 1} offset ${page.offset}`),
      counts: Object.fromEntries((await tx`select stage, count(*)::int n from leads group by 1`).map((r) => [r.stage, r.n])),
    }));
  });
  const leadBody = z.object({ name: nameField, phone: phoneField, interest: text(300).default(''), note: text(500).default(''), source: text(30).default('manual'),
    stage: z.enum(['new', 'contacted', 'follow_up', 'won', 'lost']).default('new'), next_follow_up_at: z.iso.datetime().nullable().default(null) });
  app.post(`${P}/leads`, async (req, reply) => {
    const a = await access(req, 'inbox');
    const b = parse(leadBody, req.body);
    reply.code(201);
    return tenant(a.salon.id, async (tx) => {
      const [l] = await tx`insert into leads ${tx({ ...b, phone: normalPhone(b.phone), salon_id: a.salon.id } as any)} returning *`;
      await automate(tx, a.salon, 'lead_welcome', { leadId: l!.id }, new Date(), `lead_welcome:${l!.id}`);
      await automate(tx, a.salon, 'lead_follow_up', { leadId: l!.id }, new Date(), `lead_follow_up:${l!.id}`);
      return l;
    });
  });
  app.put(`${P}/leads/:id`, async (req) => {
    const a = await access(req, 'inbox');
    const b = parse(leadBody, req.body);
    return tenant(a.salon.id, async (tx) => {
      const phone = normalPhone(b.phone);
      const [l] = await tx`update leads set ${tx({ ...b, phone } as any)} where id = ${idParam(req)} returning *`;
      if (!l) throw notFound('Lead');
      if (b.stage === 'won') {
        const [c] = await tx`select 1 from customers where phone = ${phone}`;
        if (!c) await tx`insert into customers (salon_id, name, phone, source) values (${a.salon.id}, ${b.name}, ${phone}, ${`lead:${b.source}`})`;
      }
      return l;
    });
  });

  // WhatsApp inbox
  app.get(`${P}/inbox`, async (req) => {
    const a = await access(req, 'inbox');
    const page = pageOf(req);
    const q = search(req);
    return tenant(a.salon.id, async (tx) => page.wrap(await tx`select id, phone, name, unread, last_body, last_message_at, last_inbound_at from wa_conversations
      where true ${q ? tx`and (name ilike ${`%${q}%`} or phone like ${`%${q}%`})` : tx``} order by last_message_at desc limit ${page.size + 1} offset ${page.offset}`));
  });
  app.get(`${P}/inbox/:id`, async (req) => {
    const a = await access(req, 'inbox');
    return tenant(a.salon.id, async (tx) => {
      const [c] = await tx`update wa_conversations set unread = 0 where id = ${idParam(req)} returning *`;
      if (!c) throw notFound('Conversation');
      const messages = await tx`select id, direction, kind, body, status, error, created_at from wa_messages where conversation_id = ${c.id} order by created_at desc limit 100`;
      const [customer] = await tx`select id, name, visits from customers where phone = ${c.phone} limit 1`;
      return { ...c, messages: messages.reverse(), customer: customer ?? null };
    });
  });
  app.post(`${P}/messages`, async (req, reply) => {
    const a = await access(req, 'inbox');
    requireFeature(a, 'whatsapp');
    const b = parse(z.object({ phone: phoneField, name: text(80).default(''), body: text(1000).min(1, 'Write a message') }), req.body);
    reply.code(201);
    return idempotent(req, a.user.id, () => tenant(a.salon.id, async (tx) => {
      const m = await sendWhatsApp(tx, a.salon, { ...b, kind: 'chat' });
      if (!m) throw bad('This number cannot get WhatsApp messages', { phone: 'Check the number' });
      await tx`update wa_conversations set bot_paused_until = now() + interval '4 hours' where id = ${m.conversation_id}`;
      return m;
    }));
  });
  // Messages waiting for the owner to send from their own WhatsApp.
  app.get(`${P}/outbox`, async (req) => {
    const a = await access(req, 'inbox');
    const page = pageOf(req);
    return tenant(a.salon.id, async (tx) => page.wrap(await tx`select m.id, m.kind, m.body, m.created_at, c.phone, c.name from wa_messages m join wa_conversations c on c.id = m.conversation_id
      where m.status = 'manual' and m.created_at > now() - interval '3 days' order by m.created_at desc limit ${page.size + 1} offset ${page.offset}`));
  });
  app.post(`${P}/outbox/:id`, async (req) => {
    const a = await access(req, 'inbox');
    const { status } = parse(z.object({ status: z.enum(['sent', 'manual', 'failed']) }), req.body);
    const [m] = await tenant(a.salon.id, (tx) => tx`update wa_messages set status = ${status}, error = ${status === 'failed' ? 'Skipped' : ''} where id = ${idParam(req)} and provider_id is null and (status = 'manual' or (status in ('sent','failed') and ${status} = 'manual')) returning id`);
    if (!m) throw notFound('Message');
    return { ok: true };
  });

  // Automations, auto-replies, campaigns
  app.get(`${P}/automations`, async (req) => {
    const a = await access(req, 'marketing');
    return tenant(a.salon.id, async (tx) => ({ rules: await tx`select kind, enabled, delay_hours, body, wa_template from automations order by array_position(${Object.keys(AUTOMATIONS)}::text[], kind)`, replies: await tx`select * from auto_replies order by is_fallback, created_at` }));
  });
  app.put(`${P}/automations/:kind`, async (req) => {
    const a = await access(req, 'marketing');
    const { kind } = parse(z.object({ kind: z.enum(Object.keys(AUTOMATIONS) as [string]) }), req.params);
    const b = parse(z.object({ enabled: z.boolean(), delay_hours: z.number().int().min(0).max(8760), body: text(900).min(5, 'Write a message'), wa_template: text(100).regex(/^[a-z0-9_]*(:[a-zA-Z_]{2,6})?$/, 'Use the exact template name, like booking_ok or booking_ok:hi').default('') }), req.body);
    await tenant(a.salon.id, (tx) => tx`update automations set ${tx(b)} where kind = ${kind}`);
    return { ok: true };
  });
  const replyBody = z.object({ keywords: z.array(text(30).min(1).toLowerCase()).max(20), reply: text(900).min(2, 'Write a reply'), is_fallback: z.boolean().default(false), enabled: z.boolean().default(true) })
    .refine((r) => r.is_fallback || r.keywords.length, { path: ['keywords'], message: 'Add at least one word' });
  app.post(`${P}/auto-replies`, async (req, reply) => {
    const a = await access(req, 'marketing');
    const b = parse(replyBody, req.body);
    reply.code(201);
    return (await tenant(a.salon.id, (tx) => tx`insert into auto_replies ${tx({ ...b, salon_id: a.salon.id })} returning *`))[0];
  });
  app.put(`${P}/auto-replies/:id`, async (req) => {
    const a = await access(req, 'marketing');
    const [r] = await tenant(a.salon.id, (tx) => tx`update auto_replies set ${tx(parse(replyBody, req.body))} where id = ${idParam(req)} returning *`);
    if (!r) throw notFound('Reply');
    return r;
  });
  app.delete(`${P}/auto-replies/:id`, async (req) => {
    const a = await access(req, 'marketing');
    await tenant(a.salon.id, (tx) => tx`delete from auto_replies where id = ${idParam(req)}`);
    return { ok: true };
  });
  app.get(`${P}/campaigns`, async (req) => {
    const a = await access(req, 'marketing');
    return tenant(a.salon.id, async (tx) => ({
      items: await tx`select * from campaigns order by created_at desc limit 50`,
      segments: Object.fromEntries(await Promise.all(SEGMENTS.map(async (s) => [s, (await tx`select count(*)::int n from customers c where marketing_ok ${segment(tx, s)}`)[0]!.n]))),
    }));
  });
  app.post(`${P}/campaigns`, async (req, reply) => {
    const a = await access(req, 'marketing');
    requireFeature(a, 'campaigns');
    const b = parse(z.object({ name: text(60).min(2, 'Name this campaign'), segment: z.enum(SEGMENTS), body: text(900).min(5, 'Write a message'), wa_template: text(100).regex(/^[a-z0-9_]*(:[a-zA-Z_]{2,6})?$/, 'Use the exact template name').default('') }), req.body);
    reply.code(201);
    return idempotent(req, a.user.id, () => tenant(a.salon.id, async (tx) => {
      const people = await tx`select id from customers c where marketing_ok ${segment(tx, b.segment)} limit 5000`;
      if (!people.length) throw bad('Nobody is in this group yet', { segment: 'Nobody here yet' });
      const [c] = await tx`insert into campaigns ${tx({ ...b, salon_id: a.salon.id, recipients: people.length })} returning *`;
      // Spread out so WhatsApp does not see a burst.
      for (const [i, p] of people.entries()) await enqueue(tx, 'campaign_send', { salonId: a.salon.id, campaignId: c!.id, customerId: p.id }, { runAt: new Date(Date.now() + i * 1000), dedupe: `campaign:${c!.id}:${p.id}` });
      await audit(tx, a.salon.id, a.user.id, 'campaign.sent', { name: b.name, recipients: people.length });
      return c;
    }));
  });
  app.post(`${P}/preview-message`, async (req) => {
    const a = await access(req, 'marketing');
    const { body } = parse(z.object({ body: text(900) }), req.body);
    const vars = { ...baseVars(a.salon, 'Priya'), service: 'Haircut', staff: 'Neha', date: 'Sat, 12 Dec', time: '4:30 pm' };
    return { text: fill(body, vars), params: paramsOf(body, vars) };
  });

  // Settings
  app.put(`${P}/settings`, async (req) => {
    const a = await access(req, 'settings');
    const url = z.union([z.literal(''), z.url({ protocol: /^https?$/, message: 'Enter a full link starting with https://' }).max(400)]);
    const b = parse(z.object({
      name: nameField, tagline: text(90), about: text(1000), phone: phoneField.or(z.literal('')), whatsapp: phoneField.or(z.literal('')), email: z.email('Enter a valid email').or(z.literal('')),
      address: text(200), city: text(60), maps_url: url, instagram: text(60).regex(/^[\w.]*$/, 'Only the username, without @'), logo_media: uuid.nullable(), cover_media: uuid.nullable(),
      theme: z.enum(Object.keys(THEMES) as [string]), gst_number: text(20), gst_pct: z.number().min(0).max(50), hours,
      booking: z.object({ slotMin: z.number().int().refine((n) => [10, 15, 20, 30, 60].includes(n), 'Pick a slot size'), leadMin: z.number().int().min(0).max(10080), maxDays: z.number().int().min(1).max(180), cancelHours: z.number().int().min(0).max(168), autoConfirm: z.boolean() }),
      loyalty: z.object({ earnPer100: z.number().int().min(0).max(100), pointValuePaise: z.number().int().min(1).max(10000), maxRedeemPct: z.number().int().min(0).max(100) }),
    }).partial().refine((x) => Object.keys(x).length, 'Nothing to save'), req.body);
    await tenant(a.salon.id, async (tx) => {
      const data: any = { ...b };
      for (const k of ['hours', 'booking', 'loyalty'] as const) if (b[k]) data[k] = tx.json(b[k] as never);
      for (const k of ['phone', 'whatsapp'] as const) if (b[k]) data[k] = normalPhone(b[k]!);
      await tx`update salons set ${tx(data)}`; // the policy limits this to the current salon
      await audit(tx, a.salon.id, a.user.id, 'settings.updated', { fields: Object.keys(b) });
    });
    await salonChanged(a.salon);
    return { ok: true };
  });
  app.put(`${P}/connect/whatsapp`, async (req) => {
    const a = await access(req, 'secrets');
    const b = parse(z.object({ phoneNumberId: z.string().trim().regex(/^\d{8,25}$/, 'Digits only, from Meta'), token: z.string().trim().min(20, 'Paste the full token').max(600) }), req.body);
    const res = await callOut('WhatsApp', `${env.WA_API}/${b.phoneNumberId}?fields=display_phone_number,verified_name`, { headers: { authorization: `Bearer ${b.token}` } });
    const info = (await res.json().catch(() => ({}))) as { display_phone_number?: string; error?: { message?: string } };
    if (!res.ok || !info.display_phone_number) throw bad(`Meta did not accept this: ${info.error?.message ?? 'check the id and token'}`, { token: 'Not accepted' });
    const [used] = await sys`select 1 from salon_secrets where wa_phone_number_id = ${b.phoneNumberId} and salon_id <> ${a.salon.id}`;
    if (used) throw bad('This WhatsApp number is connected to another salon');
    await sys`insert into salon_secrets (salon_id, wa_phone_number_id, wa_token) values (${a.salon.id}, ${b.phoneNumberId}, ${encrypt(b.token)})
      on conflict (salon_id) do update set wa_phone_number_id = excluded.wa_phone_number_id, wa_token = excluded.wa_token`;
    await audit(sys, a.salon.id, a.user.id, 'whatsapp.connected');
    return { number: info.display_phone_number };
  });
  app.put(`${P}/connect/razorpay`, async (req) => {
    const a = await access(req, 'secrets');
    const b = parse(z.object({ keyId: z.string().trim().regex(/^rzp_(test|live)_\w+$/, 'Starts with rzp_live_ or rzp_test_'), secret: z.string().trim().min(10, 'Paste the key secret').max(100), webhookSecret: z.string().trim().min(8, 'At least 8 characters').max(100) }), req.body);
    const res = await callOut('Razorpay', `${env.RAZORPAY_API}/orders?count=1`, { headers: { authorization: `Basic ${Buffer.from(`${b.keyId}:${b.secret}`).toString('base64')}` } });
    if (!res.ok) throw bad('Razorpay did not accept these keys', { secret: 'Not accepted' });
    await sys`insert into salon_secrets (salon_id, razorpay_key_id, razorpay_secret, razorpay_webhook_secret) values (${a.salon.id}, ${b.keyId}, ${encrypt(b.secret)}, ${encrypt(b.webhookSecret)})
      on conflict (salon_id) do update set razorpay_key_id = excluded.razorpay_key_id, razorpay_secret = excluded.razorpay_secret, razorpay_webhook_secret = excluded.razorpay_webhook_secret`;
    await audit(sys, a.salon.id, a.user.id, 'razorpay.connected');
    await salonChanged(a.salon);
    return { ok: true };
  });
  app.delete(`${P}/connect/:what`, async (req) => {
    const a = await access(req, 'secrets');
    const { what } = parse(z.object({ what: z.enum(['whatsapp', 'razorpay']) }), req.params);
    if (what === 'whatsapp') await sys`update salon_secrets set wa_phone_number_id = null, wa_token = null where salon_id = ${a.salon.id}`;
    else await sys`update salon_secrets set razorpay_key_id = null, razorpay_secret = null, razorpay_webhook_secret = null where salon_id = ${a.salon.id}`;
    await audit(sys, a.salon.id, a.user.id, `${what}.disconnected`);
    await salonChanged(a.salon);
    return { ok: true };
  });
}

export const SEGMENTS = ['all', 'new', 'regular', 'inactive', 'members'] as const;
function segment(tx: Tx, s: string) {
  switch (s) {
    case 'new': return tx`and c.created_at > now() - interval '30 days'`;
    case 'regular': return tx`and c.visits >= 3`;
    case 'inactive': return tx`and c.last_visit_at < now() - interval '45 days'`;
    case 'members': return tx`and exists (select 1 from memberships m where m.customer_id = c.id and m.ends_on >= current_date)`;
    default: return tx``;
  }
}
