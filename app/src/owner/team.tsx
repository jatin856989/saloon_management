import { useQueryClient } from '@tanstack/react-query';
import { CalendarOff, KeyRound, Pencil, Trash2, UserRoundPlus } from 'lucide-react';
import { useState } from 'react';
import { api, day, showPhone, time, wa } from '../api';
import { AutoForm, Badge, btn, Button, Card, Failed, Photo, Rows, Sheet, Title, Toggle, useAct, useToast } from '../ui';
import { useDesk, useSalon } from './ctx';
import { Hours } from './hours';

export default function Team() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const q = useSalon('/staff'), services = useSalon('/services');
  const [edit, setEdit] = useState<any>(null);
  const [off, setOff] = useState<any>(null);
  const [login, setLogin] = useState<any>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['o'] });
  if (q.isPending) return <><Title>Team</Title><Rows h="h-28" /></>;
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />;
  return <div><Title action={<Button small icon={UserRoundPlus} onClick={() => setEdit({ role: 'stylist', bookable: true, service_ids: [], commission_pct: 0 })}>Add</Button>}>Team</Title>
    <div className="grid gap-3 lg:grid-cols-2">{q.data.items.map((s: any) => <Card key={s.id} className="p-4"><div className="flex gap-4"><Photo id={s.photo_media} small alt={s.name} className="nail h-20 w-15 text-lg" /><div className="min-w-0 flex-1"><b className="text-lg">{s.name}</b><p className="text-sm text-mute">{[s.title, showPhone(s.phone)].filter(Boolean).join(' · ')}</p><div className="mt-1.5 flex flex-wrap gap-1.5"><Badge>{s.role}</Badge>{s.bookable && <Badge tone="accent">Takes bookings</Badge>}{s.commission_pct > 0 && <Badge>{s.commission_pct}% commission</Badge>}{s.has_login && <Badge tone="good">Can sign in</Badge>}</div></div></div>
      {q.data.off.filter((o: any) => o.staff_id === s.id).map((o: any) => <div key={o.id} className="mt-2 flex items-center justify-between rounded-lg bg-soft pl-3 text-sm"><span>Off {day(o.starts_at)} {time(o.starts_at)} to {day(o.ends_at)} {time(o.ends_at)}{o.reason && `: ${o.reason}`}</span><button className="min-h-9 px-3 font-semibold" onClick={() => act(async () => { await api(`${d.path}/time-off/${o.id}`, { method: 'DELETE', body: {} }); done(); }, 'Time off removed')}>Remove</button></div>)}
      <div className="mt-3 flex flex-wrap gap-2"><Button small kind="soft" icon={Pencil} onClick={() => setEdit(s)}>Edit</Button>{s.bookable && <Button small kind="soft" icon={CalendarOff} onClick={() => setOff(s)}>Time off</Button>}{s.role !== 'owner' && <Button small kind="soft" icon={KeyRound} onClick={async () => { const r = await act(() => api(`${d.path}/staff/${s.id}/login`, { body: {} })); if (r) { done(); setLogin({ ...s, ...r }); } }}>Login</Button>}{s.role !== 'owner' && <Button small kind="text" icon={Trash2} aria-label={`Remove ${s.name}`} onClick={() => act(async () => { await api(`${d.path}/staff/${s.id}/archive`, { body: { archived: true } }); done(); toast({ text: `${s.name} removed`, undo: () => act(async () => { await api(`${d.path}/staff/${s.id}/archive`, { body: { archived: false } }); done(); }) }); })} />}</div></Card>)}</div>
    <Sheet open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.name}` : 'Add to team'}>{edit && <StaffForm s={edit} services={services.data?.items ?? []} done={() => { done(); setEdit(null); toast('Saved'); }} />}</Sheet>
    <Sheet open={Boolean(off)} onClose={() => setOff(null)} title={off ? `Time off for ${off.name}` : ''}>{off && <AutoForm action="Save" fields={[{ name: 'from', label: 'From', type: 'date', half: true }, { name: 'to', label: 'To', type: 'date', half: true }, { name: 'start', label: 'Start time (optional)', type: 'time', half: true, nullable: true }, { name: 'end', label: 'End time (optional)', type: 'time', half: true, nullable: true }, { name: 'reason', label: 'Reason' }]} submit={async (v) => { const r = await api(`${d.path}/staff/${off.id}/time-off`, { body: v }); done(); setOff(null); toast(r.clashes ? `Saved. ${r.clashes} booking${r.clashes > 1 ? 's' : ''} in this time still need moving.` : 'Time off saved'); }} />}</Sheet>
    <Sheet open={Boolean(login)} onClose={() => setLogin(null)} title="Sign-in for the team">{login && (login.link ? <div className="space-y-4"><p>Send this link to {login.name}. It works once, for 3 days, and lets them choose a password.</p><p className="rounded-xl bg-soft p-3 text-sm break-all select-all">{login.link}</p><a className={btn()} target="_blank" rel="noreferrer" href={wa(login.phone, `Hi ${login.name}, set your ${d.salon.name} password here: ${login.link}`)}>Send on WhatsApp</a></div> : <p>{login.name} already has an account. They sign in with {showPhone(login.phone)} and their own password at {location.host}/owner/</p>)}</Sheet></div>;
}
function StaffForm({ s, services, done }: { s: any; services: any[]; done: () => void }) {
  const d = useDesk();
  const [ids, setIds] = useState<string[]>(s.service_ids);
  const [hours, setHours] = useState<any>(s.hours);
  const roles: [string, string][] = [['stylist', 'Stylist: own calendar only'], ['receptionist', 'Front desk: calendar, bills, customers'], ['manager', 'Manager: everything but keys']];
  if (d.role === 'owner') roles.push(['owner', 'Owner: everything']);
  return <AutoForm initial={s} mediaPath={`${d.path}/media`} action="Save" fields={[{ name: 'name', label: 'Name' }, { name: 'title', label: 'Title', placeholder: 'Senior stylist' }, { name: 'phone', label: 'Mobile number', type: 'tel' }, { name: 'role', label: 'Role', type: 'select', options: roles }, { name: 'commission_pct', label: 'Commission %', type: 'number' }, { name: 'photo_media', label: 'Photo', type: 'photo' }, { name: 'bookable', label: 'Customers can book this person', type: 'toggle' }]}
    extra={<div className="space-y-4"><div><Toggle on={Boolean(hours)} onChange={(on) => setHours(on ? { ...d.salon.hours } : null)} label="Different hours from the salon" />{hours && <Hours value={hours} onChange={setHours} />}</div>{services.length > 0 && <fieldset><legend className="mb-1 text-sm font-semibold">Services they do</legend><p className="mb-2 text-sm text-mute">Leave all empty if they do everything.</p><div className="grid max-h-52 gap-1 overflow-y-auto sm:grid-cols-2">{services.map((x) => <label key={x.id} className="flex min-h-10 items-center gap-2.5"><input type="checkbox" className="size-5 accent-(--accent)" checked={ids.includes(x.id)} onChange={(e) => setIds(e.target.checked ? [...ids, x.id] : ids.filter((i) => i !== x.id))} />{x.name}</label>)}</div></fieldset>}</div>}
    submit={async (v) => { await api(`${d.path}/staff${s.id ? `/${s.id}` : ''}`, { method: s.id ? 'PUT' : 'POST', body: { ...v, hours, service_ids: ids } }); done(); }} />;
}
