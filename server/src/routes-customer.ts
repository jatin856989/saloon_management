import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertCustomerCanChange, createAppointment, findSlots, reschedule, setStatus } from './booking';
import { quote } from './billing';
import { customerOf, dateField, idempotent, idParam, nameField, need, pageOf, parse, phoneField, slugSalon, uuid } from './ctx';
import { sys, tenant } from './db';
import { env } from './env';
import { bad, callOut, HttpError, notFound } from './http';
import { audit } from './jobs';
import { cached } from './kv';
import { automate, normalPhone } from './messaging';
import { notify, teamOf } from './notify';
import { featureOn, FEATURES, secretsOf, type Salon } from './salon';
import { decrypt, hmacMatches } from './security';
import { localDate } from './time';

const serviceIds = z.array(uuid).min(1, 'Pick at least one service').max(10);

async function home(salon: Salon) {
  return cached(`home:${salon.id}`, 60, () => tenant(salon.id, async (tx) => {
    const today = localDate(new Date(), salon.timezone);
    const services = await tx`select id, category, name, description, duration_min, price, audience, image_media from services where archived_at is null order by category, price`;
    const staff = await tx`select s.id, s.name, s.title, s.photo_media,
        (select round(avg(r.rating), 1)::float from reviews r where r.staff_id = s.id and not r.hidden) rating,
        coalesce((select array_agg(x.service_id) from staff_services x where x.staff_id = s.id), '{}') service_ids
      from staff s where s.archived_at is null and s.bookable order by s.created_at`;
    const gallery = await tx`select id, media_id, caption from gallery order by created_at desc limit 24`;
    const offers = await tx`select code, description, kind, value, min_amount, max_discount, ends_on from coupons
      where archived_at is null and is_public and (ends_on is null or ends_on >= ${today}) and (usage_limit is null or used < usage_limit) order by created_at desc limit 10`;
    const plans = await tx`select id, name, description, price, validity_days, discount_pct::float from membership_plans where archived_at is null order by price`;
    const reviews = await tx`select r.id, r.rating, r.comment, r.reply, r.created_at, split_part(c.name, ' ', 1) name
      from reviews r join customers c on c.id = r.customer_id where not r.hidden order by r.created_at desc limit 20`;
    const [score] = await tx`select round(avg(rating), 1)::float avg, count(*)::int count from reviews where not hidden`;
    const s = await secretsOf(salon.id);
    const { id, slug, name, tagline, about, phone, whatsapp, address, city, maps_url, instagram, website_url, logo_media, cover_media, theme, timezone, hours, booking, loyalty, gst_pct } = salon;
    const on = Object.fromEntries(FEATURES.map((f) => [f, featureOn(salon, f)]));
    return {
      salon: { id, slug, name, tagline, about, phone, whatsapp, address, city, maps_url, instagram, website_url, logo_media, cover_media, theme, timezone, hours, booking, loyalty, gst_pct,
        features: { ...on, online_payments: on.online_payments && Boolean(s.rzpKey && s.rzpSecret) } },
      services, staff, gallery: on.gallery ? gallery : [], offers, plans: on.memberships ? plans : [], reviews: on.reviews ? reviews : [], score,
    };
  }));
}

