import type { Db, Tx } from './db';
import { sys } from './db';
import { enqueue } from './jobs';
import { featureOn, secretsOf, type Salon } from './salon';
import { publicUrl } from './http';
import { niceDate, niceTime } from './time';

export const AUTOMATIONS = {
  booking_confirmed: { delay: 0, body: 'Hi {name}, your booking at {salon} is confirmed: {service} on {date} at {time} with {staff}. See or change it here: {link}' },
  reminder: { delay: 2, body: 'Hi {name}, see you at {salon} today at {time} for {service}. Need to change it? {link}' },
  review_request: { delay: 3, body: 'Hi {name}, thank you for visiting {salon}. How was it? Rate your visit: {link}' },
  birthday: { delay: 0, body: 'Happy birthday {name}! Treat yourself at {salon} this week. Book here: {link}' },
  win_back: { delay: 1080, body: 'Hi {name}, it has been a while since your last visit to {salon}. Book your next one: {link}' },
  lead_welcome: { delay: 0, body: 'Hi {name}, thanks for contacting {salon}! See our services and book here: {link}' },
  lead_follow_up: { delay: 24, body: 'Hi {name}, still thinking about a visit to {salon}? Pick a time that suits you: {link}' },
} as const;
export type Automation = keyof typeof AUTOMATIONS;

/** Digits only with country code. A bare 10-digit number is taken as Indian. */
export function normalPhone(raw: string) {
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? `91${d}` : d;
}
export const fill = (body: string, vars: Record<string, string>) => body.replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? all);
/** Template variables in order of use: {{1}}, {{2}}… in the template approved by Meta. */
export const paramsOf = (body: string, vars: Record<string, string>) =>
  [...body.matchAll(/\{(\w+)\}/g)].filter((m) => vars[m[1]!] !== undefined).map((m) => vars[m[1]!]!);

export async function sendWhatsApp(tx: Db, salon: Salon, m: {
  phone: string; name?: string; body: string; kind: string; template?: string; params?: string[];
}) {
  if (!featureOn(salon, 'whatsapp')) return null;
  const phone = normalPhone(m.phone);
  if (phone.length < 11) return null;
  const s = await secretsOf(salon.id);
  const status = s.waPhoneId && s.waToken ? 'queued' : 'manual';
  const [c] = await tx`insert into wa_conversations (salon_id, phone, name, last_body) values (${salon.id}, ${phone}, ${m.name ?? ''}, ${m.body})
    on conflict (salon_id, phone) do update set last_body = excluded.last_body, last_message_at = now(),
      name = case when wa_conversations.name = '' then excluded.name else wa_conversations.name end returning id`;
  const [msg] = await tx`insert into wa_messages (salon_id, conversation_id, direction, kind, body, status)
    values (${salon.id}, ${c!.id}, 'out', ${m.kind}, ${m.body}, ${status}) returning *`;
  if (status === 'queued')
    await enqueue(tx, 'wa_send', { messageId: msg!.id, template: m.template ?? '', params: m.params ?? [] }, { dedupe: `wa:${msg!.id}` });
  return msg!;
}

/** Schedules an automation if the salon has it switched on. The worker re-checks everything when it runs. */
export async function automate(
  tx: Tx, salon: Salon, kind: Automation, ref: { appointmentId?: string; customerId?: string; leadId?: string }, base: Date, dedupe?: string,
) {
  if (!featureOn(salon, 'whatsapp')) return;
  const [a] = await tx`select delay_hours from automations where kind = ${kind} and enabled`;
  if (!a) return;
  const runAt = new Date(base.getTime() + a.delay_hours * 3600000);
  await enqueue(tx, 'automation', { salonId: salon.id, kind, ...ref }, { runAt, dedupe });
}

export async function appointmentVars(salon: Salon, id: string) {
  const [a] = await sys`select a.*, c.name customer, c.phone, c.user_id, s.name staff, s.user_id staff_user,
      (select string_agg(i.name, ', ') from appointment_items i where i.appointment_id = a.id) service
    from appointments a join customers c on c.id = a.customer_id join staff s on s.id = a.staff_id
    where a.id = ${id} and a.salon_id = ${salon.id}`;
  if (!a) return null;
  const vars = {
    name: String(a.customer).split(' ')[0]!, salon: salon.name, service: a.service ?? '', staff: a.staff,
    date: niceDate(a.starts_at, salon.timezone), time: niceTime(a.starts_at, salon.timezone),
    link: publicUrl(`/s/${salon.slug}/bookings`),
  };
  return { a, vars };
}
export const baseVars = (salon: Salon, name: string) => ({
  name: name.split(' ')[0] || 'there', salon: salon.name, link: publicUrl(`/s/${salon.slug}/`),
});
export async function seedAutomations(tx: Db, salonId: string) {
  await tx`insert into automations ${tx(Object.entries(AUTOMATIONS).map(([kind, a]) => ({
    salon_id: salonId, kind, delay_hours: a.delay, body: a.body, enabled: kind !== 'win_back',
  })))} on conflict do nothing`;
  await tx`insert into auto_replies ${tx([
    { salon_id: salonId, keywords: ['price', 'rate', 'cost', 'menu', 'kitna'], reply: 'Hi {name}! Our full service menu with prices is here: {link}', is_fallback: false },
    { salon_id: salonId, keywords: ['book', 'booking', 'appointment', 'slot'], reply: 'You can pick your service, stylist and time here: {link}', is_fallback: false },
    { salon_id: salonId, keywords: ['time', 'timing', 'open', 'address', 'location'], reply: 'Our address, map and opening hours are here: {link}', is_fallback: false },
    { salon_id: salonId, keywords: [] as string[], reply: 'Thanks for messaging {salon}! We will reply shortly. To see services and book right away: {link}', is_fallback: true },
  ])}`;
}
