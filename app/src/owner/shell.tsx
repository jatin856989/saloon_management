import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, CalendarDays, Ellipsis, Megaphone, MessageCircle, QrCode, ReceiptText, Scissors, Settings, Store, Sun, Target, UserRound, Users, UsersRound, type LucideIcon } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { api } from '../api';
import { Account, Center, Notifications, PushCard, SignIn, useMe } from '../auth';
import { AutoForm, Badge, btn, Card, cx, Failed, Photo, Rows, Splash, Title } from '../ui';
import { DeskCtx, useDesk, type Desk } from './ctx';
import { InstallCard } from '../install';

const Today = lazy(() => import('./today'));
const Calendar = lazy(() => import('./calendar'));
const Billing = lazy(() => import('./billing'));
const Customers = lazy(() => import('./customers'));
const Inbox = lazy(() => import('./inbox'));
const Leads = lazy(() => import('./leads'));
const Marketing = lazy(() => import('./marketing'));
const Catalog = lazy(() => import('./catalog'));
const Team = lazy(() => import('./team'));
const Reports = lazy(() => import('./reports'));
const SettingsPage = lazy(() => import('./settings'));
const SharePage = lazy(() => import('./share'));

const NAV: { to: string; label: string; icon: LucideIcon; perm: string }[] = [
  { to: '', label: 'Today', icon: Sun, perm: 'calendar' }, { to: 'calendar', label: 'Calendar', icon: CalendarDays, perm: 'own_calendar' }, { to: 'bills', label: 'Bills', icon: ReceiptText, perm: 'billing' },
  { to: 'inbox', label: 'WhatsApp', icon: MessageCircle, perm: 'inbox' }, { to: 'customers', label: 'Customers', icon: Users, perm: 'customers' }, { to: 'leads', label: 'Leads', icon: Target, perm: 'inbox' },
  { to: 'marketing', label: 'Marketing', icon: Megaphone, perm: 'marketing' }, { to: 'catalog', label: 'Services and stock', icon: Scissors, perm: 'catalog' }, { to: 'team', label: 'Team', icon: UsersRound, perm: 'staff' },
  { to: 'reports', label: 'Reports', icon: BarChart3, perm: 'reports' }, { to: 'share', label: 'QR and link', icon: QrCode, perm: 'calendar' }, { to: 'settings', label: 'Settings', icon: Settings, perm: 'settings' }, { to: 'account', label: 'Account', icon: UserRound, perm: 'own_calendar' },
];

