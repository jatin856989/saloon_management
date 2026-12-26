import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dateField, idParam, nameField, needAdmin, pageOf, parse, phoneField, search } from './ctx';
import { sys } from './db';
import { env } from './env';
import { bad, notFound } from './http';
import { audit } from './jobs';
import { forget, redis } from './kv';
import { latency } from './metrics';
import { normalPhone } from './messaging';
import { notify, teamOf } from './notify';
import { createSalon, passwordLink, slugify } from './routes-auth';
import { FEATURES, salonChanged } from './salon';

export async function adminRoutes(app: FastifyInstance) {
  app.get('/api/admin/stats', async (req) => {
    needAdmin(req);
    const [r] = await sys`select (select count(*) from salons where status = 'active')::int active, (select count(*) from salons where status = 'pending')::int pending,
      (select count(*) from salons where plan_expires_on < current_date + 7 and status = 'active')::int expiring, (select count(*) from customers)::int customers,
      (select count(*) from appointments where created_at > now() - interval '30 days')::int bookings30, (select coalesce(sum(total), 0) from invoices where status = 'paid' and created_at > now() - interval '30 days')::float revenue30`;
    return r;
  });
  app.get('/api/admin/salons', async (req) => {
    needAdmin(req);
    const q = search(req);
    const status = String((req.query as any).status ?? '');
    const page = pageOf(req);
    return page.wrap(await sys`select s.id, s.slug, s.name, s.city, s.phone, s.status, s.plan, s.plan_expires_on, s.website_url, s.features, s.logo_media, s.theme, s.created_at,
        (select count(*) from customers c where c.salon_id = s.id)::int customers, (select count(*) from appointments a where a.salon_id = s.id and a.created_at > now() - interval '30 days')::int bookings30,
        (select t.name || ' · ' || t.phone from staff t where t.salon_id = s.id and t.role = 'owner' order by t.created_at limit 1) owner
      from salons s where true ${q ? sys`and (s.name ilike ${`%${q}%`} or s.slug ilike ${`%${q}%`} or s.city ilike ${`%${q}%`})` : sys``} ${status ? sys`and s.status = ${status}` : sys``}
      order by (s.status = 'pending') desc, s.created_at desc limit ${page.size + 1} offset ${page.offset}`);
  });
  app.post('/api/admin/salons', async (req, reply) => {
    const u = needAdmin(req);
    const b = parse(z.object({ name: nameField, city: z.string().trim().min(2, 'Enter the city').max(60), slug: z.string().trim().max(40).default(''), ownerName: nameField, ownerPhone: phoneField }), req.body);
    if (b.slug && slugify(b.slug) !== b.slug) throw bad('Use small letters, numbers and dashes', { slug: 'Small letters, numbers and dashes' });
    const phone = normalPhone(b.ownerPhone);
    const [n] = await sys`insert into users (phone, name, password_hash) values (${phone}, ${b.ownerName}, '!') on conflict (phone) do nothing returning id`;
    const ownerId = n?.id ?? (await sys`select id from users where phone = ${phone}`)[0]!.id;
    const salon = await createSalon({ name: b.name, city: b.city, phone, slug: b.slug || undefined, status: 'active' }, ownerId, b.ownerName);
    await audit(sys, salon.id, u.id, 'salon.created');
    reply.code(201);
    return { ...salon, link: n ? await passwordLink(ownerId) : null };
  });
  app.patch('/api/admin/salons/:id', async (req) => {
    const u = needAdmin(req);
    const id = idParam(req);
    const b = parse(z.object({
      status: z.enum(['pending', 'active', 'suspended']), plan: z.enum(['trial', 'basic', 'pro']), plan_expires_on: dateField.nullable(),
      website_url: z.union([z.literal(''), z.url({ protocol: /^https?$/, message: 'Full link starting with https://' }).max(400)]),
      slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'Small letters, numbers and dashes'), features: z.partialRecord(z.enum(FEATURES), z.boolean()),
    }).partial().refine((x) => Object.keys(x).length, 'Nothing to save'), req.body);
    const [old] = await sys`select slug, status, name from salons where id = ${id}`;
    if (!old) throw notFound('Salon');
    if (b.slug && b.slug !== old.slug && (await sys`select 1 from salons where slug = ${b.slug}`).length) throw bad('This link name is taken', { slug: 'Taken' });
    await sys`update salons set ${sys({ ...b, ...(b.features ? { features: sys.json(b.features) } : {}) } as any)} where id = ${id}`;
    await forget(`salon:slug:${old.slug}`);
    await salonChanged({ id });
    await audit(sys, id, u.id, 'salon.changed', b);
    if (b.status === 'active' && old.status === 'pending') await notify(sys, await teamOf(id), id, { title: `${old.name} is live`, body: 'Your salon is approved. Share your QR code with customers.', url: '/owner/share' });
    return { ok: true };
  });

  app.get('/api/admin/users', async (req) => {
    needAdmin(req);
    const q = search(req);
    const digits = q.replace(/\D/g, '');
    const page = pageOf(req);
    return page.wrap(await sys`select u.id, u.name, u.phone, u.is_admin, u.totp_enabled, u.disabled_at, u.created_at,
        (select string_agg(s.name || ' (' || t.role || ')', ', ') from staff t join salons s on s.id = t.salon_id where t.user_id = u.id and t.archived_at is null) works_at
      from users u where true ${q ? sys`and (u.name ilike ${`%${q}%`} ${digits.length > 2 ? sys`or u.phone like ${`%${digits}%`}` : sys``})` : sys``} order by u.created_at desc limit ${page.size + 1} offset ${page.offset}`);
  });
  app.post('/api/admin/users/:id/:action', async (req) => {
    const u = needAdmin(req);
    const id = idParam(req);
    const { action } = parse(z.object({ action: z.enum(['reset-password', 'reset-2fa', 'disable', 'enable']) }), { action: (req.params as any).action });
    const [t] = await sys`select id, name from users where id = ${id}`;
    if (!t) throw notFound('User');
    if (id === u.id && action !== 'reset-password') throw bad('You cannot do this to your own account');
    let link: string | null = null;
    if (action === 'reset-password') link = await passwordLink(id, 24);
    if (action === 'reset-2fa') await sys`update users set totp_enabled = false, totp_secret = null where id = ${id}`;
    if (action === 'disable') {
      await sys`update users set disabled_at = now() where id = ${id}`;
      await sys`delete from sessions where user_id = ${id}`;
    }
    if (action === 'enable') await sys`update users set disabled_at = null where id = ${id}`;
    await audit(sys, null, u.id, `user.${action}`, { user: t.name, id });
    return { ok: true, link };
  });

  app.get('/api/admin/audit', async (req) => {
    needAdmin(req);
    const page = pageOf(req, 50);
    return page.wrap(await sys`select l.id::text, l.action, l.meta, l.created_at, u.name "user", s.name salon from audit_log l left join users u on u.id = l.user_id left join salons s on s.id = l.salon_id order by l.id desc limit ${page.size + 1} offset ${page.offset}`);
  });
  app.get('/api/admin/health', async (req) => {
    needAdmin(req);
    const t = Date.now();
    const [j] = await sys`select count(*) filter (where done_at is null and failed_at is null and run_at <= now())::int waiting, count(*) filter (where done_at is null and failed_at is null and run_at > now())::int scheduled,
      count(*) filter (where failed_at is not null)::int failed, count(*) filter (where done_at > now() - interval '1 day')::int done from jobs`;
    const dbMs = Date.now() - t;
    const beat = Number(await redis?.get('worker:beat').catch(() => 0)) || 0;
    const failures = await sys`select id::text, kind, last_error, failed_at from jobs where failed_at is not null order by failed_at desc limit 20`;
    return { release: env.RELEASE, dbMs, redis: redis ? redis.status === 'ready' : null, workerSeconds: beat ? Math.round((Date.now() - beat) / 1000) : null, jobs: j, failures, latency: await latency(),
      whatsappWebhook: Boolean(env.WA_APP_SECRET && env.WA_VERIFY_TOKEN), push: Boolean(env.VAPID_PUBLIC) };
  });
  app.post('/api/admin/jobs/retry', async (req) => {
    const u = needAdmin(req);
    const r = await sys`update jobs set failed_at = null, attempts = 0, run_at = now() where failed_at is not null returning id`;
    await audit(sys, null, u.id, 'jobs.retried', { count: r.length });
    return { count: r.length };
  });
}
