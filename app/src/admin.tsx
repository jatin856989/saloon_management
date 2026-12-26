import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Copy, Plus, ScrollText, Store, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ago, api, fullDay, rupees, showPhone, usePages } from './api';
import { Account, Center, SignIn, useMe } from './auth';
import { AutoForm, Badge, btn, Button, Card, Chips, Empty, Failed, More, Rows, SearchBox, Sheet, Splash, Title, Toggle, useAct, useDebounced, useToast } from './ui';

const FEATURES: [string, string][] = [['booking', 'Online booking'], ['online_payments', 'Online payments'], ['whatsapp', 'WhatsApp'], ['campaigns', 'Campaigns'], ['loyalty', 'Loyalty points'], ['memberships', 'Memberships'], ['inventory', 'Stock'], ['reviews', 'Reviews'], ['gallery', 'Gallery']];
export default function Admin() {
  const me = useMe();
  const [tab, setTab] = useState('salons');
  if (me.isPending) return <Splash />;
  if (!me.data?.user) return <Center title="Platform admin"><SignIn allowNew={false} /></Center>;
  if (!me.data.user.is_admin) return <Center title="Not for this account" text="Only the platform team can open this page."><Account /></Center>;
  return <main className="mx-auto max-w-6xl p-4 pb-16 lg:p-8"><Title action={<Link to="/owner/" className={btn('soft', true)}>Salon Desk</Link>}>Platform admin</Title>
    {!me.data.user.totp_enabled && <p className="mb-4 rounded-xl bg-warn/12 px-4 py-3 font-medium text-warn">This account controls every salon. Turn on two-step sign-in in Account.</p>}
    <Chips label="Section" value={tab} onChange={setTab} options={[['salons', 'Salons'], ['users', 'People'], ['health', 'Health'], ['audit', 'Activity'], ['account', 'Account']]} /><div className="mt-5">{tab === 'salons' ? <Salons /> : tab === 'users' ? <People /> : tab === 'health' ? <Health /> : tab === 'audit' ? <Audit /> : <div className="max-w-lg"><Account /></div>}</div></main>;
}
function LinkBox({ link, note }: { link: string; note: string }) { const toast = useToast(); return <div className="space-y-4"><p>{note}</p><p className="rounded-xl bg-soft p-3 text-sm break-all select-all">{link}</p><Button icon={Copy} onClick={async () => { await navigator.clipboard.writeText(link); toast('Copied'); }}>Copy link</Button></div>; }
function Salons() {
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [add, setAdd] = useState(false);
  const [made, setMade] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const term = useDebounced(q.trim());
  const stats = useQuery({ queryKey: ['admin', 'stats'], queryFn: () => api('/admin/stats') });
  const list = usePages(['admin', 'salons', term, status], `/admin/salons?q=${encodeURIComponent(term)}&status=${status}`);
  const done = () => qc.invalidateQueries({ queryKey: ['admin'] });
  const patch = (s: any, body: object) => api(`/admin/salons/${s.id}`, { method: 'PATCH', body }).then(done);
  const s = stats.data;
  return <div><div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">{(s ? [['Live salons', s.active], ['Waiting', s.pending], ['Plan ending', s.expiring], ['Bookings, 30 days', s.bookings30], ['Sales, 30 days', rupees(s.revenue30)]] : Array(5).fill(['', ''])).map(([l, v], i) => <Card key={i} className="min-h-22 p-4"><p className="text-sm text-mute">{l}</p><p className="num font-display text-2xl font-semibold">{v}</p></Card>)}</div>
    <div className="flex gap-2"><div className="flex-1"><SearchBox value={q} onChange={setQ} placeholder="Name, link or city" /></div><Button icon={Plus} onClick={() => setAdd(true)}>Add salon</Button></div><div className="my-3"><Chips label="Status" value={status} onChange={setStatus} options={[['', 'All'], ['pending', 'Waiting'], ['active', 'Live'], ['suspended', 'Suspended']]} /></div>
    {list.isPending ? <Rows h="h-28" /> : list.error ? <Failed error={list.error} retry={() => list.refetch()} /> : !list.items.length ? <Empty icon={Store} title="No salons here" /> : <div className="grid gap-3 lg:grid-cols-2">{list.items.map((x) => <Card key={x.id} className="p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><b className="block truncate text-lg">{x.name}</b><span className="text-sm text-mute">{x.city} · /s/{x.slug} · {x.owner}</span></div><Badge tone={x.status === 'active' ? 'good' : x.status === 'pending' ? 'warn' : 'bad'}>{{ active: 'Live', pending: 'Waiting', suspended: 'Suspended' }[x.status as string]}</Badge></div><p className="num mt-2 text-sm text-mute">{x.customers} customers · {x.bookings30} bookings in 30 days · {x.plan}{x.plan_expires_on && ` till ${fullDay(x.plan_expires_on)}`}</p>
      <div className="mt-3 flex flex-wrap gap-2">{x.status === 'pending' && <Button small onClick={() => act(() => patch(x, { status: 'active' }), `${x.name} is live`)}>Approve</Button>}<Button small kind="soft" onClick={() => setEdit(x)}>Manage</Button><a className={btn('soft', true)} href={`/owner/?salon=${x.id}`}>Open desk</a>{x.status === 'active' && <a className={btn('soft', true)} href={`/s/${x.slug}/`} target="_blank" rel="noreferrer">Customer app</a>}{x.status !== 'pending' && <Button small kind="text" onClick={() => { const next = x.status === 'active' ? 'suspended' : 'active'; act(() => patch(x, { status: next })).then(() => toast({ text: `${x.name}: ${next}`, undo: () => act(() => patch(x, { status: x.status })) })); }}>{x.status === 'active' ? 'Suspend' : 'Make live'}</Button>}</div></Card>)}</div>}<More q={list} />
    <Sheet open={add} onClose={() => { setAdd(false); setMade(null); }} title={made ? `${made.name} is ready` : 'Add salon'}>{made ? (made.link ? <LinkBox link={made.link} note="Send this to the owner. It works once, for 3 days, and sets their password." /> : <p>The owner already has an account and will see this salon after signing in.</p>) : <AutoForm action="Create salon" fields={[{ name: 'name', label: 'Salon name' }, { name: 'city', label: 'City', half: true }, { name: 'slug', label: 'Link name (optional)', half: true, placeholder: 'glow-studio' }, { name: 'ownerName', label: 'Owner name' }, { name: 'ownerPhone', label: 'Owner mobile', type: 'tel' }]} submit={async (v) => { setMade(await api('/admin/salons', { body: v })); done(); }} />}</Sheet>
    <Sheet open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.name ?? ''}>{edit && <Manage s={edit} save={async (b) => { await patch(edit, b); setEdit(null); toast('Saved'); }} />}</Sheet></div>;
}
function Manage({ s, save }: { s: any; save: (b: any) => Promise<void> }) {
  const [f, setF] = useState<Record<string, boolean>>(s.features);
  return <AutoForm initial={s} action="Save" fields={[{ name: 'plan', label: 'Plan', type: 'select', half: true, options: [['trial', 'Trial'], ['basic', 'Basic'], ['pro', 'Pro']] }, { name: 'plan_expires_on', label: 'Plan ends', type: 'date', nullable: true, half: true }, { name: 'website_url', label: 'Website we built for them', type: 'url', placeholder: 'https://', hint: 'Shows a Website button in the customer app' }, { name: 'slug', label: 'Link name', hint: 'Changing this breaks printed QR codes and installed apps' }]} extra={<fieldset><legend className="text-sm font-semibold">Features</legend>{FEATURES.map(([k, l]) => <Toggle key={k} label={l} on={f[k] !== false} onChange={(on) => setF({ ...f, [k]: on })} />)}</fieldset>} submit={(v) => save({ ...v, features: f })} />;
}
function People() {
  const qc = useQueryClient();
  const act = useAct();
  const [q, setQ] = useState('');
  const [link, setLink] = useState('');
  const term = useDebounced(q.trim());
  const list = usePages(['admin', 'users', term], `/admin/users?q=${encodeURIComponent(term)}`);
  const run = async (u: any, a: string, ok: string) => { const r = await act(() => api(`/admin/users/${u.id}/${a}`, { body: {} }), a === 'reset-password' ? undefined : ok); qc.invalidateQueries({ queryKey: ['admin'] }); if (r?.link) setLink(r.link); };
  return <div><SearchBox value={q} onChange={setQ} placeholder="Name or number" /><div className="mt-4">{list.isPending ? <Rows /> : !list.items.length ? <Empty icon={Users} title="Nobody found" /> : <Card className="divide-y divide-line">{list.items.map((u) => <div key={u.id} className="flex flex-wrap items-center gap-2 p-4"><div className="min-w-48 flex-1"><b>{u.name}</b> {u.is_admin && <Badge tone="accent">Admin</Badge>} {u.disabled_at && <Badge tone="bad">Disabled</Badge>}<span className="num block text-sm text-mute">{showPhone(u.phone)}{u.works_at && ` · ${u.works_at}`}</span></div><Button small kind="soft" onClick={() => run(u, 'reset-password', '')}>Password link</Button>{u.totp_enabled && <Button small kind="soft" onClick={() => run(u, 'reset-2fa', 'Two-step sign-in removed')}>Reset two-step</Button>}<Button small kind="text" onClick={() => run(u, u.disabled_at ? 'enable' : 'disable', u.disabled_at ? 'Enabled' : 'Disabled')}>{u.disabled_at ? 'Enable' : 'Disable'}</Button></div>)}</Card>}<More q={list} /></div><Sheet open={Boolean(link)} onClose={() => setLink('')} title="Password link"><LinkBox link={link} note="Make sure you are talking to the right person, then send this. It works once, for 24 hours." /></Sheet></div>;
}
function Health() {
  const act = useAct();
  const q = useQuery({ queryKey: ['admin', 'health'], queryFn: () => api('/admin/health'), refetchInterval: 15000 });
  if (q.isPending) return <Rows />;
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />;
  const h = q.data;
  const row = (l: string, v: string, ok: boolean | null = null) => <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line last:border-0"><span>{l}</span><span className="num flex items-center gap-2 font-semibold">{v}{ok !== null && <Badge tone={ok ? 'good' : 'bad'}>{ok ? 'OK' : 'Check'}</Badge>}</span></div>;
  return <div className="grid gap-4 lg:grid-cols-2"><Card className="p-5"><h2 className="mb-2 flex items-center gap-2 text-lg"><Activity className="size-5" />Servers</h2>{row('Database', `${h.dbMs} ms`, h.dbMs < 200)}{row('Redis', h.redis === null ? 'Not used' : h.redis ? 'Up' : 'Down', h.redis !== false)}{row('Worker', h.workerSeconds === null ? 'No signal' : `${h.workerSeconds} s ago`, h.workerSeconds !== null && h.workerSeconds < 45)}{row('Phone notifications', h.push ? 'On' : 'Off', h.push)}{row('WhatsApp webhook keys', h.whatsappWebhook ? 'Set' : 'Not set')}{row('Release', h.release)}</Card>
    <Card className="p-5"><h2 className="mb-2 text-lg">Speed and jobs</h2>{row('Half of requests under', h.latency.p50 === null ? 'No data' : `${h.latency.p50} ms`)}{row('95% of requests under', h.latency.p95 === null ? 'No data' : `${h.latency.p95} ms`, h.latency.p95 === null ? null : h.latency.p95 < 500)}{row('99% of requests under', h.latency.p99 === null ? 'No data' : `${h.latency.p99} ms`)}{row('Jobs done today', String(h.jobs.done))}{row('Jobs waiting', String(h.jobs.waiting), h.jobs.waiting < 100)}{row('Jobs failed', String(h.jobs.failed), h.jobs.failed === 0)}</Card>
    {h.failures.length > 0 && <Card className="p-5 lg:col-span-2"><div className="flex items-center justify-between"><h2 className="text-lg">Failed jobs</h2><Button small kind="soft" onClick={() => act(async () => { await api('/admin/jobs/retry', { body: {} }); q.refetch(); }, 'Trying again')}>Try all again</Button></div>{h.failures.map((f: any) => <p key={f.id} className="border-b border-line py-2 text-sm"><b>{f.kind}</b> {f.last_error} <span className="text-mute">{ago(f.failed_at)}</span></p>)}</Card>}</div>;
}
function Audit() {
  const q = usePages(['admin', 'audit'], '/admin/audit');
  if (q.isPending) return <Rows />;
  return !q.items.length ? <Empty icon={ScrollText} title="Nothing yet" /> : <Card className="divide-y divide-line">{q.items.map((l) => <div key={l.id} className="flex flex-wrap gap-x-3 px-4 py-2.5 text-sm"><b>{l.action}</b><span>{l.user ?? 'Nobody signed in'}</span>{l.salon && <span className="text-mute">{l.salon}</span>}<span className="min-w-0 flex-1 truncate text-mute">{Object.keys(l.meta).length > 0 && JSON.stringify(l.meta)}</span><span className="text-mute">{ago(l.created_at)}</span></div>)}<More q={q} /></Card>;
}
