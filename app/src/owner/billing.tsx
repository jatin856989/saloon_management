import { useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, ReceiptText, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api, ApiError, fullDay, newKey, rupees, time, usePages } from '../api';
import { Bill } from '../receipt';
import { Badge, btn, Button, Card, Chips, Confirm, cx, Empty, Failed, Field, More, Rows, SearchBox, Sheet, Title, useAct, useDebounced } from '../ui';
import { useDesk, useSalon } from './ctx';
import { PickCustomer, type Person } from './people';

export default function Billing() { return <Routes><Route index element={<List />} /><Route path="new" element={<NewBill />} /></Routes>; }

function List() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim());
  const list = usePages(['o', d.salon.id, 'invoices', term], `${d.path}/invoices?q=${encodeURIComponent(term)}`);
  const open = params.get('open') ?? '';
  const [voiding, setVoiding] = useState(false);
  const row = list.items.find((i) => i.id === open);
  return <div><Title action={<Link className={btn('main', true)} viewTransition to="new"><Plus className="size-4" />New bill</Link>}>Bills</Title><SearchBox value={q} onChange={setQ} placeholder="Bill number or customer" />
    <div className="mt-4">{list.isPending ? <Rows /> : list.error ? <Failed error={list.error} retry={() => list.refetch()} /> : !list.items.length ? <Empty icon={ReceiptText} title={term ? 'No bill matches' : 'No bills yet'} text={term ? undefined : 'Your first bill will show here.'} /> : <Card className="divide-y divide-line">{list.items.map((i) => <button key={i.id} onClick={() => setParams({ open: i.id })} className="flex min-h-16 w-full items-center gap-4 px-4 text-left hover:bg-soft"><span className="num w-12 text-sm text-mute">#{i.number}</span><span className="min-w-0 flex-1"><b className="block truncate">{i.customer}</b><span className="text-sm text-mute">{fullDay(i.created_at)}, {time(i.created_at)}{i.methods && ` · ${i.methods}`}</span></span>{i.status === 'void' ? <Badge tone="bad">Voided</Badge> : <b className="num">{rupees(i.total)}</b>}</button>)}</Card>}<More q={list} /></div>
    <Sheet open={Boolean(open)} onClose={() => setParams({})} title="Bill">{open && <><Bill path={`${d.path}/invoices/${open}`} share />{d.can('void') && row?.status !== 'void' && <Button kind="danger" className="mt-3 w-full" onClick={() => setVoiding(true)}>Void this bill</Button>}</>}</Sheet>
    <Confirm open={voiding} onClose={() => setVoiding(false)} title="Void this bill?" text="Stock, points and membership from this bill are taken back. This cannot be undone." action="Void bill" onYes={() => act(async () => { await api(`${d.path}/invoices/${open}/void`, { body: {} }); await qc.invalidateQueries({ queryKey: ['o'] }); await qc.invalidateQueries({ queryKey: ['bill'] }); setParams({}); }, 'Bill voided')} />
  </div>;
}

type Line = { kind: 'service' | 'product' | 'membership'; refId: string; name: string; price: number; qty: number; staffId: string };
function NewBill() {
  const d = useDesk();
  const nav = useNavigate();
  const qc = useQueryClient();
  const appt = useLocation().state?.appointment as any;
  const services = useSalon('/services'), products = useSalon('/products', { enabled: d.on('inventory') }), plans = useSalon('/membership_plans', { enabled: d.on('memberships') }), staff = useSalon('/staff');
  const [who, setWho] = useState<Person | null>(appt ? { id: appt.customer_id, name: appt.customer, phone: appt.phone } : null);
  const [lines, setLines] = useState<Line[]>(() => (appt?.items ?? []).map((i: any) => ({ kind: 'service', refId: i.id, name: i.name, price: i.price, qty: 1, staffId: appt.staff_id })));
  const [tab, setTab] = useState<Line['kind']>('service');
  const [find, setFind] = useState('');
  const [extra, setExtra] = useState({ couponCode: '', discount: '', redeemPoints: '', tip: '' });
  const [pays, setPays] = useState<Record<string, string>>({});
  const [method, setMethod] = useState('upi');
  const [quote, setQuote] = useState<any>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newKey);
  const paise = (s: string) => Math.max(0, Math.round(Number(s || 0) * 100));
  const body = { customerId: who?.id, items: lines.map(({ kind, refId, qty, staffId }) => ({ kind, refId, qty, staffId: staffId || null })), couponCode: extra.couponCode || undefined, discount: paise(extra.discount), redeemPoints: Math.floor(Number(extra.redeemPoints || 0)), tip: paise(extra.tip) };
  const sig = useDebounced(JSON.stringify(body), 350);
  useEffect(() => {
    if (!who || !lines.length) return setQuote(null);
    let live = true;
    api(`${d.path}/quote`, { body: JSON.parse(sig) }).then((x) => { if (live) { setQuote(x); setErr(null); } }, (e) => { if (live) setErr(e); });
    return () => { live = false; };
  }, [sig]); // eslint-disable-line
  const add = (kind: Line['kind'], r: any) => setLines((l) => { const i = l.findIndex((x) => x.kind === kind && x.refId === r.id); return i >= 0 && kind === 'product' ? l.map((x, n) => (n === i ? { ...x, qty: x.qty + 1 } : x)) : i >= 0 && kind === 'membership' ? l : [...l, { kind, refId: r.id, name: r.name, price: r.price, qty: 1, staffId: kind === 'service' ? (l.at(-1)?.staffId ?? '') : '' }]; });
  const edit = (i: number, p: Partial<Line>) => setLines((l) => l.map((x, n) => (n === i ? { ...x, ...p } : x)));
  const prepaid = appt?.prepaid ?? 0;
  const due = quote ? quote.total - prepaid : 0;
  const split = Object.values(pays).reduce((n, v) => n + paise(v), 0);
  const list = ({ service: services, product: products, membership: plans })[tab];
  const shown = (list.data?.items ?? []).filter((r: any) => !find || `${r.name} ${r.category ?? r.brand ?? ''}`.toLowerCase().includes(find.toLowerCase()));
  const save = async () => {
    setBusy(true);
    try {
      const payments = method === 'split' ? Object.entries(pays).map(([m, v]) => ({ method: m, amount: paise(v) })).filter((p) => p.amount) : due > 0 ? [{ method, amount: due }] : [];
      const inv = await api(`${d.path}/invoices`, { key, body: { ...body, appointmentId: appt?.id ?? null, payments } });
      qc.invalidateQueries({ queryKey: ['o'] });
      nav(`/owner/bills?open=${inv.id}`, { replace: true, viewTransition: true });
    } catch (e) { setErr(e as ApiError); setKey(newKey()); } finally { setBusy(false); }
  };
  const input = (k: keyof typeof extra, label: string, money = true) => <Field label={label} error={err?.fields[k]}>{(p) => <input {...p} type={k === 'couponCode' ? 'text' : 'number'} min="0" inputMode={money ? 'decimal' : undefined} value={extra[k]} onChange={(e) => setExtra({ ...extra, [k]: k === 'couponCode' ? e.target.value.toUpperCase() : e.target.value })} />}</Field>;
  return <div><Title back="/owner/bills">New bill</Title><div className="grid gap-5 lg:grid-cols-[1fr_24rem]">
    <div className="space-y-4">{appt ? <Card className="p-4"><b>{appt.customer}</b><p className="text-sm text-mute">Booking at {time(appt.starts_at)}</p></Card> : <PickCustomer value={who} onChange={setWho} />}
      <Card className="p-4"><Chips label="Item type" value={tab} onChange={(t) => { setTab(t); setFind(''); }} options={[['service', 'Services'], ...(d.on('inventory') ? [['product', 'Products']] : []), ...(d.on('memberships') ? [['membership', 'Memberships']] : [])] as [Line['kind'], string][]} /><div className="mt-3"><SearchBox value={find} onChange={setFind} placeholder={`Find a ${tab}`} /></div>
        <div className="mt-3 grid max-h-72 gap-2 overflow-y-auto sm:grid-cols-2">{list.isPending ? <Rows n={3} h="h-14" /> : shown.map((r: any) => <button key={r.id} type="button" disabled={tab === 'product' && r.stock < 1} onClick={() => add(tab, r)} className="flex min-h-14 items-center justify-between gap-2 rounded-xl border border-line px-3 text-left hover:bg-soft disabled:opacity-45"><span className="min-w-0"><b className="block truncate text-sm">{r.name}</b><span className="text-xs text-mute">{tab === 'product' ? `${r.stock} in stock` : tab === 'service' ? r.category : `${Number(r.discount_pct)}% off, ${r.validity_days} days`}</span></span><span className="num text-sm font-semibold">{rupees(r.price)}</span></button>)}{!list.isPending && !shown.length && <p className="py-4 text-mute">Nothing here yet.</p>}</div></Card></div>
    <Card className="h-fit p-5 lg:sticky lg:top-20"><h2 className="mb-2 text-lg">Bill</h2>
      {!lines.length && <p className="py-3 text-mute">Tap items to add them.</p>}
      {lines.map((l, i) => <div key={i} className="border-b border-line py-3"><div className="flex items-center gap-2"><b className="min-w-0 flex-1 truncate">{l.name}</b>{l.kind === 'product' && <><button aria-label="One less" className="grid size-9 place-items-center rounded-lg bg-soft" onClick={() => (l.qty > 1 ? edit(i, { qty: l.qty - 1 }) : setLines(lines.filter((_, n) => n !== i)))}><Minus className="size-4" /></button><span className="num w-5 text-center">{l.qty}</span><button aria-label="One more" className="grid size-9 place-items-center rounded-lg bg-soft" onClick={() => edit(i, { qty: l.qty + 1 })}><Plus className="size-4" /></button></>}<span className="num font-semibold">{rupees(l.price * l.qty)}</span><button aria-label={`Remove ${l.name}`} className="grid size-9 place-items-center text-mute" onClick={() => setLines(lines.filter((_, n) => n !== i))}><Trash2 className="size-4" /></button></div>
        <select aria-label={`Who did ${l.name}`} value={l.staffId} onChange={(e) => edit(i, { staffId: e.target.value })} className="mt-1 min-h-9 bg-transparent text-sm text-mute"><option value="">{l.kind === 'service' ? 'Who did it? (for commission)' : 'Sold by'}</option>{staff.data?.items.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>)}
      {lines.length > 0 && <details className="py-2" open={Boolean(err && Object.keys(err.fields).length) || undefined}><summary className="min-h-10 cursor-pointer py-2 font-semibold text-accent-ink">Coupon, discount, points, tip</summary><div className="grid grid-cols-2 gap-3 pb-2">{input('couponCode', 'Coupon')}{input('discount', 'Discount ₹')}{d.on('loyalty') && input('redeemPoints', `Points${quote ? ` (${quote.pointsAvailable})` : ''}`, false)}{input('tip', 'Tip ₹')}</div></details>}
      {quote && lines.length > 0 && <div className="num space-y-1 border-t border-line pt-3"><p className="flex justify-between"><span>Subtotal</span><span>{rupees(quote.subtotal)}</span></p>{quote.discount > 0 && <p className="flex justify-between text-good"><span>{quote.discountNote}</span><span>−{rupees(quote.discount)}</span></p>}{quote.pointsValue > 0 && <p className="flex justify-between text-good"><span>Points</span><span>−{rupees(quote.pointsValue)}</span></p>}{quote.tax > 0 && <p className="flex justify-between"><span>GST</span><span>{rupees(quote.tax)}</span></p>}{quote.tip > 0 && <p className="flex justify-between"><span>Tip</span><span>{rupees(quote.tip)}</span></p>}{prepaid > 0 && <p className="flex justify-between text-good"><span>Paid online</span><span>−{rupees(prepaid)}</span></p>}<p className="flex justify-between font-display text-2xl font-bold"><span>To pay</span><span>{rupees(due)}</span></p></div>}
      {quote && due > 0 && <div className="mt-4"><div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Payment">{[['upi', 'UPI'], ['cash', 'Cash'], ['card', 'Card'], ['split', 'Split']].map(([k, l]) => <button key={k} role="radio" aria-checked={method === k} onClick={() => setMethod(k!)} className={cx('min-h-11 rounded-xl border font-semibold', method === k ? 'border-ink bg-ink text-bg' : 'border-line')}>{l}</button>)}</div>
        {method === 'split' && <div className="mt-3 grid grid-cols-3 gap-2">{[['upi', 'UPI'], ['cash', 'Cash'], ['card', 'Card']].map(([k, l]) => <Field key={k} label={l!}>{(p) => <input {...p} type="number" min="0" value={pays[k!] ?? ''} onChange={(e) => setPays({ ...pays, [k!]: e.target.value })} />}</Field>)}<p className={cx('num col-span-3 text-sm', split === due ? 'text-good' : 'text-mute')}>{split === due ? 'Adds up' : split < due ? `${rupees(due - split)} left` : `${rupees(split - due)} too much`}</p></div>}</div>}
      {err && <p role="alert" className="mt-3 rounded-xl bg-bad/10 px-4 py-3 font-medium text-bad">{err.message}</p>}
      <Button className="mt-4 w-full" busy={busy} disabled={!who || !lines.length || !quote || Boolean(err) || sig !== JSON.stringify(body) || (method === 'split' && due > 0 && split !== due)} onClick={save}>{!who ? 'Choose a customer' : 'Save bill'}</Button></Card>
  </div></div>;
}