export async function customerRoutes(app: FastifyInstance) {
  app.get('/api/s/:slug', async (req) => home(await slugSalon(req)));

  app.get('/api/s/:slug/slots', async (req) => {
    const salon = await slugSalon(req);
    const raw = req.query as any;
    const q = parse(z.object({ date: dateField, services: serviceIds, staff: uuid.optional(), booking: uuid.optional() }),
      { ...raw, services: String(raw.services ?? '').split(',').filter(Boolean), staff: raw.staff || undefined, booking: raw.booking || undefined });
    return tenant(salon.id, async (tx) => {
      let ignore: string | undefined;
      if (q.booking && req.user) {
        const [own] = await tx`select a.id from appointments a join customers c on c.id = a.customer_id where a.id = ${q.booking} and c.user_id = ${req.user.id}`;
        ignore = own?.id;
      }
      return findSlots(tx, salon, { date: q.date, serviceIds: q.services, staffId: q.staff, ignoreAppointment: ignore });
    });
  });

  // Enquiry form: works without an account.
  app.post('/api/s/:slug/enquiry', { config: { rateLimit: { max: env.NODE_ENV === 'test' ? 1000 : 5, timeWindow: '10 minutes' } } }, async (req) => {
    const salon = await slugSalon(req);
    const b = parse(z.object({ name: nameField, phone: phoneField, interest: z.string().trim().max(300).default(''), source: z.string().trim().max(30).regex(/^[\w-]*$/).default('app') }), req.body);
    const phone = normalPhone(b.phone);
    const isNew = await tenant(salon.id, async (tx) => {
      const [open] = await tx`select id from leads where phone = ${phone} and stage not in ('won','lost')`;
      if (open) {
        await tx`update leads set interest = ${b.interest || 'Asked again'} where id = ${open.id}`;
        return false;
      }
      const [l] = await tx`insert into leads (salon_id, name, phone, source, interest) values (${salon.id}, ${b.name}, ${phone}, ${b.source || 'app'}, ${b.interest}) returning id`;
      await automate(tx, salon, 'lead_welcome', { leadId: l!.id }, new Date(), `lead_welcome:${l!.id}`);
      await automate(tx, salon, 'lead_follow_up', { leadId: l!.id }, new Date(), `lead_follow_up:${l!.id}`);
      return true;
    });
    if (isNew) await notify(sys, await teamOf(salon.id), salon.id, { title: 'New enquiry', body: `${b.name}: ${b.interest || 'wants a call back'}`, url: '/owner/leads' });
    return { ok: true };
  });

  app.get('/api/s/:slug/me', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    return tenant(salon.id, async (tx) => {
      const c = await customerOf(tx, salon, user);
      const today = localDate(new Date(), salon.timezone);
      const favorites = await tx`select service_id from favorites where customer_id = ${c.id}`;
      const [membership] = await tx`select p.name, m.discount_pct::float, m.ends_on from memberships m join membership_plans p on p.id = m.plan_id
        where m.customer_id = ${c.id} and m.ends_on >= ${today} order by m.discount_pct desc, m.ends_on desc limit 1`;
      return { id: c.id, name: c.name, points: c.points, birthday: c.birthday, gender: c.gender, marketing_ok: c.marketing_ok, favorites: favorites.map((f) => f.service_id), membership: membership ?? null };
    });
  });
  app.patch('/api/s/:slug/me', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const b = parse(z.object({ birthday: dateField.nullable().optional(), gender: z.enum(['', 'female', 'male', 'other']).optional(), marketing_ok: z.boolean().optional() }).refine((x) => Object.keys(x).length, 'Nothing to save'), req.body);
    await tenant(salon.id, async (tx) => {
      const c = await customerOf(tx, salon, user);
      await tx`update customers set ${tx(b as any)} where id = ${c.id}`;
    });
    return { ok: true };
  });
  app.put('/api/s/:slug/favorites/:id', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const id = idParam(req);
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    await tenant(salon.id, async (tx) => {
      const c = await customerOf(tx, salon, user);
      if (on) {
        const [s] = await tx`select 1 from services where id = ${id}`;
        if (!s) throw notFound('Service');
        await tx`insert into favorites (salon_id, customer_id, service_id) values (${salon.id}, ${c.id}, ${id}) on conflict do nothing`;
      } else await tx`delete from favorites where customer_id = ${c.id} and service_id = ${id}`;
    });
    return { ok: true };
  });

  app.get('/api/s/:slug/bookings', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const page = pageOf(req, 15);
    return tenant(salon.id, async (tx) => {
      const c = await customerOf(tx, salon, user);
      // One query with aggregates instead of one per booking.
      const rows = await tx`select a.id, a.starts_at, a.ends_at, a.status, a.total, a.note, a.cancelled_by, a.staff_id, s.name staff, s.photo_media,
          (select json_agg(json_build_object('id', i.service_id, 'name', i.name, 'price', i.price)) from appointment_items i where i.appointment_id = a.id) items,
          (select json_build_object('rating', r.rating, 'comment', r.comment, 'reply', r.reply) from reviews r where r.appointment_id = a.id) review,
          (select json_build_object('id', v.id, 'number', v.number, 'total', v.total) from invoices v where v.appointment_id = a.id and v.status = 'paid') invoice,
          exists (select 1 from payments p where p.appointment_id = a.id and p.status = 'paid') prepaid
        from appointments a join staff s on s.id = a.staff_id where a.customer_id = ${c.id}
        order by a.starts_at desc limit ${page.size + 1} offset ${page.offset}`;
      return page.wrap(rows);
    });
  });
  app.post('/api/s/:slug/bookings', { config: { rateLimit: { max: env.NODE_ENV === 'test' ? 1000 : 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const b = parse(z.object({ serviceIds, staffId: uuid.nullish(), startsAt: z.iso.datetime(), note: z.string().trim().max(300).default('') }), req.body);
    reply.code(201);
    return idempotent(req, user.id, () => tenant(salon.id, async (tx) => {
      const c = await customerOf(tx, salon, user);
      const [n] = await tx`select count(*)::int n from appointments where customer_id = ${c.id} and status in ('pending','confirmed') and starts_at > now()`;
      if (n!.n >= 5) throw bad('You already have 5 upcoming bookings here');
      return createAppointment(tx, salon, { ...b, customerId: c.id, source: 'app', bySalon: false });
    }));
  });
  const own = async (tx: any, userId: string, id: string) => {
    const [a] = await tx`select a.* from appointments a join customers c on c.id = a.customer_id where a.id = ${id} and c.user_id = ${userId}`;
    if (!a) throw notFound('Booking');
    return a;
  };
  app.post('/api/s/:slug/bookings/:id/cancel', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const { reason } = parse(z.object({ reason: z.string().trim().max(200).default('') }), req.body ?? {});
    return tenant(salon.id, async (tx) => {
      const a = await own(tx, user.id, idParam(req));
      if (!['pending', 'confirmed'].includes(a.status)) throw bad('Only upcoming bookings can be cancelled');
      assertCustomerCanChange(salon, a.starts_at);
      return setStatus(tx, salon, a.id, 'cancelled', 'customer', reason);
    });
  });
  // Undo: only for the customer's own cancellation, and only back to the status it had.
  app.post('/api/s/:slug/bookings/:id/restore', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    return tenant(salon.id, async (tx) => {
      const a = await own(tx, user.id, idParam(req));
      if (a.status !== 'cancelled' || a.cancelled_by !== 'customer') throw bad('This booking cannot be brought back');
      assertCustomerCanChange(salon, a.starts_at);
      return setStatus(tx, salon, a.id, a.status_before, 'customer');
    });
  });
  app.post('/api/s/:slug/bookings/:id/move', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const b = parse(z.object({ startsAt: z.iso.datetime(), staffId: uuid.nullish() }), req.body);
    return tenant(salon.id, async (tx) => {
      const a = await own(tx, user.id, idParam(req));
      assertCustomerCanChange(salon, a.starts_at);
      return reschedule(tx, salon, a.id, b.startsAt, b.staffId ?? null, false);
    });
  });
  app.post('/api/s/:slug/bookings/:id/review', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    if (!featureOn(salon, 'reviews')) throw bad('Reviews are switched off');
    const b = parse(z.object({ rating: z.number().int().min(1, 'Tap a star').max(5), comment: z.string().trim().max(600).default('') }), req.body);
    await tenant(salon.id, async (tx) => {
      const a = await own(tx, user.id, idParam(req));
      if (a.status !== 'completed') throw bad('You can review after your visit');
      await tx`insert into reviews (salon_id, customer_id, appointment_id, staff_id, rating, comment) values (${salon.id}, ${a.customer_id}, ${a.id}, ${a.staff_id}, ${b.rating}, ${b.comment})
        on conflict (appointment_id) do update set rating = excluded.rating, comment = excluded.comment`;
    });
    await notify(sys, await teamOf(salon.id), salon.id, { title: `${b.rating}-star review`, body: b.comment || user.name, url: '/owner/reviews' });
    return { ok: true };
  });

  app.get('/api/s/:slug/invoices/:id', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    return tenant(salon.id, async (tx) => {
      const [inv] = await tx`select v.*, c.name customer, c.phone from invoices v join customers c on c.id = v.customer_id where v.id = ${idParam(req)} and c.user_id = ${user.id}`;
      if (!inv) throw notFound('Bill');
      const items = await tx`select kind, name, qty, unit_price from invoice_items where invoice_id = ${inv.id}`;
      const payments = await tx`select method, amount from payments where invoice_id = ${inv.id} and status = 'paid'`;
      return { ...inv, items, payments, salon: { name: salon.name, address: salon.address, city: salon.city, phone: salon.phone, gst_number: salon.gst_number } };
    });
  });

  // Online payment for a booking, straight into the salon's own Razorpay account.
  app.post('/api/s/:slug/bookings/:id/pay', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const id = idParam(req);
    const s = await secretsOf(salon.id);
    if (!featureOn(salon, 'online_payments') || !s.rzpKey || !s.rzpSecret) throw bad('This salon does not take online payments yet');
    return idempotent(req, user.id, async () => {
      const amount = await tenant(salon.id, async (tx) => {
        const a = await own(tx, user.id, id);
        if (!['pending', 'confirmed'].includes(a.status)) throw bad('This booking cannot be paid online');
        const [paid] = await tx`select 1 from payments where appointment_id = ${id} and status = 'paid'`;
        if (paid) throw bad('Already paid');
        const items = await tx`select service_id from appointment_items where appointment_id = ${id}`;
        return (await quote(tx, salon, { customerId: a.customer_id, items: items.map((i) => ({ kind: 'service' as const, refId: i.service_id, qty: 1 })) })).total;
      });
      const res = await callOut(`Razorpay`, `${env.RAZORPAY_API}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${s.rzpKey}:${decrypt(s.rzpSecret!)}`).toString('base64')}` },
        body: JSON.stringify({ amount, currency: 'INR', receipt: id.slice(0, 36), payment_capture: 1 }),
      });
      const order = (await res.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
      if (!res.ok || !order.id) throw new HttpError(502, `Payment could not start: ${order.error?.description ?? res.status}`);
      await tenant(salon.id, (tx) => tx`insert into payments (salon_id, appointment_id, method, amount, status, provider_order_id) values (${salon.id}, ${id}, 'online', ${amount}, 'created', ${order.id!})`);
      return { orderId: order.id, amount, key: s.rzpKey };
    });
  });
  app.post('/api/s/:slug/pay/verify', async (req) => {
    const salon = await slugSalon(req);
    const user = need(req);
    const b = parse(z.object({ razorpay_order_id: z.string().max(60), razorpay_payment_id: z.string().max(60), razorpay_signature: z.string().max(200) }), req.body);
    const s = await secretsOf(salon.id);
    if (!s.rzpSecret || !hmacMatches(decrypt(s.rzpSecret), `${b.razorpay_order_id}|${b.razorpay_payment_id}`, b.razorpay_signature)) {
      await audit(sys, salon.id, user.id, 'payment.bad_signature');
      throw bad('This payment could not be verified. If money was taken, the salon will see it shortly.');
    }
    await markPaid(salon.id, b.razorpay_order_id, b.razorpay_payment_id);
    return { ok: true };
  });
}

/** Called by the customer's browser and by the webhook; whichever comes first counts, the other does nothing. */
export async function markPaid(salonId: string, orderId: string, paymentId: string, amount?: number) {
  const [p] = await sys`update payments set status = 'paid', provider_payment_id = ${paymentId}
    where provider_order_id = ${orderId} and salon_id = ${salonId} and status <> 'paid' ${amount === undefined ? sys`` : sys`and amount = ${amount}`} returning amount`;
  if (p) await notify(sys, await teamOf(salonId), salonId, { title: 'Payment received', body: `₹${p.amount / 100} paid online`, url: '/owner/bills' });
}
