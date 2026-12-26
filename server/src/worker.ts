import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Sentry from '@sentry/node';
import { closeDb, sys, tenant } from './db';
import { env } from './env';
import { enqueue } from './jobs';
import { redis } from './kv';
import { appointmentVars, baseVars, fill, paramsOf, sendWhatsApp, type Automation } from './messaging';
import { notify, sendPush, teamOf } from './notify';
import { featureOn, salonById, type Salon } from './salon';
import { addDays, localDate, zoned } from './time';
import { deliver, receive } from './whatsapp';

const log = (level: string, msg: string, extra: object = {}) =>
  console.log(JSON.stringify({ level, time: Date.now(), service: 'worker', msg, ...extra }));
type P = Record<string, any>;
const MARKETING: Automation[] = ['birthday', 'win_back', 'lead_follow_up', 'review_request'];

/** Marketing goes out between 9:00 and 20:00 salon time. Returns when to send instead, or null for now. */
export function quietUntil(salon: Salon, now = new Date()): Date | null {
  const day = localDate(now, salon.timezone);
  const open = zoned(day, 9 * 60, salon.timezone);
  if (now < open) return open;
  return now >= zoned(day, 20 * 60, salon.timezone) ? zoned(addDays(day, 1), 9 * 60, salon.timezone) : null;
}

const handlers: Record<string, (p: P) => Promise<unknown>> = {
  push: (p) => sendPush(p as never),
  wa_send: (p) => deliver(p as never),
  wa_inbound: (p) => receive(p.value),

  async notify_team(p) {
    const salon = await salonById(p.salonId);
    const v = await appointmentVars(salon, p.appointmentId);
    if (!v) return;
    const title = { booked: 'New booking', cancelled: 'Booking cancelled', moved: 'Booking moved' }[p.event as string]!;
    await notify(sys, await teamOf(salon.id, v.a.staff_user), salon.id, {
      title, body: `${v.a.customer}: ${v.vars.service}, ${v.vars.date} ${v.vars.time} with ${v.vars.staff}`,
      url: `/owner/calendar?date=${localDate(v.a.starts_at, salon.timezone)}`,
    });
  },
  async notify_customer(p) {
    const salon = await salonById(p.salonId);
    const v = await appointmentVars(salon, p.appointmentId);
    if (!v) return;
    const title = { confirmed: 'Booking confirmed', cancelled: 'Booking cancelled', moved: 'Booking moved', soon: 'See you soon' }[p.event as string]!;
    await notify(sys, [v.a.user_id], salon.id, {
      title: `${title} at ${salon.name}`, body: `${v.vars.service}, ${v.vars.date} ${v.vars.time} with ${v.vars.staff}`, url: `/s/${salon.slug}/bookings`,
    });
  },
  async reminder(p) {
    const salon = await salonById(p.salonId);
    const v = await appointmentVars(salon, p.appointmentId);
    // Skip if it was cancelled or moved since this was scheduled.
    if (!v || v.a.status !== 'confirmed' || v.a.starts_at.toISOString() !== p.startsAt) return;
    await handlers.notify_customer!({ ...p, event: 'soon' });
    await handlers.automation!({ ...p, kind: 'reminder' });
  },
  async automation(p) {
    const salon = await salonById(p.salonId);
    const kind = p.kind as Automation;
    if (salon.status !== 'active') return;
    const later = MARKETING.includes(kind) ? quietUntil(salon) : null;
    if (later) return enqueue(sys, 'automation', p, { runAt: later });
    const [rule] = await sys`select * from automations where salon_id = ${salon.id} and kind = ${kind} and enabled`;
    if (!rule) return;
    let phone = '', name = '', vars: Record<string, string>, marketingOk = true;
    if (p.appointmentId) {
      const v = await appointmentVars(salon, p.appointmentId);
      if (!v || v.a.status === 'cancelled') return;
      if (kind === 'review_request') {
        if (v.a.status !== 'completed' || !featureOn(salon, 'reviews')) return;
        await notify(sys, [v.a.user_id], salon.id, { title: `How was ${salon.name}?`, body: 'Tap to rate your visit', url: `/s/${salon.slug}/bookings` });
      }
      ({ phone, customer: name } = v.a as never as { phone: string; customer: string });
      vars = v.vars;
    } else {
      const [t] = p.leadId
        ? await sys`select l.name, l.phone, true marketing_ok, null::uuid user_id, l.stage from leads l where l.id = ${p.leadId}`
        : await sys`select name, phone, marketing_ok, user_id, '' stage from customers where id = ${p.customerId}`;
      if (!t || (kind === 'lead_follow_up' && !['new', 'contacted', 'follow_up'].includes(t.stage))) return;
      ({ phone, name } = t as never as { phone: string; name: string });
      marketingOk = t.marketing_ok;
      vars = baseVars(salon, name);
      if (marketingOk && t.user_id) await notify(sys, [t.user_id], salon.id, { title: salon.name, body: fill(rule.body, { ...vars, link: '' }).trim(), url: `/s/${salon.slug}/` });
    }
    if (marketingOk && phone)
      await sendWhatsApp(sys, salon, { phone, name, body: fill(rule.body, vars), kind, template: rule.wa_template, params: paramsOf(rule.body, vars) });
  },
  async campaign_send(p) {
    const salon = await salonById(p.salonId);
    const later = quietUntil(salon);
    if (later) return enqueue(sys, 'campaign_send', p, { runAt: later });
    const [c] = await sys`select * from campaigns where id = ${p.campaignId}`;
    const [t] = await sys`select * from customers where id = ${p.customerId} and marketing_ok`;
    if (!c || !t) return;
    const vars = baseVars(salon, t.name);
    await notify(sys, [t.user_id], salon.id, { title: salon.name, body: fill(c.body, { ...vars, link: '' }).trim(), url: `/s/${salon.slug}/` });
    if (t.phone) await sendWhatsApp(sys, salon, { phone: t.phone, name: t.name, body: fill(c.body, vars), kind: 'campaign', template: c.wa_template, params: paramsOf(c.body, vars) });
  },
};

