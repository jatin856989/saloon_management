import { useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Phone, Smartphone, UserRoundPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router';
import { api, day, fullDay, rupees, showPhone, usePages, wa } from '../api';
import { AutoForm, Badge, btn, Button, Card, Chips, Confirm, Empty, Failed, More, Rows, SearchBox, Sheet, StatusBadge, Title, useAct, useDebounced, useToast, type FieldDef } from '../ui';
import { useDesk, useSalon } from './ctx';

const FIELDS: FieldDef[] = [{ name: 'name', label: 'Name' }, { name: 'phone', label: 'Mobile number', type: 'tel' }, { name: 'birthday', label: 'Birthday', type: 'date', nullable: true, half: true }, { name: 'gender', label: 'Gender', type: 'select', half: true, options: [['', 'Not set'], ['female', 'Female'], ['male', 'Male'], ['other', 'Other']] }, { name: 'tags', label: 'Tags', type: 'words', hint: 'Separate with commas: VIP, bridal' }, { name: 'notes', label: 'Notes for the team', type: 'area', placeholder: 'Allergies, colour formula, preferences' }, { name: 'marketing_ok', label: 'Send offers and wishes', type: 'toggle' }];
export default function Customers() { return <Routes><Route index element={<List />} /><Route path=":id" element={<One />} /></Routes>; }

function List() {
  const d = useDesk();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [seg, setSeg] = useState('');
  const [add, setAdd] = useState(false);
  const term = useDebounced(q.trim());
  const list = usePages(['o', d.salon.id, 'customers', term, seg], `${d.path}/customers?q=${encodeURIComponent(term)}&segment=${seg}`);
  return <div><Title action={<Button small icon={UserRoundPlus} onClick={() => setAdd(true)}>Add</Button>}>Customers</Title><SearchBox value={q} onChange={setQ} placeholder="Name or number" /><div className="my-3"><Chips label="Group" value={seg} onChange={setSeg} options={[['', 'All'], ['new', 'New'], ['regular', 'Regulars'], ['inactive', 'Not seen lately'], ['members', 'Members']]} /></div>
    {list.isPending ? <Rows /> : list.error ? <Failed error={list.error} retry={() => list.refetch()} /> : !list.items.length ? <Empty icon={Users} title={term || seg ? 'Nobody here' : 'No customers yet'} text={term || seg ? undefined : 'They are added when they book, or when you bill them.'} /> : <Card className="divide-y divide-line">{list.items.map((c) => <Link key={c.id} viewTransition to={c.id} className="flex min-h-16 items-center gap-3 px-4 py-2 hover:bg-soft"><div className="min-w-0 flex-1"><b className="flex items-center gap-1.5 truncate">{c.name}{c.has_app && <Smartphone className="size-3.5 text-mute" aria-label="Has the app" />}{c.duplicate && <Badge tone="warn">Same number</Badge>}{c.tags.slice(0, 2).map((t: string) => <Badge key={t}>{t}</Badge>)}</b><span className="num text-sm text-mute">{showPhone(c.phone) || 'No number'}</span></div><div className="num text-right text-sm"><b className="block">{rupees(c.spent)}</b><span className="text-mute">{c.visits} visit{c.visits === 1 ? '' : 's'}</span></div></Link>)}</Card>}<More q={list} />
    <Sheet open={add} onClose={() => setAdd(false)} title="Add customer"><AutoForm fields={FIELDS} initial={{ marketing_ok: true }} action="Add customer" submit={async (v) => { const c = await api(`${d.path}/customers`, { body: v }); nav(c.id); }} /></Sheet></div>;
}
function One() {
  const { id } = useParams();
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [merge, setMerge] = useState<any>(null);
  const q = useSalon(`/customers/${id}`);
  if (q.isPending) return <Rows h="h-24" />;
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />;
  const c = q.data;
  const member = c.memberships.find((m: any) => Date.parse(m.ends_on) >= Date.now() - 86400000);
  return <div className="space-y-5"><Title back="/owner/customers" action={<Button small kind="soft" onClick={() => setEdit(true)}>Edit</Button>}>{c.name}</Title>
    {c.duplicates.map((x: any) => <Card key={x.id} className="flex items-center gap-3 border-warn/40 p-4"><p className="flex-1"><b>{x.name}</b> has the same number ({x.visits} visits). Is it the same person?</p><Button small onClick={() => setMerge(x)}>Merge</Button></Card>)}
    <div className="flex flex-wrap gap-2">{c.phone && <><a className={btn('soft', true)} href={`tel:+${c.phone}`}><Phone className="size-4" />{showPhone(c.phone)}</a><a className={btn('soft', true)} href={wa(c.phone, `Hi ${c.name.split(' ')[0]}, `)} target="_blank" rel="noreferrer"><MessageCircle className="size-4" />WhatsApp</a></>}{c.tags.map((t: string) => <Badge key={t}>{t}</Badge>)}</div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[['Spent', rupees(c.spent)], ['Visits', c.visits], ['Points', c.points], ['Last visit', c.last_visit_at ? day(c.last_visit_at) : 'Never']].map(([l, v]) => <Card key={l as string} className="p-4"><p className="text-sm text-mute">{l}</p><p className="num font-display text-2xl font-semibold">{v}</p></Card>)}</div>
    {member && <p className="rounded-xl bg-tint px-4 py-3 font-medium text-accent-ink">{member.name} member, {member.discount_pct}% off till {fullDay(member.ends_on)}</p>}{c.notes && <p className="rounded-xl bg-warn/12 px-4 py-3 whitespace-pre-line">{c.notes}</p>}
    <div className="grid gap-4 lg:grid-cols-2"><Card className="p-5"><h2 className="text-lg">Visits</h2>{c.visits_list.length ? <ul className="divide-y divide-line">{c.visits_list.map((v: any) => <li key={v.id} className="flex items-center gap-3 py-3"><div className="min-w-0 flex-1"><b className="block truncate">{v.services}</b><span className="text-sm text-mute">{fullDay(v.starts_at)} · {v.staff}</span></div><StatusBadge s={v.status} /></li>)}</ul> : <p className="py-4 text-mute">No bookings yet.</p>}</Card>
      <Card className="p-5"><h2 className="text-lg">Bills</h2>{c.bills.length ? <ul className="divide-y divide-line">{c.bills.map((b: any) => <li key={b.id}><Link to={`/owner/bills?open=${b.id}`} className="num flex justify-between py-3"><span>#{b.number} <span className="text-sm text-mute">{fullDay(b.created_at)}</span></span>{b.status === 'void' ? <Badge tone="bad">Voided</Badge> : <b>{rupees(b.total)}</b>}</Link></li>)}</ul> : <p className="py-4 text-mute">No bills yet.</p>}</Card></div>
    <Sheet open={edit} onClose={() => setEdit(false)} title="Edit customer"><AutoForm fields={FIELDS} initial={c} action="Save" submit={async (v) => { await api(`${d.path}/customers/${id}`, { method: 'PUT', body: v }); await qc.invalidateQueries({ queryKey: ['o'] }); setEdit(false); toast('Saved'); }} /></Sheet>
    <Confirm open={Boolean(merge)} onClose={() => setMerge(null)} title="Merge these two?" text={`Visits, bills, points and notes of ${merge?.name} move to ${c.name}. This cannot be undone.`} action="Merge" onYes={() => act(async () => { await api(`${d.path}/customers/${id}/merge`, { body: { from: merge.id } }); await qc.invalidateQueries({ queryKey: ['o'] }); }, 'Merged')} />
  </div>;
}
