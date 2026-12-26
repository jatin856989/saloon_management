import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight, MessageCircle, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, at, day, iso, mins, minutes, newKey, plusDays, rupees, showPhone, time, wa } from '../api';
import { Button, btn, Card, cx, Empty, Failed, Field, Photo, Rows, Sheet, StatusBadge, Title, useAct, useToast } from '../ui';
import { useDesk, useSalon } from './ctx';
import { PickCustomer, type Person } from './people';

const PX = 1.4; // height of one minute
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const TONE: Record<string, string> = { pending: 'border-warn bg-warn/15', confirmed: 'border-accent bg-tint', in_service: 'border-warn bg-warn/25', completed: 'border-good bg-good/12', no_show: 'border-bad bg-bad/10 opacity-70', cancelled: '' };

export default function Calendar() {
  const d = useDesk();
  const [params, setParams] = useSearchParams();
  const date = params.get('date') ?? iso();
  const go = (x: string) => setParams({ date: x }, { replace: true });
  const q = useSalon(`/appointments?from=${date}`, { refetchInterval: 45_000 });
  const [draft, setDraft] = useState<{ staffId?: string; time?: string } | null>(params.get('new') ? {} : null);
  const [openId, setOpenId] = useState('');
  const [now, setNow] = useState(() => minutes(new Date().toISOString()));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setInterval(() => setNow(minutes(new Date().toISOString())), 60000); return () => clearInterval(t); }, []);
  const items: any[] = (q.data?.items ?? []).filter((a: any) => a.status !== 'cancelled');
  const cancelled: any[] = (q.data?.items ?? []).filter((a: any) => a.status === 'cancelled');
  const h = d.salon.hours[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const end = (a: any) => minutes(a.starts_at) + (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000;
  const from = Math.floor(Math.min(h ? toMin(h[0]) : 600, ...items.map((a) => minutes(a.starts_at))) / 60) * 60;
  const to = Math.min(1440, Math.ceil(Math.max(h ? toMin(h[1]) : 1200, ...items.map(end)) / 60) * 60);
  const ready = Boolean(q.data);
  useEffect(() => { if (ready && date === iso() && box.current) box.current.scrollTop = Math.max(0, (now - from - 60) * PX); }, [ready, date]); // eslint-disable-line
  const open = q.data?.items.find((a: any) => a.id === openId);
  const canBook = d.can('calendar');
  return <div><Title action={canBook && <Button small icon={Plus} onClick={() => setDraft({})}>Booking</Button>}>Calendar</Title>
    <div className="mb-3 flex items-center gap-2"><Button small kind="line" aria-label="Previous day" onClick={() => go(plusDays(date, -1))}><ChevronLeft className="size-5" /></Button><input type="date" aria-label="Day" value={date} onChange={(e) => e.target.value && go(e.target.value)} className="field min-h-10! w-auto! flex-1 py-1! sm:flex-none" /><Button small kind="line" aria-label="Next day" onClick={() => go(plusDays(date, 1))}><ChevronRight className="size-5" /></Button>{date !== iso() && <Button small kind="soft" onClick={() => go(iso())}>Today</Button>}</div>
    {q.isPending ? <Rows h="h-24" /> : q.error ? <Failed error={q.error} retry={() => q.refetch()} /> : !q.data.staff.length ? <Empty icon={CalendarDays} title="No stylists yet" text="Add your team to see their day here." action={d.can('staff') && <Link className={btn()} to="/owner/team">Add team</Link>} />
      : <div ref={box} className="max-h-[calc(100dvh-15rem)] min-h-96 overflow-auto rounded-2xl border border-line bg-card"><div className="grid min-w-fit" style={{ gridTemplateColumns: `3.5rem repeat(${q.data.staff.length}, minmax(9rem, 1fr))` }}>
        <div className="sticky top-0 left-0 z-20 border-b border-line bg-card" />{q.data.staff.map((s: any) => <div key={s.id} className="sticky top-0 z-10 flex items-center gap-2 border-b border-l border-line bg-card p-2"><Photo id={s.photo_media} small alt={s.name} className="nail h-9 w-7 text-xs" /><b className="truncate text-sm">{s.name}</b></div>)}
        <div className="num sticky left-0 z-10 bg-card text-right text-xs text-mute" style={{ height: (to - from) * PX }}>{Array.from({ length: (to - from) / 60 }, (_, i) => <span key={i} className="absolute right-2" style={{ top: i * 60 * PX + 2 }}>{time(at(date, hhmm(from + i * 60))).replace(':00', '')}</span>)}</div>
        {q.data.staff.map((s: any) => <div key={s.id} className="relative border-l border-line" style={{ height: (to - from) * PX, backgroundImage: 'linear-gradient(var(--line) 1px, transparent 1px)', backgroundSize: `100% ${60 * PX}px` }}
          onClick={(e) => { if (!canBook || e.target !== e.currentTarget) return; const m = from + Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / PX / 15) * 15; setDraft({ staffId: s.id, time: hhmm(m) }); }}>
          {q.data.off.filter((o: any) => o.staff_id === s.id).map((o: any) => { const a = Math.max(from, iso(o.starts_at) < date ? 0 : minutes(o.starts_at)), b = Math.min(to, iso(o.ends_at) > date ? 1440 : minutes(o.ends_at)); return b > a && <div key={o.id} className="absolute inset-x-0 grid place-items-center bg-soft text-xs text-mute" style={{ top: (a - from) * PX, height: (b - a) * PX }}>Off{o.reason && `: ${o.reason}`}</div>; })}
          {items.filter((a) => a.staff_id === s.id).map((a) => { const m = minutes(a.starts_at), len = (Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60000; return <button key={a.id} onClick={() => setOpenId(a.id)} className={cx('absolute inset-x-1 flex flex-col overflow-hidden rounded-lg border-l-4 px-2 py-1 text-left text-xs leading-tight', TONE[a.status])} style={{ top: (m - from) * PX + 1, height: Math.max(26, len * PX - 2) }}><b className="block truncate text-sm">{a.customer}</b>{len >= 30 && <span className="block truncate">{a.items?.map((i: any) => i.name).join(', ')}</span>}{len >= 45 && <span className="num text-mute">{time(a.starts_at)}</span>}</button>; })}
          {date === iso() && now > from && now < to && <div className="pointer-events-none absolute inset-x-0 z-[5] h-0.5 bg-bad" style={{ top: (now - from) * PX }} />}
        </div>)}
      </div></div>}
    {cancelled.length > 0 && <details className="mt-4"><summary className="cursor-pointer py-2 font-medium text-mute">{cancelled.length} cancelled</summary>{cancelled.map((a) => <button key={a.id} onClick={() => setOpenId(a.id)} className="flex min-h-11 w-full justify-between text-left"><span>{a.customer}</span><span className="num text-mute">{time(a.starts_at)}</span></button>)}</details>}
    <Sheet open={Boolean(draft)} onClose={() => setDraft(null)} title="New booking">{draft && <NewBooking date={date} draft={draft} done={() => setDraft(null)} />}</Sheet>
    <Sheet open={Boolean(open)} onClose={() => setOpenId('')} title={open ? `${day(open.starts_at)}, ${time(open.starts_at)}` : ''}>{open && <Detail a={open} staff={q.data.staff} close={() => setOpenId('')} />}</Sheet>
  </div>;
}

function NewBooking({ date, draft, done }: { date: string; draft: { staffId?: string; time?: string }; done: () => void }) {
  const d = useDesk();
  const qc = useQueryClient();
  const toast = useToast();
  const services = useSalon('/services'), staff = useSalon('/staff');
  const [who, setWho] = useState<Person | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [on, setOn] = useState(date);
  const [t, setT] = useState(draft.time ?? hhmm(Math.ceil(minutes(new Date().toISOString()) / 15) * 15 % 1440));
  const [who2, setStaff] = useState(draft.staffId ?? '');
  const [source, setSource] = useState('walk_in');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(newKey);
  const list = (staff.data?.items ?? []).filter((s: any) => s.bookable);
  const m = useMutation({ mutationFn: () => api(`${d.path}/appointments`, { key, body: { customerId: who!.id, serviceIds: picked, staffId: who2 || list[0]?.id, startsAt: at(on, t), source, note } }), onError: () => setKey(newKey()), onSuccess: () => { qc.invalidateQueries({ queryKey: ['o'] }); toast('Booking added'); done(); } });
  if (services.isPending || staff.isPending) return <Rows />;
  const chosen = services.data.items.filter((s: any) => picked.includes(s.id));
  return <div className="space-y-4"><PickCustomer value={who} onChange={setWho} />
    <Field label="Services">{(p) => <select {...p} value="" onChange={(e) => e.target.value && setPicked([...new Set([...picked, e.target.value])])}><option value="">Add a service…</option>{services.data.items.map((s: any) => <option key={s.id} value={s.id}>{s.category}: {s.name}, {rupees(s.price)}</option>)}</select>}</Field>
    {chosen.length > 0 && <div className="flex flex-wrap gap-2">{chosen.map((s: any) => <button key={s.id} type="button" onClick={() => setPicked(picked.filter((x) => x !== s.id))} className="min-h-10 rounded-full bg-tint px-4 text-sm font-semibold text-accent-ink" aria-label={`Remove ${s.name}`}>{s.name} ×</button>)}</div>}
    <Field label="Stylist">{(p) => <select {...p} value={who2} onChange={(e) => setStaff(e.target.value)}>{list.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</Field>
    <div className="grid grid-cols-2 gap-4"><Field label="Day">{(p) => <input {...p} type="date" value={on} onChange={(e) => setOn(e.target.value)} />}</Field><Field label="Time">{(p) => <input {...p} type="time" step={300} value={t} onChange={(e) => setT(e.target.value)} />}</Field></div>
    <Field label="Came through">{(p) => <select {...p} value={source} onChange={(e) => setSource(e.target.value)}><option value="walk_in">Walk-in</option><option value="phone">Phone call</option><option value="whatsapp">WhatsApp</option></select>}</Field>
    <Field label="Note">{(p) => <input {...p} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />}</Field>
    {m.error && <p role="alert" className="rounded-xl bg-bad/10 px-4 py-3 font-medium text-bad">{m.error.message}</p>}
    <Button className="w-full" disabled={!who || !picked.length || !on || !t} busy={m.isPending} onClick={() => m.mutate()}>{chosen.length ? `Book ${mins(chosen.reduce((n: number, s: any) => n + s.duration_min, 0))}, ${rupees(chosen.reduce((n: number, s: any) => n + s.price, 0))}` : 'Add booking'}</Button></div>;
}
function Detail({ a, staff, close }: { a: any; staff: any[]; close: () => void }) {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const [moving, setMoving] = useState(false);
  const [on, setOn] = useState(iso(a.starts_at));
  const [t, setT] = useState(hhmm(minutes(a.starts_at)));
  const [who, setWho] = useState(a.staff_id);
  const desk = d.can('calendar');
  const send = (status: string) => api(`${d.path}/appointments/${a.id}/status`, { body: { status } });
  const set = async (status: string, text: string) => {
    const old = a.status;
    // Show the change at once, then confirm with the server.
    qc.setQueriesData({ queryKey: ['o', d.salon.id] }, (x: any) => (x?.items?.some?.((i: any) => i.id === a.id) && x.staff ? { ...x, items: x.items.map((i: any) => (i.id === a.id ? { ...i, status } : i)) } : x));
    const ok = await act(() => send(status));
    qc.invalidateQueries({ queryKey: ['o'] });
    if (!ok) return;
    if (['cancelled', 'no_show'].includes(status)) close();
    toast({ text, undo: (['cancelled', 'no_show'].includes(status) && old === 'in_service') || (old === 'pending' && status === 'confirmed') ? undefined : () => act(async () => { await send(old); qc.invalidateQueries({ queryKey: ['o'] }); }, 'Undone') });
  };
  return <div className="space-y-4"><div className="flex items-start justify-between gap-3"><div><h3 className="text-xl">{a.customer}</h3>{a.phone && <a href={`tel:+${a.phone}`} className="num text-accent-ink">{showPhone(a.phone)}</a>}</div><StatusBadge s={a.status} /></div>
    <Card className="divide-y divide-line px-4">{a.items?.map((i: any, n: number) => <div key={n} className="num flex justify-between py-2.5"><span>{i.name}</span><span>{rupees(i.price)}</span></div>)}{a.prepaid > 0 && <div className="num flex justify-between py-2.5 font-semibold text-good"><span>Paid online</span><span>{rupees(a.prepaid)}</span></div>}</Card>
    {(a.note || a.customer_notes) && <p className="rounded-xl bg-warn/12 px-4 py-3">{[a.note, a.customer_notes].filter(Boolean).join(' · ')}</p>}
    {moving ? <div className="space-y-4"><div className="grid grid-cols-2 gap-4"><Field label="Day">{(p) => <input {...p} type="date" value={on} onChange={(e) => setOn(e.target.value)} />}</Field><Field label="Time">{(p) => <input {...p} type="time" step={300} value={t} onChange={(e) => setT(e.target.value)} />}</Field></div><Field label="Stylist">{(p) => <select {...p} value={who} onChange={(e) => setWho(e.target.value)}>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</Field><Button className="w-full" onClick={() => act(async () => { await api(`${d.path}/appointments/${a.id}/move`, { body: { startsAt: at(on, t), staffId: who } }); qc.invalidateQueries({ queryKey: ['o'] }); close(); }, 'Booking moved')}>Save new time</Button></div>
      : <div className="grid grid-cols-2 gap-2.5">
        {a.status === 'pending' && desk && <Button className="col-span-2" onClick={() => set('confirmed', 'Booking approved')}>Approve</Button>}
        {a.status === 'confirmed' && <Button className="col-span-2" onClick={() => set('in_service', 'Service started')}>Start service</Button>}
        {desk && d.can('billing') && !a.invoice_id && ['confirmed', 'in_service', 'completed'].includes(a.status) && <Link className={cx(btn(a.status === 'confirmed' ? 'soft' : 'main'), 'col-span-2')} viewTransition to="/owner/bills/new" state={{ appointment: a }}>Make bill</Link>}
        {a.status === 'in_service' && <Button kind="soft" className="col-span-2" onClick={() => set('completed', 'Marked as done')}>Mark as done</Button>}
        {a.invoice_id && desk && <Link className={cx(btn('soft'), 'col-span-2')} to={`/owner/bills?open=${a.invoice_id}`}>See bill</Link>}
        {desk && ['pending', 'confirmed'].includes(a.status) && <Button kind="soft" onClick={() => setMoving(true)}>Move</Button>}
        {a.phone && <a className={btn('soft')} target="_blank" rel="noreferrer" href={wa(a.phone, `Hi ${a.customer.split(' ')[0]}, `)}><MessageCircle className="size-5" />WhatsApp</a>}
        {desk && a.status === 'confirmed' && <Button kind="danger" onClick={() => set('no_show', 'Marked as no-show')}>No-show</Button>}
        {desk && ['pending', 'confirmed'].includes(a.status) && <Button kind="danger" onClick={() => set('cancelled', 'Booking cancelled')}>Cancel booking</Button>}
        {desk && ['cancelled', 'no_show'].includes(a.status) && <Button className="col-span-2" kind="soft" onClick={() => set('confirmed', 'Booking is back')}>Bring back</Button>}
      </div>}
  </div>;
}
