import { UserRoundPlus } from 'lucide-react';
import { useState } from 'react';
import { api, showPhone, usePages } from '../api';
import { AutoForm, Button, Card, cx, SearchBox, Skeleton, useDebounced } from '../ui';
import { useDesk } from './ctx';

export type Person = { id: string; name: string; phone: string; points?: number };
/** Find a customer by name or number, or add one on the spot. */
export function PickCustomer({ value, onChange }: { value: Person | null; onChange: (p: Person | null) => void }) {
  const d = useDesk();
  const [q, setQ] = useState('');
  const [add, setAdd] = useState(false);
  const term = useDebounced(q.trim());
  const list = usePages<Person>(['o', d.salon.id, 'pick', term], `${d.path}/customers?q=${encodeURIComponent(term)}`, term.length > 1);
  if (value) return <Card className="flex items-center gap-3 p-3 pl-4"><div className="flex-1"><b className="block">{value.name}</b><span className="num text-sm text-mute">{showPhone(value.phone) || 'No number'}</span></div><Button small kind="soft" onClick={() => onChange(null)}>Change</Button></Card>;
  if (add) return <Card className="p-4"><AutoForm action="Add customer" initial={/^\d/.test(q) ? { phone: q } : { name: q }} fields={[{ name: 'name', label: 'Name' }, { name: 'phone', label: 'Mobile number', type: 'tel', hint: 'Needed for reminders and bills on WhatsApp' }]} submit={async (v) => { onChange(await api(`${d.path}/customers`, { body: v })); setAdd(false); setQ(''); }} /><Button kind="text" small className="mt-2" onClick={() => setAdd(false)}>Search instead</Button></Card>;
  return <div><SearchBox value={q} onChange={setQ} placeholder="Customer name or number" />
    {q.trim().length > 1 && <div className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-line bg-card">{(list.isPending || term !== q.trim()) ? <Skeleton className="h-12" /> : list.items.slice(0, 8).map((p) => <button type="button" key={p.id} onClick={() => onChange(p)} className={cx('flex min-h-12 w-full items-center justify-between gap-3 border-b border-line px-4 text-left hover:bg-soft')}><b>{p.name}</b><span className="num text-sm text-mute">{showPhone(p.phone)}</span></button>)}
      <button type="button" onClick={() => setAdd(true)} className="flex min-h-12 w-full items-center gap-2 px-4 font-semibold text-accent-ink hover:bg-soft"><UserRoundPlus className="size-5" />Add “{q.trim()}”</button></div>}
    {q.trim().length < 2 && <Button kind="text" small icon={UserRoundPlus} className="mt-1" onClick={() => setAdd(true)}>New customer</Button>}</div>;
}
