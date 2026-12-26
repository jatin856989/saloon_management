import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, THEMES } from '../api';
import { AutoForm, Badge, Button, Card, cx, Title, useAct, useToast } from '../ui';
import { useDesk } from './ctx';
import { Hours } from './hours';

export default function Settings() {
  const d = useDesk();
  const s = d.salon;
  const qc = useQueryClient();
  const toast = useToast();
  const act = useAct();
  const [hours, setHours] = useState(s.hours);
  useEffect(() => { if (location.hash) document.querySelector(location.hash)?.scrollIntoView(); }, []);
  const again = () => Promise.all([qc.invalidateQueries({ queryKey: ['desk'] }), qc.invalidateQueries({ queryKey: ['salon'] })]);
  const put = async (body: any) => { await api(`${d.path}/settings`, { method: 'PUT', body }); await again(); toast('Saved'); };
  const hook = `${location.origin}/api/webhooks`;
  const box = 'h-fit p-5';
  return <div><Title>Settings</Title><div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
    <Card className={box}><h2 className="mb-4 text-lg">Your salon</h2><AutoForm initial={s} mediaPath={`${d.path}/media`} action="Save" submit={put} fields={[{ name: 'name', label: 'Name' }, { name: 'tagline', label: 'One line about you', placeholder: 'Hair, skin and bridal in Koregaon Park' }, { name: 'about', label: 'About', type: 'area' }, { name: 'logo_media', label: 'Logo (also the app icon)', type: 'photo' }, { name: 'cover_media', label: 'Cover photo', type: 'photo' }, { name: 'address', label: 'Address' }, { name: 'city', label: 'City', half: true }, { name: 'phone', label: 'Phone', type: 'tel', half: true }, { name: 'whatsapp', label: 'WhatsApp number', type: 'tel', half: true }, { name: 'instagram', label: 'Instagram name', half: true }, { name: 'email', label: 'Email', type: 'email' }, { name: 'maps_url', label: 'Google Maps link', type: 'url' }]} /></Card>
    <div className="space-y-4"><Card className={box}><h2 className="mb-3 text-lg">App colour</h2><div className="flex gap-3" role="radiogroup" aria-label="App colour">{Object.entries(THEMES).map(([k, c]) => <button key={k} role="radio" aria-checked={s.theme === k} aria-label={k} title={k} onClick={() => act(() => put({ theme: k }))} className={cx('nail h-16 w-11', s.theme === k && 'outline-3 outline-offset-3 outline-ink')} style={{ background: c }} />)}</div></Card>
      <Card className={box}><h2 className="mb-3 text-lg">Opening hours</h2><Hours value={hours} onChange={setHours} /><Button className="mt-4 w-full" onClick={() => act(() => put({ hours }))}>Save hours</Button></Card>
      <Card className={box}><h2 className="mb-3 text-lg">Online booking</h2><AutoForm initial={{ ...s.booking, slotMin: String(s.booking.slotMin) }} action="Save" submit={(v) => put({ booking: { ...v, slotMin: Number(v.slotMin) } })} fields={[{ name: 'autoConfirm', label: 'Confirm bookings by itself', type: 'toggle', hint: 'Off: you approve each one' }, { name: 'slotMin', label: 'Show times every', type: 'select', half: true, options: [['10', '10 min'], ['15', '15 min'], ['20', '20 min'], ['30', '30 min'], ['60', '1 hour']] }, { name: 'leadMin', label: 'Earliest, minutes from now', type: 'number', half: true }, { name: 'maxDays', label: 'Days ahead', type: 'number', half: true }, { name: 'cancelHours', label: 'Changes close, hours before', type: 'number', half: true }]} /></Card></div>
    <Card className={box}><h2 className="mb-3 text-lg">GST</h2><AutoForm initial={s} action="Save" submit={put} fields={[{ name: 'gst_number', label: 'GSTIN', half: true }, { name: 'gst_pct', label: 'GST %', type: 'number', half: true, hint: '0 if not registered' }]} /></Card>
    {d.on('loyalty') && <Card className={box}><h2 className="mb-3 text-lg">Loyalty points</h2><AutoForm initial={s.loyalty} action="Save" submit={(v) => put({ loyalty: v })} fields={[{ name: 'earnPer100', label: 'Points per ₹100', type: 'number', half: true }, { name: 'pointValuePaise', label: 'One point is worth', type: 'money', half: true }, { name: 'maxRedeemPct', label: 'Points can pay up to % of a bill', type: 'number' }]} /></Card>}
    {d.can('secrets') && d.on('whatsapp') && <Card className={box}><div id="whatsapp" className="mb-3 flex items-center justify-between"><h2 className="text-lg">WhatsApp Business</h2><Badge tone={d.connected.whatsapp ? 'good' : 'mute'}>{d.connected.whatsapp ? 'Connected' : 'Not connected'}</Badge></div>
      {d.connected.whatsapp ? <Button kind="danger" onClick={() => act(async () => { await api(`${d.path}/connect/whatsapp`, { method: 'DELETE', body: {} }); await again(); }, 'Disconnected')}>Disconnect</Button> : <><p className="mb-4 text-sm text-mute">From Meta for Developers, WhatsApp, API Setup. We help you with this step.</p><AutoForm action="Connect" fields={[{ name: 'phoneNumberId', label: 'Phone number ID' }, { name: 'token', label: 'Permanent access token', type: 'password', auto: 'off' }]} submit={async (v) => { const r = await api(`${d.path}/connect/whatsapp`, { method: 'PUT', body: v }); await again(); toast(`Connected ${r.number}`); }} /></>}</Card>}
    {d.can('secrets') && d.on('online_payments') && <Card className={box}><div className="mb-3 flex items-center justify-between"><h2 className="text-lg">Online payments</h2><Badge tone={d.connected.razorpay ? 'good' : 'mute'}>{d.connected.razorpay ? 'Connected' : 'Not connected'}</Badge></div>
      {d.connected.razorpay ? <Button kind="danger" onClick={() => act(async () => { await api(`${d.path}/connect/razorpay`, { method: 'DELETE', body: {} }); await again(); }, 'Disconnected')}>Disconnect</Button> : <><p className="mb-2 text-sm text-mute">Money goes straight to your own Razorpay account. In Razorpay, add this webhook for payment.captured and payment.failed:</p><p className="mb-4 rounded-xl bg-soft p-3 text-sm break-all select-all">{hook}/razorpay/{s.id}</p><AutoForm action="Connect" fields={[{ name: 'keyId', label: 'Key ID' }, { name: 'secret', label: 'Key secret', type: 'password', auto: 'off' }, { name: 'webhookSecret', label: 'Webhook secret', type: 'password', auto: 'off' }]} submit={async (v) => { await api(`${d.path}/connect/razorpay`, { method: 'PUT', body: v }); await again(); toast('Razorpay connected'); }} /></>}</Card>}
  </div></div>;
}
