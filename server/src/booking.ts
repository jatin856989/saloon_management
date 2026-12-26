import type { Tx } from './db';
import { bad, HttpError, notFound } from './http';
import { enqueue } from './jobs';
import { featureOn, type Hours, type Salon } from './salon';
import { addDays, fromMin, localDate, toMin, weekday, zoned } from './time';
import { automate } from './messaging';

export type Slot = { time: string; startsAt: string; staffIds: string[] };
export const ACTIVE = ['pending', 'confirmed', 'in_service', 'completed'];

async function pickServices(tx: Tx, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = await tx`select id, name, price, duration_min from services where id in ${tx(unique)} and archived_at is null`;
  if (rows.length !== unique.length) throw bad('One of these services is no longer available');
  return rows as unknown as { id: string; name: string; price: number; duration_min: number }[];
}
/** Stylists who can do every chosen service. A stylist with no services listed does all of them. */
async function eligibleStaff(tx: Tx, serviceIds: string[], staffId?: string | null) {
  return (await tx`
    select s.id, s.hours from staff s
    where s.archived_at is null and s.bookable ${staffId ? tx`and s.id = ${staffId}` : tx``}
      and (not exists (select 1 from staff_services x where x.staff_id = s.id)
        or (select count(*) from staff_services x where x.staff_id = s.id and x.service_id in ${tx(serviceIds)}) = ${serviceIds.length})
    order by s.created_at`) as unknown as { id: string; hours: Hours | null }[];
}

