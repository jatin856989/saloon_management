import { useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Phone, Plus, Target } from 'lucide-react';
import { useState } from 'react';
import { ago, api, at, day, iso, showPhone, usePages, wa } from '../api';
import { AutoForm, Badge, btn, Button, Card, Chips, Empty, Failed, More, Rows, Sheet, Title, useAct, useToast } from '../ui';
import { useDesk } from './ctx';

const STAGES: [string, string][] = [['new', 'New'], ['contacted', 'Contacted'], ['follow_up', 'Follow up'], ['won', 'Won'], ['lost', 'Lost']];
export default function Leads() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const [stage, setStage] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const q = usePages(['o', d.salon.id, 'leads', stage], `${d.path}/leads?stage=${stage}`);
  const counts = (q.data?.pages[0] as any)?.counts ?? {};
  const done = () => qc.invalidateQueries({ queryKey: ['o'] });
  const put = (l: any, p: object) => { const { name, phone, interest, note, source, stage: s, next_follow_up_at } = l; return api(`${d.path}/leads/${l.id}`, { method: 'PUT', body: { name, phone, interest, note, source, stage: s, next_follow_up_at, ...p } }); };
  const move = async (l: any, s: string) => { if (await act(() => put(l, { stage: s }))) { done(); toast({ text: `${l.name}: ${STAGES.find((x) => x[0] === s)![1]}`, undo: () => act(async () => { await put(l, {}); done(); }) }); } };
  return <div><Title action={<Button small icon={Plus} onClick={() => setEdit({ stage: 'new', source: 'manual' })}>Add lead</Button>}>Leads</Title><p className="mb-3 text-mute">New WhatsApp numbers, enquiries from your page and QR code land here.</p>
    <Chips label="Stage" value={stage} onChange={setStage} options={[['', 'All'], ...STAGES.map(([k, l]) => [k, counts[k] ? `${l} ${counts[k]}` : l] as [string, string])]} />
    <div className="mt-3 grid gap-3 lg:grid-cols-2">{q.isPending ? <Rows h="h-36" /> : q.error ? <Failed error={q.error} retry={() => q.refetch()} /> : !q.items.length ? <div className="lg:col-span-2"><Empty icon={Target} title="No leads here" text="Share your QR code or add people who call you." /></div> : q.items.map((l) => <Card key={l.id} className="p-4"><button className="block w-full text-left" onClick={() => setEdit(l)}><span className="flex items-center justify-between gap-2"><b className="truncate text-lg">{l.name}</b><span className="shrink-0 text-xs text-mute">{ago(l.created_at)}</span></span><span className="num text-sm text-mute">{showPhone(l.phone)} · {l.source}</span>{l.interest && <span className="mt-1 block">{l.interest}</span>}{l.note && <span className="mt-1 block text-sm text-mute">{l.note}</span>}{l.next_follow_up_at && <span className="mt-1 block"><Badge tone="warn">Follow up {day(l.next_follow_up_at)}</Badge></span>}</button>
      <div className="mt-3 flex gap-2"><select aria-label={`Stage of ${l.name}`} value={l.stage} onChange={(e) => move(l, e.target.value)} className="min-h-10 flex-1 rounded-xl border border-line bg-card px-3 text-sm font-semibold">{STAGES.map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select><a aria-label={`Call ${l.name}`} className={btn('soft', true)} href={`tel:+${l.phone}`}><Phone className="size-4" /></a><a aria-label={`WhatsApp ${l.name}`} className={btn('soft', true)} href={wa(l.phone, `Hi ${l.name.split(' ')[0]}, this is ${d.salon.name}. `)} target="_blank" rel="noreferrer"><MessageCircle className="size-4" /></a></div></Card>)}</div><More q={q} />
    <Sheet open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? 'Edit lead' : 'Add lead'}>{edit && <AutoForm key={edit.id ?? 'new'} initial={{ ...edit, next: edit.next_follow_up_at ? iso(edit.next_follow_up_at) : null }} action="Save" fields={[{ name: 'name', label: 'Name' }, { name: 'phone', label: 'Mobile number', type: 'tel' }, { name: 'interest', label: 'Interested in' }, { name: 'source', label: 'Came from', half: true, suggest: ['walk-in', 'phone', 'instagram', 'google', 'friend'] }, { name: 'stage', label: 'Stage', type: 'select', half: true, options: STAGES }, { name: 'next', label: 'Remind me to follow up on', type: 'date', nullable: true, hint: 'You get a notification that morning' }, { name: 'note', label: 'Note', type: 'area' }]}
      submit={async ({ next, ...v }) => { await api(`${d.path}/leads${edit.id ? `/${edit.id}` : ''}`, { method: edit.id ? 'PUT' : 'POST', body: { ...v, next_follow_up_at: next ? at(next, '10:00') : null } }); done(); setEdit(null); toast('Saved'); }} />}</Sheet></div>;
}
