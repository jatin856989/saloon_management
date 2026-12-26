import * as webpush from 'web-push';
import { sys, type Db } from './db';
import { env } from './env';
import { enqueue } from './jobs';

const pushOn = Boolean(env.VAPID_PUBLIC && env.VAPID_PRIVATE);
if (pushOn) webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC, env.VAPID_PRIVATE);

export type Note = { title: string; body: string; url: string };

/** Saves the in-app notification and queues the device push for each person. */
export async function notify(db: Db, userIds: (string | null)[], salonId: string | null, n: Note) {
  for (const userId of new Set(userIds.filter((x): x is string => !!x))) {
    await db`insert into notifications (user_id, salon_id, title, body, url) values (${userId}, ${salonId}, ${n.title}, ${n.body}, ${n.url})`;
    if (pushOn) await enqueue(db, 'push', { userId, ...n });
  }
}
export async function sendPush(p: { userId: string } & Note) {
  if (!pushOn) return;
  const subs = await sys`select * from push_subscriptions where user_id = ${p.userId}`;
  const results = await Promise.allSettled(subs.map((s) =>
    webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
      JSON.stringify({ title: p.title, body: p.body, url: p.url }), { TTL: 86400, timeout: 8000, urgency: 'high' })));
  const errors: unknown[] = [];
  for (const [i, r] of results.entries()) {
    if (r.status === 'fulfilled') continue;
    const code = (r.reason as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) await sys`delete from push_subscriptions where endpoint = ${subs[i]!.endpoint}`;
    else errors.push(r.reason);
  }
  // Retry only if no device got it, so nobody is notified twice.
  if (errors.length && errors.length === subs.length) throw errors[0];
}
/** Owner, managers and front desk, plus the stylist concerned. */
export async function teamOf(salonId: string, stylistUser?: string | null) {
  const rows = await sys`select user_id from staff where salon_id = ${salonId} and archived_at is null and user_id is not null
    and role in ('owner','manager','receptionist')`;
  return [...rows.map((r) => r.user_id as string), stylistUser ?? null];
}
