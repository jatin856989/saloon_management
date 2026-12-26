import { sys } from './db';
import { cached, forget } from './kv';
import { notFound } from './http';

export type Hours = Record<string, [string, string] | null>;
export type Salon = {
  id: string; slug: string; name: string; tagline: string; about: string; phone: string; whatsapp: string; email: string;
  address: string; city: string; maps_url: string; instagram: string; website_url: string; logo_media: string | null;
  cover_media: string | null; theme: string; timezone: string; gst_number: string; gst_pct: number; status: string;
  plan: string; plan_expires_on: string | null; hours: Hours;
  booking: { slotMin: number; leadMin: number; maxDays: number; cancelHours: number; autoConfirm: boolean };
  loyalty: { earnPer100: number; pointValuePaise: number; maxRedeemPct: number };
  features: Record<string, boolean>;
};
export const FEATURES = ['booking', 'online_payments', 'whatsapp', 'campaigns', 'loyalty', 'memberships', 'inventory', 'reviews', 'gallery'] as const;
export type Feature = (typeof FEATURES)[number];
export const featureOn = (s: Salon, f: Feature) => s.features[f] !== false;

export const THEMES: Record<string, string> = {
  ruby: '#b3123f', teal: '#0b6e6e', indigo: '#3b3fa6', olive: '#5c6618', copper: '#a34a1a', graphite: '#33343d',
};
const fix = (r: any): Salon => ({ ...r, gst_pct: Number(r.gst_pct) });

export async function salonById(id: string): Promise<Salon> {
  return cached(`salon:id:${id}`, 60, async () => {
    const [r] = await sys`select * from salons where id = ${id}`;
    if (!r) throw notFound('Salon');
    return fix(r);
  });
}
export async function salonBySlug(slug: string): Promise<Salon> {
  const id = await cached(`salon:slug:${slug}`, 300, async () => {
    const [r] = await sys`select id from salons where slug = ${slug}`;
    if (!r) throw notFound('Salon');
    return r.id as string;
  });
  const s = await salonById(id);
  if (s.status !== 'active') throw notFound('Salon');
  return s;
}
/** Call after any change to a salon or its public catalogue. */
export const salonChanged = (s: { id: string }) => forget(`salon:id:${s.id}`, `home:${s.id}`, `salon:icon:${s.id}`);

export type Secrets = { waPhoneId: string | null; waToken: string | null; rzpKey: string | null; rzpSecret: string | null; rzpHook: string | null };
export async function secretsOf(salonId: string): Promise<Secrets> {
  const [r] = await sys`select * from salon_secrets where salon_id = ${salonId}`;
  return {
    waPhoneId: r?.wa_phone_number_id ?? null, waToken: r?.wa_token ?? null, rzpKey: r?.razorpay_key_id ?? null,
    rzpSecret: r?.razorpay_secret ?? null, rzpHook: r?.razorpay_webhook_secret ?? null,
  };
}