export default function Owner() {
  const me = useMe();
  const [params] = useSearchParams();
  const [id, setId] = useState(() => params.get('salon') ?? localStorage.getItem('salon') ?? '');
  const salons = me.data?.salons ?? [];
  const current = me.data?.user?.is_admin && id ? id : salons.some((s) => s.id === id) ? id : (salons[0]?.id ?? '');
  useEffect(() => { if (current) localStorage.setItem('salon', current); }, [current]);
  const q = useQuery({ queryKey: ['desk', current], queryFn: () => api(`/o/${current}`), enabled: Boolean(current) });
  if (me.isPending) return <Splash />;
  if (me.error) return <Failed error={me.error} retry={() => me.refetch()} />;
  if (!me.data?.user) return <Center title="Salon Desk" text="Bookings, billing, customers and WhatsApp in one place."><SignIn /></Center>;
  if (!current) return <NewSalon />;
  if (q.error) return <Center title="Cannot open this salon" text={(q.error as Error).message}><Account /></Center>;
  if (!q.data) return <Splash />;
  const d = q.data;
  const desk: Desk = { ...d, path: `/o/${current}`, can: (p) => d.perms.includes(p), on: (f) => d.salon.features[f] !== false };
  return <DeskCtx value={desk}><Shell salons={salons} pick={setId} /></DeskCtx>;
}
function NewSalon() {
  const qc = useQueryClient();
  return <Center title="Add your salon" text="We check every new salon. You can set everything up while you wait."><AutoForm action="Add salon" fields={[{ name: 'salon', label: 'Salon name' }, { name: 'city', label: 'City' }]} submit={async (v) => { await api('/auth/register-salon', { body: v }); await qc.invalidateQueries({ queryKey: ['me'] }); }} /><div className="mt-8"><Account /></div></Center>;
}
function Shell({ salons, pick }: { salons: any[]; pick: (id: string) => void }) {
  const d = useDesk();
  const me = useMe();
  const loc = useLocation();
  const nav = NAV.filter((n) => d.can(n.perm));
  const tabs = nav.length > 5 ? nav.slice(0, 4) : nav;
  const cls = (isActive: boolean) => cx('flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium', isActive ? 'bg-tint text-accent-ink' : 'text-mute hover:bg-soft hover:text-ink');
  const at = loc.pathname.replace(/^\/owner\/?/, '').split('/')[0];
  return <div className="lg:grid lg:grid-cols-[15rem_1fr]">
    <aside className="sticky top-0 hidden h-dvh flex-col overflow-y-auto border-r border-line bg-card p-3 lg:flex"><div className="mb-3 flex items-center gap-2.5 px-2 py-2"><Photo id={d.salon.logo_media} small alt={d.salon.name} className="nail h-10 w-8 text-xs" /><b className="truncate font-display text-lg">{d.salon.name}</b></div>
      <nav aria-label="Main" className="space-y-0.5">{nav.map((n) => <NavLink key={n.to} end={!n.to} viewTransition to={`/owner/${n.to}`} className={({ isActive }) => cls(isActive)}><n.icon className="size-5" aria-hidden />{n.label}</NavLink>)}</nav></aside>
    <div className="min-w-0 pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-10">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/92 pt-[env(safe-area-inset-top)] backdrop-blur"><div className="flex min-h-14 items-center gap-2 px-4 lg:px-8">
        {salons.length > 1 ? <select aria-label="Salon" className="min-h-10 min-w-0 flex-1 truncate bg-transparent font-display text-lg font-semibold lg:flex-none" value={d.salon.id} onChange={(e) => pick(e.target.value)}>{salons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : <b className="flex-1 truncate font-display text-lg lg:invisible">{d.salon.name}</b>}
        <span className="flex-1 max-lg:hidden" />{me.data?.user?.is_admin && <Link to="/admin/" className={btn('soft', true)}>Admin</Link>}<Notifications /></div></header>
      {d.salon.status === 'pending' && <p className="bg-warn/12 px-4 py-2.5 text-sm font-medium text-warn lg:px-8">Waiting for approval. Add your services and team now; customers can open your page once we approve it.</p>}
      {d.salon.plan_expires_on && Date.parse(d.salon.plan_expires_on) < Date.now() + 7 * 86400000 && d.role === 'owner' && <p className="bg-warn/12 px-4 py-2.5 text-sm font-medium text-warn lg:px-8">Your plan {Date.parse(d.salon.plan_expires_on) < Date.now() ? 'ended' : 'ends'} on {d.salon.plan_expires_on}. Contact us to renew.</p>}
      <main className="mx-auto max-w-6xl p-4 lg:p-8"><Suspense fallback={<Rows />}><Routes>
        <Route index element={d.can('calendar') ? <Today /> : <Calendar />} /><Route path="calendar" element={<Calendar />} /><Route path="bills/*" element={<Billing />} /><Route path="customers/*" element={<Customers />} />
        <Route path="inbox/*" element={<Inbox />} /><Route path="leads" element={<Leads />} /><Route path="marketing/*" element={<Marketing />} /><Route path="reviews" element={<Marketing />} /><Route path="catalog" element={<Catalog />} /><Route path="team" element={<Team />} />
        <Route path="reports" element={<Reports />} /><Route path="settings" element={<SettingsPage />} /><Route path="share" element={<SharePage />} />
        <Route path="account" element={<div className="mx-auto max-w-lg space-y-4"><Title>Account</Title><Account /><PushCard why="Get new bookings and leads on this phone." /><InstallCard name="Salon Desk" /></div>} />
        <Route path="more" element={<div className="mx-auto max-w-lg"><Title>More</Title><Card className="divide-y divide-line">{nav.slice(4).map((n) => <Link key={n.to} viewTransition to={`/owner/${n.to}`} className="flex min-h-14 items-center gap-3 px-4 font-medium"><n.icon className="size-5 text-mute" />{n.label}</Link>)}</Card><p className="mt-4 flex items-center gap-2 text-sm text-mute"><Store className="size-4" />Signed in as <Badge>{d.role}</Badge></p></div>} />
        <Route path="*" element={<Failed error={new Error('This page does not exist')} />} />
      </Routes></Suspense></main>
    </div>
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"><div className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${tabs.length + (nav.length > 5 ? 1 : 0)}, 1fr)` }}>
      {[...tabs, ...(nav.length > 5 ? [{ to: 'more', label: 'More', icon: Ellipsis }] : [])].map((n) => { const on = n.to === at || (n.to === 'more' && !tabs.some((t) => t.to === at)); return <Link key={n.to} viewTransition to={`/owner/${n.to}`} aria-current={on ? 'page' : undefined} className={cx('flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold', on ? 'text-accent-ink' : 'text-mute')}><span className={cx('grid h-7 w-12 place-items-center rounded-full', on && 'bg-tint')}><n.icon className="size-5" aria-hidden /></span>{n.label}</Link>; })}
    </div></nav>
  </div>;
}
