import { Download, Wallet } from 'lucide-react';
import { useState } from 'react';
import { fullDay, iso, plusDays, rupees } from '../api';
import { btn, Card, Chips, Failed, Rows, Title } from '../ui';
import { Bars } from './bars';
import { Crud } from './crud';
import { useDesk, useSalon } from './ctx';

export default function Reports() {
  const d = useDesk();
  const [tab, setTab] = useState('sales');
  const [from, setFrom] = useState(plusDays(iso(), -29));
  const [to, setTo] = useState(iso());
  const quick = (k: string) => { const t = iso(); setTo(t); setFrom(k === 'today' ? t : k === '7' ? plusDays(t, -6) : k === '30' ? plusDays(t, -29) : `${t.slice(0, 7)}-01`); };
  const now = iso();
  const which = to !== now ? '' : from === now ? 'today' : from === plusDays(now, -6) ? '7' : from === plusDays(now, -29) ? '30' : from === `${now.slice(0, 7)}-01` ? 'month' : '';
  return <div><Title>Reports</Title><Chips label="Section" value={tab} onChange={setTab} options={[['sales', 'Sales'], ['expenses', 'Expenses'], ['export', 'Download']]} /><div className="mt-4">
    {tab === 'sales' && <><div className="mb-4 flex flex-wrap items-center gap-2"><Chips label="Range" value={which} onChange={quick} options={[['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['month', 'This month']]} /><div className="flex items-center gap-2"><input aria-label="From" type="date" className="field min-h-10! py-1!" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /><span>to</span><input aria-label="To" type="date" className="field min-h-10! py-1!" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></div></div><Sales from={from} to={to} /></>}
    {tab === 'expenses' && <Crud table="expenses" one="Expense" icon={Wallet} empty="Rent, salaries, products. They are taken off your sales in the report." blank={{ spent_on: iso() }} row={(x) => <div className="flex items-center justify-between gap-3 pr-2"><div><b>{x.category}</b><span className="block text-sm text-mute">{fullDay(x.spent_on)}{x.note && ` · ${x.note}`}</span></div><b className="num">{rupees(x.amount)}</b></div>} fields={[{ name: 'category', label: 'Category', suggest: ['Rent', 'Salary', 'Products', 'Electricity', 'Marketing', 'Repairs', 'Other'] }, { name: 'amount', label: 'Amount', type: 'money', half: true }, { name: 'spent_on', label: 'Date', type: 'date', half: true }, { name: 'note', label: 'Note' }]} />}
    {tab === 'export' && <div className="grid gap-3 sm:grid-cols-3">{[['bills', 'All bills'], ['customers', 'All customers'], ['expenses', 'All expenses']].map(([k, l]) => <Card key={k} className="p-5"><h2 className="text-lg">{l}</h2><p className="mb-4 text-sm text-mute">Opens in Excel or Google Sheets.</p><a className={btn('soft', true)} href={`/api${d.path}/export/${k}`} download><Download className="size-4" />Download CSV</a></Card>)}</div>}</div></div>;
}
function Sales({ from, to }: { from: string; to: string }) {
  const q = useSalon(`/reports?from=${from}&to=${to}`);
  if (q.isPending) return <Rows h="h-28" />;
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />;
  const r = q.data;
  const by = new Map(r.days.map((x: any) => [x.d, x.total]));
  const all: { d: string; total: number }[] = [];
  for (let x = from; x <= to && all.length < 400; x = plusDays(x, 1)) all.push({ d: x, total: Number(by.get(x) ?? 0) });
  // Long ranges are shown by month so bars stay readable.
  const sums: Record<string, number> = {};
  for (const x of all) sums[x.d.slice(0, 7)] = (sums[x.d.slice(0, 7)] ?? 0) + x.total;
  const months = Object.entries(sums).map(([m, total]) => ({ d: `${m}-01`, total }));
  const tile = (l: string, v: string | number, s?: string) => <Card className="p-4"><p className="text-sm text-mute">{l}</p><p className="num font-display text-2xl font-semibold">{v}</p>{s && <p className="num text-sm text-mute">{s}</p>}</Card>;
  const table = (title: string, rows: { k: string; a: string; b: string; share: number }[]) => <Card className="p-5"><h2 className="mb-2 text-lg">{title}</h2>{rows.length ? rows.map((x) => <div key={x.k} className="py-2"><div className="flex justify-between gap-3"><span className="truncate font-medium">{x.k}</span><b className="num">{x.a}</b></div><div className="mt-1 h-1.5 rounded bg-soft"><div className="h-full rounded bg-accent" style={{ width: `${x.share * 100}%` }} /></div><span className="num text-sm text-mute">{x.b}</span></div>) : <p className="py-3 text-mute">Nothing in this period.</p>}</Card>;
  const top = (l: any[], k: string) => Math.max(1, ...l.map((x) => x[k]));
  return <div className="space-y-4"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tile('Sales', rupees(r.revenue), `${r.bills} bills`)}{tile('Average bill', rupees(r.bills ? Math.round(r.revenue / r.bills) : 0))}{tile('Expenses', rupees(r.expenses))}{tile('Left after expenses', rupees(r.revenue - r.tax - r.tips - r.expenses), 'without GST and tips')}{tile('Bookings', r.bookings.total, `${r.bookings.online} from the app`)}{tile('No-shows', r.bookings.no_show, `${r.bookings.cancelled} cancelled`)}{tile('Customers', r.customers.seen, `${r.customers.fresh} new`)}{tile('GST collected', rupees(r.tax), `Discounts ${rupees(r.discounts)}`)}</div>
    <Card className="p-5"><Bars data={all.length > 62 ? months : all} label={all.length > 62 ? 'Sales by month' : 'Sales by day'} /></Card>
    <div className="grid gap-4 lg:grid-cols-3">{table('Top sellers', r.items.map((x: any) => ({ k: x.name, a: rupees(x.total), b: `${x.qty} sold`, share: x.total / top(r.items, 'total') })))}{table('Team', r.staff.map((x: any) => ({ k: x.name, a: rupees(x.sales), b: `${x.items} services · commission ${rupees(x.commission)}`, share: x.sales / top(r.staff, 'sales') })))}{table('How they paid', r.methods.map((x: any) => ({ k: ({ cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online' } as any)[x.method], a: rupees(x.total), b: `${Math.round((x.total / Math.max(1, r.methods.reduce((n: number, y: any) => n + y.total, 0))) * 100)}%`, share: x.total / top(r.methods, 'total') })))}</div></div>;
}
