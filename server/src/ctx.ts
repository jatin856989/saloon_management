import '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sys, type Tx } from './db';
import { env } from './env';
import { bad, HttpError, notFound } from './http';
import { salonById, salonBySlug, type Salon } from './salon';
import { newToken, sha256 } from './security';

export type User = { id: string; name: string; phone: string; is_admin: boolean; totp_enabled: boolean };
declare module 'fastify' {
  interface FastifyRequest { user: User | null; mfaPending: boolean; tokenHash: string | null }
}

/** Validates input and reports problems per field, so forms can show them inline. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[i.path.join('.') || 'form'] ??= i.message;
  throw bad(Object.values(fields)[0] ?? 'Check the form', fields);
}
export const uuid = z.uuid('Invalid id');
export const idParam = (req: FastifyRequest, k = 'id') => parse(z.object({ [k]: uuid }), { [k]: (req.params as any)[k] })[k] as string;
export const phoneField = z.string().trim().refine((p) => /^\+?[\d\s-]{10,16}$/.test(p) && p.replace(/\D/g, '').length >= 10, 'Enter a valid mobile number');
export const nameField = z.string().trim().min(2, 'Enter a name').max(80, 'Too long');
export const passwordField = z.string().min(8, 'Use at least 8 characters').max(128, 'Too long');
export const dateField = z.iso.date('Pick a date');
export const paise = z.number().int().min(0, 'Cannot be negative').max(100_000_000, 'Too large');

const secure = env.PUBLIC_URL.startsWith('https');
const COOKIE = secure ? '__Host-sid' : 'sid';
const DAYS = 30;
export async function startSession(req: FastifyRequest, reply: FastifyReply, userId: string, mfaOk: boolean) {
  const token = newToken();
  const maxAge = mfaOk ? DAYS * 86400 : 600;
  await sys`insert into sessions (token_hash, user_id, mfa_ok, user_agent, expires_at)
    values (${sha256(token)}, ${userId}, ${mfaOk}, ${(req.headers['user-agent'] ?? '').slice(0, 200)}, ${new Date(Date.now() + maxAge * 1000)})`;
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, secure, sameSite: 'lax', maxAge });
}
export const clearCookie = (reply: FastifyReply) => reply.clearCookie(COOKIE, { path: '/', httpOnly: true, secure, sameSite: 'lax' });
export async function loadSession(req: FastifyRequest) {
  req.user = null;
  req.mfaPending = false;
  req.tokenHash = null;
  const token = req.cookies[COOKIE];
  if (!token) return;
  const h = sha256(token);
  const [r] = await sys`select u.id, u.name, u.phone, u.is_admin, u.totp_enabled, s.mfa_ok from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${h} and s.expires_at > now() and u.disabled_at is null`;
  if (!r) return;
  const { mfa_ok, ...user } = r;
  req.user = user as User;
  req.mfaPending = !mfa_ok;
  req.tokenHash = h;
}
export function need(req: FastifyRequest): User {
  if (!req.user || req.mfaPending) throw new HttpError(401, 'Please sign in');
  return req.user;
}
export function needAdmin(req: FastifyRequest): User {
  const u = need(req);
  if (!u.is_admin) throw new HttpError(403, 'Only the platform team can do this');
  return u;
}

// Role-based access inside a salon.
export type Perm = 'own_calendar' | 'calendar' | 'billing' | 'customers' | 'inbox' | 'marketing' | 'catalog' | 'staff' | 'reports' | 'settings' | 'secrets' | 'void';
const desk: Perm[] = ['own_calendar', 'calendar', 'billing', 'customers', 'inbox'];
const manager: Perm[] = [...desk, 'marketing', 'catalog', 'staff', 'reports', 'settings', 'void'];
export const ROLE_PERMS: Record<string, Perm[]> = { stylist: ['own_calendar'], receptionist: desk, manager, owner: [...manager, 'secrets'] };
export type Access = { salon: Salon; user: User; role: string; staffId: string | null; perms: Perm[] };

export async function access(req: FastifyRequest, perm: Perm): Promise<Access> {
  const user = need(req);
  const salonId = idParam(req, 'salonId');
  const [m] = await sys`select id, role from staff where salon_id = ${salonId} and user_id = ${user.id} and archived_at is null`;
  const role = user.is_admin ? 'owner' : m?.role;
  if (!role) throw notFound('Salon');
  const perms = ROLE_PERMS[role] ?? [];
  if (!perms.includes(perm)) throw new HttpError(403, 'Your role does not allow this. Ask the salon owner.');
  const salon = await salonById(salonId);
  if (salon.status === 'suspended' && !user.is_admin) throw new HttpError(403, 'This salon is suspended. Contact support.');
  return { salon, user, role, staffId: m?.id ?? null, perms };
}
export const slugSalon = (req: FastifyRequest) => salonBySlug(String((req.params as any).slug));

export async function customerOf(tx: Tx, salon: Salon, user: User, source = 'app') {
  const [c] = await tx`select * from customers where user_id = ${user.id}`;
  if (c) return c;
  const [n] = await tx`insert into customers (salon_id, user_id, name, phone, source) values (${salon.id}, ${user.id}, ${user.name}, ${user.phone}, ${source})
    on conflict (salon_id, user_id) do update set user_id = excluded.user_id returning *`;
  return n!;
}

/** Same key + same request returns the first answer, so a double tap or a retry never bills or books twice. */
export async function idempotent<T>(req: FastifyRequest, userId: string, fn: () => Promise<T>): Promise<T> {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 8 || key.length > 100) throw bad('Idempotency-Key header is required');
  const h = sha256(`${req.method} ${req.url} ${JSON.stringify(req.body)}`);
  const [mine] = await sys`insert into idempotency (user_id, key, request_hash) values (${userId}, ${key}, ${h}) on conflict do nothing returning key`;
  if (!mine) {
    const [old] = await sys`select * from idempotency where user_id = ${userId} and key = ${key}`;
    if (old && old.request_hash !== h) throw new HttpError(422, 'This key was already used for another request');
    if (old?.response) return old.response as T;
    throw new HttpError(409, 'Already working on it, one moment');
  }
  let done: T;
  try {
    done = await fn();
  } catch (e) {
    await sys`delete from idempotency where user_id = ${userId} and key = ${key}`;
    throw e;
  }
  await sys`update idempotency set response = ${sys.json(JSON.parse(JSON.stringify(done)))} where user_id = ${userId} and key = ${key}`;
  return done;
}
export const pageOf = (req: FastifyRequest, size = 30) => {
  const page = Math.max(0, Math.min(10000, Number((req.query as any).page) || 0));
  return { size, offset: page * size, wrap: <T>(rows: readonly T[]) => ({ items: rows.slice(0, size), next: rows.length > size ? page + 1 : null }) };
};
export const search = (req: FastifyRequest) => String((req.query as any).q ?? '').trim().slice(0, 60).replace(/[%_\\]/g, '\\$&');
