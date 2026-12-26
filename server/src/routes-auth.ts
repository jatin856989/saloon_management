import type { FastifyInstance } from 'fastify';
import { Secret, TOTP } from 'otpauth';
import { toDataURL } from 'qrcode';
import { z } from 'zod';
import { clearCookie, need, nameField, parse, passwordField, phoneField, startSession } from './ctx';
import { sys } from './db';
import { env } from './env';
import { bad, HttpError, publicUrl } from './http';
import { audit } from './jobs';
import { normalPhone, seedAutomations } from './messaging';
import { checkPassword, decrypt, encrypt, hashPassword, newToken, sha256 } from './security';

const strict = (max: number) => ({ config: { rateLimit: { max: env.NODE_ENV === 'test' ? 1000 : max, timeWindow: '5 minutes' } } });
const totp = (secret: string, label = '') => new TOTP({ issuer: 'Salon', label, secret: Secret.fromBase32(secret) });
let dummy: Promise<string> | null = null;

/** One-time link to set a password. */
export async function passwordLink(userId: string, hours = 72) {
  const token = newToken();
  await sys`insert into password_resets (token_hash, user_id, expires_at) values (${sha256(token)}, ${userId}, ${new Date(Date.now() + hours * 3600000)})`;
  return publicUrl(`/set-password#${token}`);
}
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
export async function createSalon(s: { name: string; city: string; phone: string; slug?: string; status: string }, ownerId: string, ownerName: string) {
  return sys.begin(async (tx) => {
    let slug = slugify(s.slug || s.name);
    if (slug.length < 3) slug = `salon-${slug || newToken().slice(0, 5).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
    const [taken] = await tx`select 1 from salons where slug = ${slug}`;
    if (taken) {
      if (s.slug) throw bad('This link name is taken', { slug: 'Taken, try another' });
      slug = `${slug}-${Math.floor(1000 + Math.random() * 9000)}`;
    }
    const [salon] = await tx`insert into salons (slug, name, city, phone, whatsapp, status, plan_expires_on)
      values (${slug}, ${s.name}, ${s.city}, ${s.phone}, ${s.phone}, ${s.status}, current_date + 30) returning id, slug, name`;
    await tx`insert into staff (salon_id, user_id, name, phone, role, title) values (${salon!.id}, ${ownerId}, ${ownerName}, ${s.phone}, 'owner', 'Owner')`;
    await seedAutomations(tx, salon!.id);
    return salon!;
  });
}

export async function authRoutes(app: FastifyInstance) {
  app.get('/api/me', async (req) => {
    if (!req.user) return { user: null };
    if (req.mfaPending) return { user: null, mfa: true };
    const salons = await sys`select s.id, s.slug, s.name, s.status, s.theme, t.role from staff t join salons s on s.id = t.salon_id
      where t.user_id = ${req.user.id} and t.archived_at is null order by t.created_at`;
    return { user: req.user, salons, vapid: env.VAPID_PUBLIC || null };
  });

  app.post('/api/auth/register', strict(10), async (req, reply) => {
    const b = parse(z.object({ name: nameField, phone: phoneField, password: passwordField }), req.body);
    const phone = normalPhone(b.phone);
    const [u] = await sys`insert into users (phone, name, password_hash) values (${phone}, ${b.name}, ${await hashPassword(b.password)})
      on conflict (phone) do nothing returning id`;
    if (!u) throw bad('This number already has an account. Sign in instead.', { phone: 'Already registered, sign in instead' });
    await startSession(req, reply, u.id, true);
    return { ok: true };
  });

  app.post('/api/auth/register-salon', strict(5), async (req, reply) => {
    const b = parse(z.object({ salon: nameField, city: z.string().trim().min(2, 'Enter your city').max(60) }), req.body);
    const u = need(req);
    const [n] = await sys`select count(*)::int n from staff t join salons s on s.id = t.salon_id where t.user_id = ${u.id} and t.role = 'owner' and s.status = 'pending'`;
    if (n!.n >= 2) throw bad('You already have salons waiting for approval');
    const s = await createSalon({ name: b.salon, city: b.city, phone: u.phone, status: 'pending' }, u.id, u.name);
    await audit(sys, s.id, u.id, 'salon.registered');
    reply.code(201);
    return s;
  });

  app.post('/api/auth/login', strict(20), async (req, reply) => {
    const b = parse(z.object({ phone: phoneField, password: z.string().min(1, 'Enter your password').max(128) }), req.body);
    const phone = normalPhone(b.phone);
    // Per-account limit as well, so rotating IP addresses does not help an attacker.
    const [f] = await sys`select count(*)::int n from audit_log where action = 'login.failed' and meta->>'phone' = ${phone} and created_at > now() - interval '15 minutes'`;
    if (f!.n >= 10) throw new HttpError(429, 'Too many wrong passwords. Try again in 15 minutes.');
    const [u] = await sys`select * from users where phone = ${phone}`;
    dummy ??= hashPassword(newToken());
    const ok = await checkPassword(u && u.password_hash !== '!' ? u.password_hash : await dummy, b.password).catch(() => false);
    if (!ok || !u || u.password_hash === '!') {
      await audit(sys, null, u?.id ?? null, 'login.failed', { phone });
      throw new HttpError(401, 'Wrong number or password');
    }
    if (u.disabled_at) throw new HttpError(403, 'This account is disabled. Contact support.');
    await startSession(req, reply, u.id, !u.totp_enabled);
    return { ok: true, mfa: u.totp_enabled };
  });

  app.post('/api/auth/mfa', strict(10), async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6 digits') }), req.body);
    if (!req.user || !req.mfaPending) throw new HttpError(401, 'Please sign in again');
    await useCode(req.user.id, code, false);
    await sys`delete from sessions where token_hash = ${req.tokenHash}`;
    await startSession(req, reply, req.user.id, true);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.tokenHash) await sys`delete from sessions where token_hash = ${req.tokenHash}`;
    clearCookie(reply);
    return { ok: true };
  });

  app.post('/api/auth/set-password', strict(10), async (req, reply) => {
    const b = parse(z.object({ token: z.string().min(20).max(100), password: passwordField }), req.body);
    const hash = await hashPassword(b.password);
    const user = await sys.begin(async (tx) => {
      const [r] = await tx`update password_resets set used_at = now() where token_hash = ${sha256(b.token)} and used_at is null and expires_at > now() returning user_id`;
      if (!r) throw bad('This link has expired or was already used. Ask for a new one.');
      const [u] = await tx`update users set password_hash = ${hash} where id = ${r.user_id} returning id, totp_enabled`;
      await tx`delete from sessions where user_id = ${r.user_id}`;
      return u!;
    });
    await startSession(req, reply, user.id, !user.totp_enabled);
    return { ok: true, mfa: user.totp_enabled };
  });

  app.post('/api/account/password', strict(10), async (req, reply) => {
    const u = need(req);
    const b = parse(z.object({ current: z.string().max(128), password: passwordField }), req.body);
    const [r] = await sys`select password_hash from users where id = ${u.id}`;
    if (!(await checkPassword(r!.password_hash, b.current).catch(() => false))) throw bad('Current password is wrong', { current: 'Wrong password' });
    await sys`update users set password_hash = ${await hashPassword(b.password)} where id = ${u.id}`;
    await sys`delete from sessions where user_id = ${u.id}`;
    await startSession(req, reply, u.id, true);
    return { ok: true };
  });
  app.patch('/api/account', async (req) => {
    const u = need(req);
    const { name } = parse(z.object({ name: nameField }), req.body);
    await sys`update users set name = ${name} where id = ${u.id}`;
    await sys`update customers set name = ${name} where user_id = ${u.id}`;
    return { ok: true };
  });

  // Two-factor sign-in
  app.post('/api/account/2fa/setup', strict(10), async (req) => {
    const u = need(req);
    if (u.totp_enabled) throw bad('Two-step sign-in is already on');
    const secret = new Secret({ size: 20 }).base32;
    await sys`update users set totp_secret = ${encrypt(secret)} where id = ${u.id}`;
    return { secret, qr: await toDataURL(totp(secret, u.phone).toString(), { margin: 1, width: 220 }) };
  });
  app.post('/api/account/2fa/:action', strict(10), async (req) => {
    const u = need(req);
    const { action } = parse(z.object({ action: z.enum(['enable', 'disable']) }), req.params);
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6 digits') }), req.body);
    await useCode(u.id, code, action === 'enable');
    if (action === 'enable') await sys`update users set totp_enabled = true where id = ${u.id}`;
    else await sys`update users set totp_enabled = false, totp_secret = null where id = ${u.id}`;
    await audit(sys, null, u.id, `2fa.${action}`);
    return { ok: true };
  });

  // Notifications
  app.get('/api/notifications', async (req) => {
    const u = need(req);
    const salon = String((req.query as any).slug ?? '');
    const items = await sys`select n.id, n.title, n.body, n.url, n.read_at, n.created_at from notifications n left join salons s on s.id = n.salon_id
      where n.user_id = ${u.id} ${salon ? sys`and s.slug = ${salon} and n.url like '/s/%'` : sys`and n.url not like '/s/%'`} order by n.created_at desc limit 50`;
    return { items, unread: items.filter((i) => !i.read_at).length };
  });
  app.post('/api/notifications/read', async (req) => {
    const u = need(req);
    await sys`update notifications set read_at = now() where user_id = ${u.id} and read_at is null`;
    return { ok: true };
  });
  app.post('/api/push', async (req) => {
    const u = need(req);
    const b = parse(z.object({
      endpoint: z.url().max(1000).refine((x) => /^https:\/\/([a-z0-9-]+\.)*(googleapis\.com|mozilla\.com|push\.apple\.com|windows\.com)\//.test(x), 'Unknown push service'),
      keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    }), req.body);
    await sys`insert into push_subscriptions (endpoint, user_id, p256dh, auth) values (${b.endpoint}, ${u.id}, ${b.keys.p256dh}, ${b.keys.auth})
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`;
    return { ok: true };
  });
  app.post('/api/push/remove', async (req) => {
    const u = need(req);
    const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
    await sys`delete from push_subscriptions where endpoint = ${endpoint} and user_id = ${u.id}`;
    return { ok: true };
  });
}

/** Each code works once: the matching time step must be newer than the last one used. */
async function useCode(userId: string, code: string, enabling: boolean) {
  const wrong = bad('That code is not right. Check the app and try again.', { code: 'Wrong code' });
  const [f] = await sys`select count(*)::int n from audit_log where action = '2fa.failed' and user_id = ${userId} and created_at > now() - interval '15 minutes'`;
  if (f!.n >= 8) throw new HttpError(429, 'Too many wrong codes. Try again in 15 minutes.');
  const [u] = await sys`select totp_secret, totp_enabled from users where id = ${userId}`;
  if (!u?.totp_secret || (!enabling && !u.totp_enabled)) throw bad('Two-step sign-in is not set up');
  const delta = totp(decrypt(u.totp_secret)).validate({ token: code, window: 1 });
  if (delta === null) {
    await audit(sys, null, userId, '2fa.failed');
    throw wrong;
  }
  const step = Math.floor(Date.now() / 30000) + delta;
  const [ok] = await sys`update users set totp_last_step = ${step} where id = ${userId} and totp_last_step < ${step} returning id`;
  if (!ok) throw bad('That code was already used. Wait for the next one.', { code: 'Already used' });
}
