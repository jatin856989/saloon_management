import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarX, Check, Clock, Crown, ExternalLink, Heart, Home, MapPin, MessageCircle, Phone, Plus, Scissors, Tag, UserRound, Users } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, at, day, fullDay, iso, mins, newKey, plusDays, rupees, showPhone, THEMES, time, usePages, wa } from './api';
import { Account, Notifications, PushCard, SignIn, useMe } from './auth';
import { InstallCard } from './install';
import { Bill } from './receipt';
import { AutoForm, btn, Button, Card, Chips, Confirm, cx, Empty, Failed, More, Photo, Rows, Sheet, Skeleton, Splash, Stars, StatusBadge, Title, Toggle, useAct, useToast } from './ui';

type Service = { id: string; category: string; name: string; description: string; duration_min: number; price: number; audience: string; image_media: string | null };
type Stylist = { id: string; name: string; title: string; photo_media: string | null; rating: number | null; service_ids: string[] };
type HomeData = { salon: any; services: Service[]; staff: Stylist[]; gallery: any[]; offers: any[]; plans: any[]; reviews: any[]; score: { avg: number | null; count: number } };
type Ctx = HomeData & { slug: string; base: string };

export default function Customer() {
  const { slug = '' } = useParams();
  const base = `/s/${slug}/`;
  const q = useQuery<HomeData>({ queryKey: ['salon', slug], queryFn: () => api(`/s/${slug}`), staleTime: 60_000 });
  const theme = q.data?.salon.theme;
  useEffect(() => { if (theme) document.documentElement.style.setProperty('--accent', THEMES[theme] ?? THEMES.ruby!); return () => { document.documentElement.style.removeProperty('--accent'); }; }, [theme]);
  if (q.isPending) return <Splash />;
  if (q.error instanceof ApiError && q.error.status === 404) return <Empty icon={Scissors} title="Salon not found" text="Check the link or scan the QR code again." />;
  if (!q.data) return <Failed error={q.error} retry={() => q.refetch()} />;
  const c: Ctx = { ...q.data, slug, base };
  return <Shell c={c}><Routes>
    <Route index element={<HomePage c={c} />} />
    <Route path="book" element={<Book c={c} />} />
    <Route path="bookings" element={<Need title="Your bookings"><Bookings c={c} /></Need>} />
    <Route path="offers" element={<Offers c={c} />} />
    <Route path="me" element={<Need title="Your profile"><Profile c={c} /></Need>} />
    <Route path="*" element={<Navigate to={base} replace />} />
  </Routes></Shell>;
}
function Need({ title, children }: { title: string; children: ReactNode }) {
  const me = useMe();
  if (me.isPending) return <Rows />;
  return me.data?.user ? children : <div className="mx-auto max-w-md"><Title>{title}</Title><p className="mb-5 text-mute">Sign in with your mobile number to continue.</p><SignIn /></div>;
}
function Shell({ c, children }: { c: Ctx; children: ReactNode }) {
  const me = useMe();
  const tabs = [['', 'Home', Home], ['book', 'Book', Scissors], ['bookings', 'Bookings', CalendarCheck], ['offers', 'Offers', Tag], ['me', 'You', UserRound]] as const;
  return <div className="pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-10">
    <header className="sticky top-0 z-30 border-b border-line bg-bg/92 pt-[env(safe-area-inset-top)] backdrop-blur"><div className="mx-auto flex min-h-14 max-w-5xl items-center gap-3 px-4">
      <Link to={c.base} viewTransition className="flex min-w-0 flex-1 items-center gap-2.5"><Photo id={c.salon.logo_media} small eager alt={c.salon.name} className="nail h-10 w-8 text-xs" /><span className="truncate font-display text-lg font-semibold">{c.salon.name}</span></Link>
      <nav className="hidden gap-1 lg:flex" aria-label="Main">{tabs.map(([to, label]) => <NavLink key={to} end viewTransition to={c.base + to} className={({ isActive }) => cx('rounded-xl px-4 py-2 font-semibold', isActive ? 'bg-tint text-accent-ink' : 'text-mute hover:bg-soft')}>{label}</NavLink>)}</nav>
      {me.data?.user && <Notifications slug={c.slug} />}
    </div></header>
    <main className="mx-auto max-w-5xl px-4 py-4">{children}</main>
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"><div className="mx-auto grid max-w-lg grid-cols-5">
      {tabs.map(([to, label, Icon]) => <NavLink key={to} end viewTransition to={c.base + to} className={({ isActive }) => cx('flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold', isActive ? 'text-accent-ink' : 'text-mute')}>{({ isActive }) => <><span className={cx('grid h-7 w-12 place-items-center rounded-full transition-colors', isActive && 'bg-tint')}><Icon className="size-5" aria-hidden /></span>{label}</>}</NavLink>)}
    </div></nav>
  </div>;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clock = (t: string) => time(at('2026-01-01', t));
function openNow(s: any) {
  const d = iso(), h = s.hours[new Date(`${d}T00:00:00Z`).getUTCDay()];
  if (!h) return { open: false, text: 'Closed today' };
  const now = Date.now();
  if (now < Date.parse(at(d, h[0]))) return { open: false, text: `Opens ${clock(h[0])}` };
  return now < Date.parse(at(d, h[1])) ? { open: true, text: `Open till ${clock(h[1])}` } : { open: false, text: 'Closed now' };
}

function HomePage({ c }: { c: Ctx }) {
  const s = c.salon;
  const me = useMe();
  const [params] = useSearchParams();
  const [ask, setAsk] = useState(false);
  const toast = useToast();
  const status = openNow(s);
  const cats = [...new Set(c.services.map((x) => x.category))];
  const fav = useFavorites(c);
  const loved = c.services.filter((x) => fav.set.has(x.id));
  return <div className="space-y-8">
    <section className="relative isolate overflow-hidden rounded-3xl bg-accent text-on-accent">
      {s.cover_media && <><img src={`/media/${s.cover_media}.webp`} alt="" fetchPriority="high" className="absolute inset-0 -z-10 size-full object-cover" /><div className="absolute inset-0 -z-10 bg-black/55" /></>}
      <div className="flex min-h-64 flex-col justify-end p-6 sm:min-h-80 sm:p-9">
        <h1 className="max-w-xl text-4xl sm:text-6xl">{s.name}</h1>{s.tagline && <p className="mt-2 max-w-md text-lg">{s.tagline}</p>}
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium"><span className="flex items-center gap-1.5"><Clock className="size-4" />{status.text}</span>{c.score.count > 0 && s.features.reviews && <span>★ {c.score.avg} from {c.score.count} review{c.score.count > 1 ? 's' : ''}</span>}{s.city && <span className="flex items-center gap-1.5"><MapPin className="size-4" />{s.city}</span>}</p>
        <div className="mt-5 flex flex-wrap gap-3"><Link to="book" viewTransition className="inline-flex min-h-12 items-center rounded-xl bg-white px-6 font-bold text-[#1b1420]">Book a visit</Link>{s.website_url && <a href={s.website_url} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-white/60 px-5 font-semibold"><ExternalLink className="size-4" />Website</a>}</div>
      </div>
    </section>
    <InstallCard name={s.name} />
    {me.data?.user && <PushCard why="Get booking updates and reminders on this phone." />}
    {cats.length > 0 && <section><h2 className="mb-3 text-xl">What would you like done?</h2><div className="no-bar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
      {cats.map((cat, i) => <Link key={cat} to={`book?cat=${encodeURIComponent(cat)}`} viewTransition className="group w-24 shrink-0 text-center"><span className="nail mx-auto block h-28 w-20 transition-transform group-hover:-translate-y-1" style={{ background: `color-mix(in oklab, var(--accent) ${[100, 78, 58, 88, 46, 68][i % 6]}%, ${i % 2 ? '#ffd9c2' : '#ffffff'})` }} /><b className="mt-2 block text-sm leading-tight">{cat}</b><span className="text-xs text-mute">from {rupees(Math.min(...c.services.filter((x) => x.category === cat).map((x) => x.price)))}</span></Link>)}
    </div></section>}
    {loved.length > 0 && <section><h2 className="mb-3 text-xl">Your favourites</h2><div className="grid gap-2.5 sm:grid-cols-2">{loved.map((x) => <ServiceRow key={x.id} s={x} fav={fav} action={<Link className={btn('soft', true)} to={`book?service=${x.id}`} viewTransition>Book</Link>} />)}</div></section>}
    {c.offers.length > 0 && <section><h2 className="mb-3 text-xl">Offers</h2><div className="grid gap-3 sm:grid-cols-2">{c.offers.slice(0, 2).map((o) => <Offer key={o.code} o={o} />)}</div></section>}
    {c.staff.length > 0 && <section><h2 className="mb-3 text-xl">The team</h2><div className="no-bar -mx-4 flex gap-4 overflow-x-auto px-4">{c.staff.map((p) => <Link key={p.id} to={`book?staff=${p.id}`} viewTransition className="w-24 shrink-0 text-center"><Photo id={p.photo_media} small alt={p.name} className="nail mx-auto h-28 w-20 text-xl" /><b className="mt-2 block truncate text-sm">{p.name}</b><span className="block truncate text-xs text-mute">{p.title}{p.rating ? ` ★ ${p.rating}` : ''}</span></Link>)}</div></section>}
    {c.gallery.length > 0 && <section><h2 className="mb-3 text-xl">Our work</h2><div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">{c.gallery.map((g) => <Photo key={g.id} id={g.media_id} small alt={g.caption || 'Work from the salon'} className="aspect-square rounded-lg" />)}</div></section>}
    {c.reviews.length > 0 && <section><h2 className="mb-3 text-xl">What people say</h2><div className="grid gap-3 sm:grid-cols-2">{c.reviews.slice(0, 6).map((r) => <Card key={r.id} className="p-4"><div className="flex items-center justify-between"><b>{r.name}</b><Stars value={r.rating} /></div>{r.comment && <p className="mt-1">{r.comment}</p>}{r.reply && <p className="mt-2 border-l-2 border-line pl-3 text-sm text-mute">{r.reply}</p>}</Card>)}</div></section>}
    <section className="grid gap-3 sm:grid-cols-2">
      <Card className="p-5"><h2 className="text-xl">Visit us</h2><p className="mt-1 text-mute">{[s.address, s.city].filter(Boolean).join(', ') || 'Ask us for directions'}</p>{s.about && <p className="mt-3 whitespace-pre-line">{s.about}</p>}
        <div className="mt-4 flex flex-wrap gap-2">{s.maps_url && <a className={btn('soft', true)} href={s.maps_url} target="_blank" rel="noreferrer"><MapPin className="size-4" />Map</a>}{s.phone && <a className={btn('soft', true)} href={`tel:+${s.phone}`}><Phone className="size-4" />Call</a>}{s.whatsapp && <a className={btn('soft', true)} href={wa(s.whatsapp, `Hi ${s.name}, `)} target="_blank" rel="noreferrer"><MessageCircle className="size-4" />WhatsApp</a>}<Button kind="soft" small onClick={() => setAsk(true)}>Ask for a call back</Button></div>
        {s.instagram && <a className="mt-3 inline-block font-medium text-accent-ink" href={`https://instagram.com/${s.instagram}`} target="_blank" rel="noreferrer">@{s.instagram}</a>}</Card>
      <Card className="p-5"><h2 className="mb-2 text-xl">Hours</h2>{DAYS.map((d, i) => <div key={d} className={cx('flex justify-between py-1', i === new Date(`${iso()}T00:00:00Z`).getUTCDay() && 'font-bold')}><span>{d}</span><span className="num">{s.hours[i] ? `${clock(s.hours[i][0])} – ${clock(s.hours[i][1])}` : 'Closed'}</span></div>)}</Card>
    </section>
    <Sheet open={ask} onClose={() => setAsk(false)} title="Ask for a call back"><AutoForm action="Send" initial={{ name: me.data?.user?.name, phone: me.data?.user?.phone }} fields={[{ name: 'name', label: 'Your name', auto: 'name' }, { name: 'phone', label: 'Mobile number', type: 'tel', auto: 'tel' }, { name: 'interest', label: 'What do you need?', type: 'area', placeholder: 'Bridal makeup on 12 February' }]}
      submit={async (v) => { await api(`/s/${c.slug}/enquiry`, { body: { ...v, source: params.get('src') ?? 'app' } }); setAsk(false); toast('Sent. We will call you soon.'); }} /></Sheet>
  </div>;
}

function useFavorites(c: Ctx) {
  const qc = useQueryClient();
  const me = useMe();
  const toast = useToast();
  const key = ['mine', c.slug];
  const q = useQuery({ queryKey: key, queryFn: () => api(`/s/${c.slug}/me`), enabled: Boolean(me.data?.user) });
  const m = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => api(`/s/${c.slug}/favorites/${id}`, { method: 'PUT', body: { on } }),
    // Show the heart at once; put it back if the server says no.
    onMutate: async ({ id, on }) => { await qc.cancelQueries({ queryKey: key }); const old = qc.getQueryData<any>(key); qc.setQueryData(key, (d: any) => d && { ...d, favorites: on ? [...d.favorites, id] : d.favorites.filter((x: string) => x !== id) }); return { old }; },
    onError: (e, _v, x) => { qc.setQueryData(key, x?.old); toast({ text: e.message, bad: true }); },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const set = useMemo(() => new Set<string>(q.data?.favorites ?? []), [q.data]);
  return { set, mine: q.data, toggle: (id: string) => (me.data?.user ? m.mutate({ id, on: !set.has(id) }) : toast('Sign in to save favourites')) };
}
function ServiceRow({ s, fav, action }: { s: Service; fav: ReturnType<typeof useFavorites>; action: ReactNode }) {
  const on = fav.set.has(s.id);
  return <Card className="flex items-center gap-3 p-3">{s.image_media && <Photo id={s.image_media} small alt={s.name} className="size-16 rounded-xl" />}
    <div className="min-w-0 flex-1 pl-1"><b className="block leading-snug">{s.name}</b><span className="num text-sm text-mute">{rupees(s.price)} · {mins(s.duration_min)}</span>{s.description && <p className="line-clamp-2 text-sm text-mute">{s.description}</p>}</div>
    <button aria-label={`${on ? 'Remove' : 'Save'} ${s.name}`} aria-pressed={on} onClick={() => fav.toggle(s.id)} className="grid size-11 place-items-center rounded-xl hover:bg-soft"><Heart className={cx('size-5 transition-transform', on && 'scale-110 text-accent-ink')} fill={on ? 'currentColor' : 'none'} /></button>{action}</Card>;
}

function DayPicker({ value, onChange, days, hours }: { value: string; onChange: (d: string) => void; days: number; hours: any }) {
  return <div className="no-bar -mx-4 flex gap-2 overflow-x-auto px-4" role="radiogroup" aria-label="Day">{Array.from({ length: days + 1 }, (_, i) => plusDays(iso(), i)).map((d) => {
    const x = new Date(`${d}T00:00:00Z`), closed = !hours[x.getUTCDay()];
    return <button key={d} type="button" role="radio" aria-checked={d === value} disabled={closed} onClick={() => onChange(d)} className={cx('nail flex h-22 w-15 shrink-0 flex-col items-center justify-center border pt-2 disabled:opacity-35', d === value ? 'border-accent bg-accent text-on-accent' : 'border-line bg-card')}><span className="text-xs font-semibold">{DAYS[x.getUTCDay()]!.slice(0, 3)}</span><b className="num text-xl">{x.getUTCDate()}</b><span className="text-[11px]">{x.toLocaleString('en', { month: 'short', timeZone: 'UTC' })}</span></button>;
  })}</div>;
}
function Times({ c, date, services, staff, booking, value, onChange }: { c: Ctx; date: string; services: string[]; staff?: string; booking?: string; value: string; onChange: (iso: string) => void }) {
  const q = useQuery<{ time: string; startsAt: string }[]>({ queryKey: ['slots', c.slug, date, services.join(), staff, booking], queryFn: () => api(`/s/${c.slug}/slots?date=${date}&services=${services}${staff ? `&staff=${staff}` : ''}${booking ? `&booking=${booking}` : ''}`), staleTime: 10_000 });
  if (q.isPending) return <div className="grid min-h-40 grid-cols-4 content-start gap-2" role="status" aria-label="Loading times">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-11" />)}</div>;
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />;
  if (!q.data.length) return <div className="min-h-40"><Empty icon={CalendarX} title="No free times this day" text="Try another day or any stylist." /></div>;
  const part = (from: string, to: string) => q.data.filter((s) => s.time >= from && s.time < to);
  return <div className="min-h-40 space-y-4">{([['Morning', part('00:00', '12:00')], ['Afternoon', part('12:00', '17:00')], ['Evening', part('17:00', '24:00')]] as const).filter((x) => x[1].length).map(([l, list]) => <div key={l}><h3 className="mb-2 text-sm font-semibold text-mute">{l}</h3><div className="grid grid-cols-4 gap-2 sm:grid-cols-6">{list.map((s) => <button key={s.time} type="button" aria-pressed={value === s.startsAt} onClick={() => onChange(s.startsAt)} className={cx('num min-h-11 rounded-xl border text-sm font-semibold', value === s.startsAt ? 'border-accent bg-accent text-on-accent' : 'border-line bg-card hover:bg-soft')}>{clock(s.time)}</button>)}</div></div>)}</div>;
}

function Book({ c }: { c: Ctx }) {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const fav = useFavorites(c);
  const cats = [...new Set(c.services.map((s) => s.category))];
  const [cat, setCat] = useState(params.get('cat') ?? c.services.find((s) => s.id === params.get('service'))?.category ?? cats[0] ?? '');
  const [who, setWho] = useState('any');
  const [picked, setPicked] = useState<string[]>(() => (params.get('service') && c.services.some((s) => s.id === params.get('service')) ? [params.get('service')!] : []));
  const [staff, setStaff] = useState(params.get('staff') ?? '');
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [note, setNote] = useState('');
  const [step, setStep] = useState(params.get('service') ? 1 : 0);
  const [key, setKey] = useState(newKey);
  const chosen = c.services.filter((s) => picked.includes(s.id));
  const total = chosen.reduce((n, s) => n + s.price, 0), length = chosen.reduce((n, s) => n + s.duration_min, 0);
  const canDo = c.staff.filter((p) => !p.service_ids.length || picked.every((id) => p.service_ids.includes(id)));
  // The first day that still has room for this visit, so nobody lands on an empty evening.
  const firstOpen = Array.from({ length: 14 }, (_, i) => plusDays(iso(), i)).find((d) => { const h = c.salon.hours[new Date(`${d}T00:00:00Z`).getUTCDay()]; return h && Date.parse(at(d, h[1])) - Date.now() >= (c.salon.booking.leadMin + length) * 60000; }) ?? iso();
  const theDate = date || firstOpen;
  const chosenStaff = canDo.some((p) => p.id === staff) ? staff : '';
  const audiences = new Set(c.services.map((s) => s.audience));
  const m = useMutation({
    mutationFn: () => api(`/s/${c.slug}/bookings`, { body: { serviceIds: picked, staffId: chosenStaff || null, startsAt: slot, note }, key }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['bookings'] }); qc.invalidateQueries({ queryKey: ['slots'] }); setStep(3); scrollTo(0, 0); },
    onError: (e) => { setKey(newKey()); if (e instanceof ApiError && e.status === 409) { setSlot(''); setStep(1); qc.invalidateQueries({ queryKey: ['slots'] }); } },
  });
  const go = (n: number) => { setStep(n); scrollTo(0, 0); };
  if (!c.salon.features.booking) return <Empty icon={CalendarX} title="Online booking is paused" text="Please call or message the salon." action={c.salon.phone && <a className={btn()} href={`tel:+${c.salon.phone}`}>Call {showPhone(c.salon.phone)}</a>} />;
  if (!c.services.length || !c.staff.length) return <Empty icon={Scissors} title="The menu is on its way" text="This salon is still adding its services." />;
  if (step === 3) return <Empty icon={Check} title={m.data?.status === 'pending' ? 'Request sent' : 'You are booked'} text={`${day(slot)}, ${time(slot)}. ${m.data?.status === 'pending' ? 'The salon will confirm soon.' : 'We will remind you before your visit.'}`} action={<Button onClick={() => nav(`${c.base}bookings`, { viewTransition: true })}>See my bookings</Button>} />;
  const bar = (label: string, ready: boolean, onClick: () => void, busy = false) => <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-line bg-card lg:sticky lg:bottom-4 lg:mt-6 lg:rounded-2xl lg:border"><div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3"><div className="num"><b className="block text-lg leading-tight">{rupees(total)}</b><span className="text-sm text-mute">{chosen.length ? `${chosen.length} service${chosen.length > 1 ? 's' : ''}, ${mins(length)}` : 'Pick a service'}</span></div><Button disabled={!ready} busy={busy} onClick={onClick}>{label}</Button></div></div>;
  return <div className="pb-24 lg:pb-0">
    {step === 0 && <><Title>Pick your services</Title>
      <Chips label="Category" value={cat} onChange={setCat} options={cats.map((x) => [x, x])} />
      {audiences.size > 1 && <div className="mt-1"><Chips label="For" value={who} onChange={setWho} options={[['any', 'Everyone'], ...(['women', 'men', 'kids'] as const).filter((a) => audiences.has(a)).map((a) => [a, a[0]!.toUpperCase() + a.slice(1)] as [string, string])]} /></div>}
      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">{c.services.filter((s) => s.category === cat && (who === 'any' || s.audience === 'all' || s.audience === who)).map((s) => { const on = picked.includes(s.id); return <ServiceRow key={s.id} s={s} fav={fav} action={<button aria-pressed={on} aria-label={`${on ? 'Remove' : 'Add'} ${s.name}`} onClick={() => { setPicked(on ? picked.filter((x) => x !== s.id) : [...picked, s.id].slice(0, 10)); setSlot(''); }} className={cx('nail grid h-12 w-10 place-items-center transition-colors', on ? 'bg-accent text-on-accent' : 'bg-soft')}>{on ? <Check className="size-5" /> : <Plus className="size-5" />}</button>} />; })}</div>
      {bar('Choose time', picked.length > 0, () => go(1))}</>}
    {step === 1 && <><Title action={<Button kind="text" small onClick={() => go(0)}>Change services</Button>}>When and with whom?</Title>
      {m.error && <p role="alert" className="mb-4 rounded-xl bg-bad/10 px-4 py-3 font-medium text-bad">{m.error.message}</p>}
      {!canDo.length ? <Empty icon={Users} title="Nobody does all of these together" text="Book them as separate visits." /> : <>
        <div className="no-bar -mx-4 mb-5 flex gap-3 overflow-x-auto px-4 pt-1" role="radiogroup" aria-label="Stylist">{[{ id: '', name: 'Anyone', title: 'First free', photo_media: null, rating: null } as any, ...canDo].map((p) => <button key={p.id} role="radio" aria-checked={p.id === chosenStaff} onClick={() => { setStaff(p.id); setSlot(''); }} className="w-20 shrink-0 text-center"><Photo id={p.photo_media} small alt={p.name} fallback={p.id ? undefined : <Users className="size-6" />} className={cx('nail mx-auto h-24 w-17', p.id === chosenStaff && 'outline-3 outline-offset-2 outline-accent-ink')} /><b className="mt-2 block truncate text-sm">{p.name}</b><span className="block truncate text-xs text-mute">{p.rating ? `★ ${p.rating}` : p.title}</span></button>)}</div>
        <DayPicker value={theDate} days={c.salon.booking.maxDays} hours={c.salon.hours} onChange={(d) => { setDate(d); setSlot(''); }} />
        <div className="mt-5"><Times c={c} date={theDate} services={picked} staff={chosenStaff || undefined} value={slot} onChange={setSlot} /></div></>}
      {bar('Review', Boolean(slot), () => go(2))}</>}
    {step === 2 && <div className="mx-auto max-w-lg"><Title action={<Button kind="text" small onClick={() => go(1)}>Change time</Button>}>Check and confirm</Title>
      <Card className="p-5"><h2 className="text-xl">{day(slot)}, {time(slot)}</h2><p className="text-mute">{chosenStaff ? `with ${c.staff.find((p) => p.id === chosenStaff)!.name}` : 'with the first free stylist'} at {c.salon.name}</p><div className="mt-4 divide-y divide-line">{chosen.map((s) => <div key={s.id} className="num flex justify-between py-2"><span>{s.name}</span><span>{rupees(s.price)}</span></div>)}<div className="num flex justify-between py-2 text-lg font-bold"><span>Total</span><span>{rupees(total)}</span></div></div><p className="text-sm text-mute">{c.salon.gst_pct > 0 && `GST ${c.salon.gst_pct}% is added on the bill. `}Pay at the salon{c.salon.features.online_payments ? ' or online after booking' : ''}. Free to change until {c.salon.booking.cancelHours} h before.</p></Card>
      {me.data?.user ? <><label className="mt-4 block text-sm font-semibold" htmlFor="note">Anything we should know? (optional)</label><textarea id="note" className="field mt-1.5" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Allergies, preferences" /></> : <Card className="mt-4 p-5"><h2 className="mb-4 text-lg">Your mobile number</h2><SignIn /></Card>}
      {m.error && <p role="alert" className="mt-4 rounded-xl bg-bad/10 px-4 py-3 font-medium text-bad">{m.error.message}</p>}
      {bar(c.salon.booking.autoConfirm ? 'Confirm booking' : 'Send request', Boolean(me.data?.user), () => m.mutate(), m.isPending)}</div>}
  </div>;
}

function Bookings({ c }: { c: Ctx }) {
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const q = usePages(['bookings', c.slug], `/s/${c.slug}/bookings`);
  const [move, setMove] = useState<any>(null);
  const [cancel, setCancel] = useState<any>(null);
  const [rate, setRate] = useState<any>(null);
  const [bill, setBill] = useState('');
  const refresh = () => { qc.invalidateQueries({ queryKey: ['bookings'] }); qc.invalidateQueries({ queryKey: ['slots'] }); };
  const upcoming = (b: any) => ['pending', 'confirmed', 'in_service'].includes(b.status) && Date.parse(b.ends_at) > Date.now();
  const canChange = (b: any) => ['pending', 'confirmed'].includes(b.status) && Date.parse(b.starts_at) - Date.now() > c.salon.booking.cancelHours * 3600000;
  const card = (b: any) => <Card key={b.id} className="p-4"><div className="flex items-start gap-3"><Photo id={b.photo_media} small alt={b.staff} className="nail h-16 w-12" /><div className="min-w-0 flex-1"><b className="block text-lg leading-tight">{day(b.starts_at)}, {time(b.starts_at)}</b><p>{b.items.map((i: any) => i.name).join(', ')}</p><p className="num text-sm text-mute">{b.staff} · {rupees(b.total)}{b.prepaid && ' · Paid online'}</p></div><StatusBadge s={b.status} /></div>
    <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
      {canChange(b) && <><Button small kind="soft" onClick={() => setMove(b)}>Change time</Button><Button small kind="soft" onClick={() => setCancel(b)}>Cancel</Button></>}
      {['pending', 'confirmed'].includes(b.status) && upcoming(b) && !b.prepaid && c.salon.features.online_payments && <Button small onClick={() => act(() => pay(c, b, refresh, toast))}>Pay online</Button>}
      {b.status === 'completed' && c.salon.features.reviews && <Button small kind={b.review ? 'soft' : 'main'} onClick={() => setRate(b)}>{b.review ? `Your rating: ${b.review.rating} ★` : 'Rate your visit'}</Button>}
      {b.invoice && <Button small kind="soft" onClick={() => setBill(b.invoice.id)}>Bill</Button>}
      {!upcoming(b) && <Link className={btn('soft', true)} viewTransition to={`${c.base}book?service=${b.items[0]?.id}`}>Book again</Link>}
    </div></Card>;
  if (q.isPending) return <><Title>Your bookings</Title><Rows h="h-28" /></>;
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />;
  const next = q.items.filter(upcoming).reverse(), past = q.items.filter((b) => !upcoming(b));
  return <div className="mx-auto max-w-2xl"><Title>Your bookings</Title>
    {!q.items.length && <Empty icon={CalendarCheck} title="No bookings yet" text="Pick a service and a time that suits you." action={<Link className={btn()} to={`${c.base}book`} viewTransition>Book a visit</Link>} />}
    {next.length > 0 && <div className="space-y-3">{next.map(card)}</div>}
    {past.length > 0 && <><h2 className="mt-7 mb-3 text-lg">Past visits</h2><div className="space-y-3">{past.map(card)}</div></>}<More q={q} />
    <Confirm open={Boolean(cancel)} onClose={() => setCancel(null)} title="Cancel this booking?" text={cancel ? `${day(cancel.starts_at)}, ${time(cancel.starts_at)} with ${cancel.staff}${cancel.prepaid ? '. You paid online: ask the salon for your refund.' : ''}` : ''} action="Cancel booking" onYes={() => act(async () => { const id = cancel.id; await api(`/s/${c.slug}/bookings/${id}/cancel`, { body: {} }); refresh(); toast({ text: 'Booking cancelled', undo: () => act(async () => { await api(`/s/${c.slug}/bookings/${id}/restore`, { body: {} }); refresh(); }, 'Your booking is back') }); })} />
    <Sheet open={Boolean(move)} onClose={() => setMove(null)} title="Change time">{move && <Move c={c} b={move} done={() => { setMove(null); refresh(); toast('Booking moved'); }} />}</Sheet>
    <Sheet open={Boolean(rate)} onClose={() => setRate(null)} title="How was your visit?">{rate && <Rate initial={rate.review} submit={async (v) => { await api(`/s/${c.slug}/bookings/${rate.id}/review`, { body: v }); setRate(null); refresh(); toast('Thank you for your review'); }} />}</Sheet>
    <Sheet open={Boolean(bill)} onClose={() => setBill('')} title="Bill">{bill && <Bill path={`/s/${c.slug}/invoices/${bill}`} />}</Sheet>
  </div>;
}
function Move({ c, b, done }: { c: Ctx; b: any; done: () => void }) {
  const [date, setDate] = useState(iso(b.starts_at));
  const [slot, setSlot] = useState('');
  const m = useMutation({ mutationFn: () => api(`/s/${c.slug}/bookings/${b.id}/move`, { body: { startsAt: slot } }), onSuccess: done });
  return <div className="space-y-5"><DayPicker value={date} days={c.salon.booking.maxDays} hours={c.salon.hours} onChange={(d) => { setDate(d); setSlot(''); }} /><Times c={c} date={date} services={b.items.map((i: any) => i.id)} staff={b.staff_id} booking={b.id} value={slot} onChange={setSlot} />{m.error && <p role="alert" className="font-medium text-bad">{m.error.message}</p>}<Button className="w-full" disabled={!slot} busy={m.isPending} onClick={() => m.mutate()}>{slot ? `Move to ${day(slot)}, ${time(slot)}` : 'Pick a time'}</Button></div>;
}
function Rate({ initial, submit }: { initial?: any; submit: (v: any) => Promise<void> }) {
  const [n, setN] = useState(initial?.rating ?? 0);
  return <><Stars value={n} onChange={setN} /><div className="mt-4"><AutoForm initial={initial} fields={[{ name: 'comment', label: 'Tell others about it (optional)', type: 'area' }]} action="Send review" submit={(v) => submit({ ...v, rating: n })} /></div></>;
}
async function pay(c: Ctx, b: any, refresh: () => void, toast: (t: string) => void) {
  const o = await api(`/s/${c.slug}/bookings/${b.id}/pay`, { body: {}, key: newKey() });
  if (!(window as any).Razorpay) await new Promise<void>((ok, no) => { const s = Object.assign(document.createElement('script'), { src: 'https://checkout.razorpay.com/v1/checkout.js', onload: () => ok(), onerror: () => no(new Error('Payment page did not load. Try again.')) }); document.head.append(s); });
  new (window as any).Razorpay({ key: o.key, order_id: o.orderId, amount: o.amount, currency: 'INR', name: c.salon.name, theme: { color: THEMES[c.salon.theme] }, handler: async (r: any) => { try { await api(`/s/${c.slug}/pay/verify`, { body: { razorpay_order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature } }); toast('Payment received'); } catch (e) { toast((e as Error).message); } refresh(); } }).open();
}

const Offer = ({ o }: { o: any }) => { const toast = useToast(); return <div className="flex overflow-hidden rounded-2xl border border-line bg-card"><div className="grid w-24 shrink-0 place-items-center bg-accent p-2 text-center font-display text-2xl leading-none font-bold text-on-accent">{o.kind === 'pct' ? `${o.value}%` : rupees(o.value)}<span className="text-sm">off</span></div><div className="flex-1 border-l-2 border-dashed border-line p-4"><b>{o.description || 'On your next bill'}</b><p className="text-sm text-mute">{[o.min_amount > 0 && `Bills above ${rupees(o.min_amount)}`, o.max_discount && `up to ${rupees(o.max_discount)}`, o.ends_on && `till ${fullDay(o.ends_on)}`].filter(Boolean).join(', ')}</p><button className="mt-2 min-h-9 rounded-lg bg-soft px-3 font-mono text-sm font-bold" onClick={() => { navigator.clipboard?.writeText(o.code); toast(`${o.code} copied. Show it at the counter.`); }}>{o.code}</button></div></div>; };
function Offers({ c }: { c: Ctx }) {
  const { mine } = useFavorites(c);
  return <div className="mx-auto max-w-3xl space-y-7"><Title>Offers and rewards</Title>
    {c.salon.features.loyalty && c.salon.loyalty.earnPer100 > 0 && <div className="rounded-3xl bg-accent p-6 text-on-accent"><p className="font-medium">Your points</p><p className="num font-display text-5xl font-bold">{mine?.points ?? 0}</p><p className="mt-2 text-sm">{mine?.points ? `Worth ${rupees(mine.points * c.salon.loyalty.pointValuePaise)} at the counter. ` : ''}Earn {c.salon.loyalty.earnPer100} points for every ₹100 you spend.</p></div>}
    {mine?.membership && <Card className="flex items-center gap-4 p-5"><Crown className="size-7 text-accent-ink" /><div><b>{mine.membership.name} member</b><p className="text-sm text-mute">{mine.membership.discount_pct}% off services till {fullDay(mine.membership.ends_on)}</p></div></Card>}
    {c.offers.length > 0 && <section><h2 className="mb-3 text-xl">Offers</h2><div className="grid gap-3 sm:grid-cols-2">{c.offers.map((o) => <Offer key={o.code} o={o} />)}</div></section>}
    {c.plans.length > 0 && <section><h2 className="mb-3 text-xl">Memberships</h2><div className="grid gap-3 sm:grid-cols-2">{c.plans.map((p) => <Card key={p.id} className="p-5"><h3 className="text-lg">{p.name}</h3><p className="num mt-1"><b className="text-2xl">{rupees(p.price)}</b> <span className="text-mute">for {p.validity_days} days</span></p><p className="mt-2">{p.discount_pct}% off every service</p>{p.description && <p className="text-sm text-mute">{p.description}</p>}<p className="mt-3 text-sm text-mute">Ask for it at the counter.</p></Card>)}</div></section>}
    {!c.offers.length && !c.plans.length && <Empty icon={Tag} title="No offers right now" text="New ones will show up here." />}
  </div>;
}
function Profile({ c }: { c: Ctx }) {
  const { mine } = useFavorites(c);
  const qc = useQueryClient();
  const act = useAct();
  const save = (v: any) => act(async () => { await api(`/s/${c.slug}/me`, { method: 'PATCH', body: v }); await qc.invalidateQueries({ queryKey: ['mine'] }); }, 'Saved');
  return <div className="mx-auto max-w-lg space-y-5"><Title>You</Title><Account />
    {mine ? <Card className="p-5"><AutoForm key={mine.id} initial={mine} action="Save" fields={[{ name: 'birthday', label: 'Birthday', type: 'date', nullable: true, hint: 'For a birthday treat' }, { name: 'gender', label: 'Gender', type: 'select', options: [['', 'Prefer not to say'], ['female', 'Female'], ['male', 'Male'], ['other', 'Other']] }]} submit={save} /><div className="mt-3"><Toggle on={mine.marketing_ok} onChange={(on) => save({ marketing_ok: on })} label="Offers and birthday wishes" hint="Booking updates always come" /></div></Card> : <Skeleton className="h-56" />}
    <InstallCard name={c.salon.name} /><PushCard why="Get booking updates on this phone." /></div>;
}
