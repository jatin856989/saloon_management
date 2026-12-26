import { CalendarDays, Check, ChevronRight, Plus, ReceiptText } from 'lucide-react';
import { Link } from 'react-router';
import { rupees, time } from '../api';
import { PushCard } from '../auth';
import { InstallCard } from '../install';
import { Badge, btn, Card, cx, Empty, Failed, Rows, StatusBadge, Title } from '../ui';
import { Bars } from './bars';
import { useDesk, useSalon } from './ctx';

export default function Today() {
  const d = useDesk();
  const q = useSalon('/dashboard', { refetchInterval: 60_000 });
  if (q.isPending) return <><Title>Today</Title><Rows h="h-24" /></>;
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />;
  const t = q.data;
  const tasks = [
    t.waiting > 0 && [`${t.waiting} booking${t.waiting > 1 ? 's' : ''} to approve`, 'calendar'], t.toSend > 0 && [`${t.toSend} WhatsApp message${t.toSend > 1 ? 's' : ''} ready to send`, 'inbox/outbox'],
    t.unread > 0 && [`${t.unread} unread message${t.unread > 1 ? 's' : ''}`, 'inbox'], t.newLeads > 0 && [`${t.newLeads} new lead${t.newLeads > 1 ? 's' : ''}`, 'leads'], t.low.length > 0 && [`Low stock: ${t.low.map((p: any) => `${p.name} (${p.stock})`).join(', ')}`, 'catalog?tab=products'],
  ].filter(Boolean) as [string, string][];
  const steps: [boolean, string, string][] = [[t.setup.services > 0, 'Add your services', 'catalog'], [t.setup.staff > 0, 'Add your team', 'team'], [Boolean(d.salon.address), 'Add address, hours and photos', 'settings'], [d.salon.status === 'active' && t.bills > 0, 'Share your QR code', 'share']];
  const stat = (label: string, value: string | number, sub?: string) => <Card className="p-4"><p className="text-sm text-mute">{label}</p><p className="num font-display text-3xl font-semibold">{value}</p>{sub && <p className="text-sm text-mute">{sub}</p>}</Card>;
  return <div className="space-y-6"><Title action={<div className="flex gap-2"><Link className={btn('soft', true)} viewTransition to="/owner/calendar?new=1"><Plus className="size-4" />Booking</Link><Link className={btn('main', true)} viewTransition to="/owner/bills/new"><ReceiptText className="size-4" />New bill</Link></div>}>Today</Title>
    {(!t.setup.services || !t.setup.staff) && d.can('settings') && <Card className="p-5"><h2 className="text-lg">Get ready for your first booking</h2><ul className="mt-2">{steps.map(([ok, l, to]) => <li key={l}><Link viewTransition to={`/owner/${to}`} className="flex min-h-12 items-center gap-3"><span className={cx('grid size-6 place-items-center rounded-full border', ok ? 'border-good bg-good text-card' : 'border-line')}>{ok && <Check className="size-4" />}</span><span className={cx('flex-1 font-medium', ok && 'text-mute line-through')}>{l}</span><ChevronRight className="size-4 text-mute" /></Link></li>)}</ul></Card>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{t.revenue !== null && stat('Sales', rupees(t.revenue), `${t.bills} bill${t.bills === 1 ? '' : 's'}`)}{stat('Bookings', t.bookings, `${t.completed} done`)}{stat('New customers', t.newCustomers)}{stat('New leads', t.newLeads)}</div>
    {tasks.length > 0 && <Card className="divide-y divide-line">{tasks.map(([l, to]) => <Link key={to} viewTransition to={`/owner/${to}`} className="flex min-h-13 items-center gap-3 px-4 py-3 font-medium"><span className="size-2 shrink-0 rounded-full bg-accent" /><span className="flex-1">{l}</span><ChevronRight className="size-4 text-mute" /></Link>)}</Card>}
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5"><div className="mb-2 flex items-center justify-between"><h2 className="text-lg">Next in the chair</h2><Link to="/owner/calendar" viewTransition className="text-sm font-semibold text-accent-ink">Calendar</Link></div>
        {t.next.length ? <ul className="divide-y divide-line">{t.next.map((a: any) => <li key={a.id} className="flex items-center gap-4 py-3"><b className="num w-18 text-sm">{time(a.starts_at)}</b><div className="min-w-0 flex-1"><b className="block truncate">{a.customer}</b><span className="block truncate text-sm text-mute">{a.services} · {a.staff}</span></div><StatusBadge s={a.status} /></li>)}</ul> : <Empty icon={CalendarDays} title="No more bookings today" text="Walk-ins can be billed straight away." />}</Card>
      {t.week.length > 0 && <Card className="p-5"><Bars data={t.week} label="Sales, last 7 days" /></Card>}
    </div>
    <PushCard why="Get new bookings and leads on this phone, even when the app is closed." /><InstallCard name="Salon Desk" />{!d.connected.whatsapp && d.on('whatsapp') && d.can('secrets') && <p className="text-sm text-mute"><Badge>Tip</Badge> Connect WhatsApp in Settings and messages send themselves.</p>}
  </div>;
}