export async function runDue(limit = 20) {
  const jobs = await sys`update jobs set locked_until = now() + interval '2 minutes', attempts = attempts + 1
    where id in (select id from jobs where done_at is null and failed_at is null and run_at <= now()
      and (locked_until is null or locked_until < now()) order by run_at limit ${limit} for update skip locked) returning *`;
  await Promise.all(jobs.map(async (j) => {
    try {
      const h = handlers[j.kind];
      if (!h) throw new Error(`unknown job ${j.kind}`);
      await h(j.payload);
      await sys`update jobs set done_at = now(), locked_until = null where id = ${j.id}`;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const dead = j.attempts >= 6;
      const wait = Math.min(30 * 2 ** (j.attempts - 1), 3600) * (0.8 + Math.random() * 0.4);
      await sys`update jobs set last_error = ${message.slice(0, 500)}, locked_until = null,
        failed_at = ${dead ? new Date() : null}, run_at = now() + ${wait} * interval '1 second' where id = ${j.id}`;
      if (dead && j.kind === 'wa_send') await sys`update wa_messages set status = 'failed', error = ${message.slice(0, 300)} where id = ${j.payload.messageId} and status = 'queued'`;
      log(dead ? 'error' : 'warn', 'job failed', { job: j.id, kind: j.kind, attempts: j.attempts, error: message });
      if (dead) Sentry.captureException(e, { extra: { job: j.id, kind: j.kind } });
    }
  }));
  return jobs.length;
}

/** Date-based work. Dedupe keys make it safe to run as often as we like, on any number of workers. */
export async function runScheduled(now = new Date()) {
  for (const { id } of await sys`select id from salons where status = 'active'`) {
    const salon = await salonById(id);
    const today = localDate(now, salon.timezone);
    await tenant(id, async (tx) => {
      const rules = new Map((await tx`select kind, delay_hours from automations where enabled`).map((r) => [r.kind, r.delay_hours as number]));
      if (rules.has('birthday'))
        for (const c of await tx`select id from customers where marketing_ok and to_char(birthday, 'MM-DD') = ${today.slice(5)}`)
          await enqueue(tx, 'automation', { salonId: id, kind: 'birthday', customerId: c.id }, { dedupe: `birthday:${c.id}:${today.slice(0, 4)}` });
      if (rules.has('win_back')) {
        const from = new Date(now.getTime() - rules.get('win_back')! * 3600000);
        for (const c of await tx`select id, last_visit_at from customers c where marketing_ok and last_visit_at < ${from}
            and last_visit_at > ${new Date(from.getTime() - 14 * 86400000)}
            and not exists (select 1 from appointments a where a.customer_id = c.id and a.starts_at > now() and a.status in ('pending','confirmed'))`)
          await enqueue(tx, 'automation', { salonId: id, kind: 'win_back', customerId: c.id }, { dedupe: `win_back:${c.id}:${c.last_visit_at.getTime()}` });
      }
    });
    const due = await sys`update leads set next_follow_up_at = null, stage = 'follow_up'
      where salon_id = ${id} and next_follow_up_at <= ${now} and stage not in ('won','lost') returning name, phone`;
    for (const l of due) await notify(sys, await teamOf(id), id, { title: 'Follow up now', body: `${l.name} (${l.phone})`, url: '/owner/leads' });
  }
  await sys`delete from sessions where expires_at < now()`;
  await sys`delete from idempotency where created_at < now() - interval '2 days'`;
  await sys`delete from jobs where done_at < now() - interval '30 days' and (dedupe_key is null or done_at < now() - interval '400 days')`;
  await sys`delete from notifications where created_at < now() - interval '90 days'`;
}

if (require.main === module) {
  if (env.SENTRY_DSN) Sentry.init({ dsn: env.SENTRY_DSN, release: env.RELEASE, environment: env.NODE_ENV });
  let running = true;
  const stop = () => { running = false; };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  (async () => {
    log('info', 'worker started', { release: env.RELEASE });
    let nextScan = 0;
    while (running) {
      try {
        if (Date.now() > nextScan) {
          await runScheduled();
          nextScan = Date.now() + 5 * 60000;
        }
        const n = await runDue();
        writeFileSync(join(tmpdir(), 'worker-beat'), String(Date.now()));
        redis?.set('worker:beat', Date.now(), 'EX', 60).catch(() => {});
        if (!n) await new Promise((r) => setTimeout(r, 1000));
      } catch (e) {
        log('error', 'worker loop', { error: e instanceof Error ? e.message : String(e) });
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    await closeDb();
    redis?.disconnect();
    log('info', 'worker stopped');
  })();
}