export async function findSlots(tx: Tx, salon: Salon, q: {
  date: string; serviceIds: string[]; staffId?: string | null; ignoreAppointment?: string; now?: Date;
}): Promise<Slot[]> {
  const now = q.now ?? new Date();
  const today = localDate(now, salon.timezone);
  if (q.date < today || q.date > addDays(today, salon.booking.maxDays)) return [];
  const dow = String(weekday(q.date));
  const open = salon.hours[dow];
  if (!open) return [];
  const services = await pickServices(tx, q.serviceIds);
  const duration = services.reduce((n, s) => n + s.duration_min, 0);
  const staff = await eligibleStaff(tx, services.map((s) => s.id), q.staffId);
  if (!staff.length) return [];
  const dayStart = zoned(q.date, 0, salon.timezone);
  const dayEnd = zoned(addDays(q.date, 1), 0, salon.timezone);
  const ids = staff.map((s) => s.id);
  const busy = (await tx`
    select staff_id, starts_at, ends_at from appointments
    where staff_id in ${tx(ids)} and status in ${tx(ACTIVE)} and starts_at < ${dayEnd} and ends_at > ${dayStart}
      ${q.ignoreAppointment ? tx`and id <> ${q.ignoreAppointment}` : tx``}
    union all
    select staff_id, starts_at, ends_at from staff_time_off
    where staff_id in ${tx(ids)} and starts_at < ${dayEnd} and ends_at > ${dayStart}`) as unknown as
    { staff_id: string; starts_at: Date; ends_at: Date }[];
  const earliest = now.getTime() + salon.booking.leadMin * 60000;
  const slots = new Map<number, Slot>();
  for (const s of staff) {
    const own = s.hours ? s.hours[dow] : open;
    if (!own) continue;
    const from = Math.max(toMin(open[0]), toMin(own[0]));
    const to = Math.min(toMin(open[1]), toMin(own[1]));
    const mine = busy.filter((b) => b.staff_id === s.id);
    for (let m = from; m + duration <= to; m += salon.booking.slotMin) {
      const start = zoned(q.date, m, salon.timezone).getTime();
      const end = start + duration * 60000;
      if (start < earliest || mine.some((b) => b.starts_at.getTime() < end && b.ends_at.getTime() > start)) continue;
      const slot = slots.get(m) ?? { time: fromMin(m), startsAt: new Date(start).toISOString(), staffIds: [] };
      slot.staffIds.push(s.id);
      slots.set(m, slot);
    }
  }
  return [...slots.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

const TAKEN = new HttpError(409, 'That time was just taken. Please pick another one.');
const isOverlap = (e: any) => e?.code === '23P01';

export async function createAppointment(tx: Tx, salon: Salon, a: {
  customerId: string; serviceIds: string[]; staffId?: string | null; startsAt: string; note?: string;
  source: 'app' | 'walk_in' | 'phone' | 'whatsapp'; bySalon: boolean;
}) {
  if (!a.bySalon && !featureOn(salon, 'booking')) throw bad('This salon is not taking online bookings right now');
  const services = await pickServices(tx, a.serviceIds);
  const starts = new Date(a.startsAt);
  const minutes = services.reduce((n, s) => n + s.duration_min, 0);
  const ends = new Date(starts.getTime() + minutes * 60000);
  let staffId = a.staffId ?? null;
  if (a.bySalon) {
    // The front desk may book outside opening hours; the overlap constraint still applies.
    if (!staffId) throw bad('Choose a stylist', { staffId: 'Choose a stylist' });
    const [s] = await tx`select 1 from staff where id = ${staffId} and archived_at is null`;
    if (!s) throw notFound('Stylist');
  } else {
    const date = localDate(starts, salon.timezone);
    const slot = (await findSlots(tx, salon, { date, serviceIds: a.serviceIds, staffId })).find((s) => s.startsAt === starts.toISOString());
    if (!slot) throw TAKEN;
    if (!staffId) {
      // "Anyone" goes to the least busy stylist that day.
      const [least] = await tx`
        select s.id from staff s left join appointments p on p.staff_id = s.id and p.status in ${tx(ACTIVE)}
          and p.starts_at >= ${zoned(date, 0, salon.timezone)} and p.starts_at < ${zoned(addDays(date, 1), 0, salon.timezone)}
        where s.id in ${tx(slot.staffIds)} group by s.id, s.created_at order by count(p.id), s.created_at limit 1`;
      staffId = least!.id;
    }
  }
  const status = a.bySalon || salon.booking.autoConfirm ? 'confirmed' : 'pending';
  const total = services.reduce((n, s) => n + s.price, 0);
  let row;
  try {
    [row] = await tx`insert into appointments (salon_id, customer_id, staff_id, starts_at, ends_at, status, source, note, total)
      values (${salon.id}, ${a.customerId}, ${staffId}, ${starts}, ${ends}, ${status}, ${a.source}, ${a.note ?? ''}, ${total}) returning *`;
  } catch (e) {
    throw isOverlap(e) ? TAKEN : e;
  }
  await tx`insert into appointment_items ${tx(services.map((s) => ({
    salon_id: salon.id, appointment_id: row!.id, service_id: s.id, name: s.name, price: s.price, duration_min: s.duration_min,
  })))}`;
  if (!a.bySalon) await enqueue(tx, 'notify_team', { salonId: salon.id, appointmentId: row!.id, event: 'booked' });
  if (status === 'confirmed') await onConfirmed(tx, salon, row!.id, starts);
  return row!;
}

async function onConfirmed(tx: Tx, salon: Salon, id: string, starts: Date) {
  await enqueue(tx, 'notify_customer', { salonId: salon.id, appointmentId: id, event: 'confirmed' });
  await automate(tx, salon, 'booking_confirmed', { appointmentId: id }, new Date());
  await scheduleReminder(tx, salon, id, starts);
}
async function scheduleReminder(tx: Tx, salon: Salon, id: string, starts: Date) {
  const [r] = await tx`select delay_hours from automations where kind = 'reminder' and enabled`;
  const at = new Date(starts.getTime() - (r?.delay_hours ?? 2) * 3600000);
  if (at.getTime() < Date.now()) return;
  const payload = { salonId: salon.id, appointmentId: id, startsAt: starts.toISOString() };
  await enqueue(tx, 'reminder', payload, { runAt: at, dedupe: `reminder:${id}:${starts.getTime()}` });
}

const NEXT: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['in_service', 'completed', 'cancelled', 'no_show'],
  in_service: ['completed', 'confirmed'],
  completed: ['in_service'],
  cancelled: ['confirmed', 'pending'],
  no_show: ['confirmed'],
};
export async function setStatus(tx: Tx, salon: Salon, id: string, status: string, by: 'salon' | 'customer', reason = '') {
  const [a] = await tx`select * from appointments where id = ${id} for update`;
  if (!a) throw notFound('Booking');
  if (a.status === status) return a;
  if (!NEXT[a.status]?.includes(status)) throw bad(`A ${a.status.replace('_', ' ')} booking cannot become ${status.replace('_', ' ')}`);
  if (a.status === 'completed') {
    const [inv] = await tx`select number from invoices where appointment_id = ${id} and status = 'paid'`;
    if (inv) throw bad(`Bill #${inv.number} exists for this booking. Void it first.`);
  }
  let row;
  try {
    [row] = await tx`update appointments set status = ${status}, cancel_reason = ${status === 'cancelled' ? reason : ''},
      cancelled_by = ${status === 'cancelled' ? by : null}, status_before = ${a.status} where id = ${id} returning *`;
  } catch (e) {
    throw isOverlap(e) ? TAKEN : e;
  }
  if (status === 'cancelled') {
    if (by === 'customer') await enqueue(tx, 'notify_team', { salonId: salon.id, appointmentId: id, event: 'cancelled' });
    else await enqueue(tx, 'notify_customer', { salonId: salon.id, appointmentId: id, event: 'cancelled' });
  }
  if (status === 'confirmed' && a.status === 'pending') await onConfirmed(tx, salon, id, a.starts_at);
  else if (status === 'confirmed' && a.starts_at > new Date()) await scheduleReminder(tx, salon, id, a.starts_at);
  if (status === 'completed') await automate(tx, salon, 'review_request', { appointmentId: id }, new Date(), `review:${id}`);
  return row!;
}

export async function reschedule(tx: Tx, salon: Salon, id: string, startsAt: string, staffId: string | null, bySalon: boolean) {
  const [a] = await tx`select * from appointments where id = ${id} for update`;
  if (!a) throw notFound('Booking');
  if (!['pending', 'confirmed'].includes(a.status)) throw bad('Only upcoming bookings can be moved');
  const items = await tx`select service_id from appointment_items where appointment_id = ${id}`;
  const starts = new Date(startsAt);
  const staff = staffId ?? a.staff_id;
  if (!bySalon) {
    const slots = await findSlots(tx, salon, {
      date: localDate(starts, salon.timezone), serviceIds: items.map((i) => i.service_id), staffId: staff, ignoreAppointment: id,
    });
    if (!slots.some((s) => s.startsAt === starts.toISOString())) throw TAKEN;
  } else {
    const [s] = await tx`select 1 from staff where id = ${staff} and archived_at is null`;
    if (!s) throw notFound('Stylist');
  }
  const ends = new Date(starts.getTime() + (a.ends_at.getTime() - a.starts_at.getTime()));
  let row;
  try {
    [row] = await tx`update appointments set starts_at = ${starts}, ends_at = ${ends}, staff_id = ${staff} where id = ${id} returning *`;
  } catch (e) {
    throw isOverlap(e) ? TAKEN : e;
  }
  if (a.status === 'confirmed') await scheduleReminder(tx, salon, id, starts);
  const kind = bySalon ? 'notify_customer' : 'notify_team';
  await enqueue(tx, kind, { salonId: salon.id, appointmentId: id, event: 'moved' });
  return row!;
}
/** Customers may change a booking only until the salon's cut-off. */
export function assertCustomerCanChange(salon: Salon, startsAt: Date) {
  if (startsAt.getTime() - Date.now() < salon.booking.cancelHours * 3600000)
    throw bad(`Changes close ${salon.booking.cancelHours} hours before the visit. Please call the salon.`);
}
