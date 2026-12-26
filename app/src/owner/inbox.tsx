import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, CheckCheck, Clock, MessageCircle, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router';
import { ago, api, fullDay, newKey, showPhone, time, usePages, wa } from '../api';
import { Badge, btn, Button, Card, Chips, cx, Empty, Failed, More, Rows, SearchBox, Title, useAct, useDebounced, useToast } from '../ui';
import { useDesk, useSalon } from './ctx';

export default function Inbox() { return <Routes><Route index element={<List />} /><Route path="outbox" element={<Outbox />} /><Route path=":id" element={<Thread />} /></Routes>; }
const KIND: Record<string, string> = { booking_confirmed: 'Confirmation', reminder: 'Reminder', review_request: 'Review request', birthday: 'Birthday', win_back: 'Win back', lead_welcome: 'Lead welcome', lead_follow_up: 'Lead follow-up', auto_reply: 'Auto-reply', campaign: 'Campaign', chat: 'Message' };
const Tabs = ({ at }: { at: string }) => { const nav = useNavigate(); const d = useDesk(); return <><Title>WhatsApp</Title>{!d.connected.whatsapp && <Card className="mb-4 p-4"><b>WhatsApp is not connected yet</b><p className="text-sm text-mute">Messages wait in Ready to send. Tap one and your own WhatsApp opens with the text filled in. Connect a WhatsApp Business number and they send themselves, and replies show here.</p>{d.can('secrets') && <Link to="/owner/settings#whatsapp" className={cx(btn('soft', true), 'mt-3')}>Connect</Link>}</Card>}<Chips label="View" value={at} onChange={(v) => nav(v ? '/owner/inbox/outbox' : '/owner/inbox', { viewTransition: true })} options={[['', 'Chats'], ['outbox', 'Ready to send']]} /></>; };
function List() {
  const d = useDesk();
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim());
  const list = usePages(['o', d.salon.id, 'inbox', term], `${d.path}/inbox?q=${encodeURIComponent(term)}`);
  useEffect(() => { const t = setInterval(() => list.refetch(), 20000); return () => clearInterval(t); }, []); // eslint-disable-line
  return <div><Tabs at="" /><div className="my-3"><SearchBox value={q} onChange={setQ} placeholder="Name or number" /></div>{list.isPending ? <Rows /> : list.error ? <Failed error={list.error} retry={() => list.refetch()} /> : !list.items.length ? <Empty icon={MessageCircle} title="No chats yet" text="Messages to and from customers will show here." /> : <Card className="divide-y divide-line">{list.items.map((c) => <Link key={c.id} viewTransition to={`/owner/inbox/${c.id}`} className="flex min-h-18 items-center gap-3 px-4 py-2 hover:bg-soft"><div className="min-w-0 flex-1"><b className="block truncate">{c.name || showPhone(c.phone)}</b><span className={cx('block truncate text-sm', c.unread ? 'font-semibold' : 'text-mute')}>{c.last_body}</span></div><div className="text-right text-xs text-mute">{ago(c.last_message_at)}{c.unread > 0 && <span className="mt-1 ml-auto grid min-w-5 place-items-center rounded-full bg-accent px-1.5 font-bold text-on-accent">{c.unread}</span>}</div></Link>)}</Card>}<More q={list} /></div>;
}
function Outbox() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const list = usePages(['o', d.salon.id, 'outbox'], `${d.path}/outbox`);
  const mark = async (m: any, status: string) => { if (await act(() => api(`${d.path}/outbox/${m.id}`, { body: { status } }))) { qc.invalidateQueries({ queryKey: ['o'] }); toast({ text: status === 'sent' ? 'Marked as sent' : 'Skipped', undo: () => act(async () => { await api(`${d.path}/outbox/${m.id}`, { body: { status: 'manual' } }); qc.invalidateQueries({ queryKey: ['o'] }); }) }); } };
  return <div><Tabs at="outbox" /><div className="mt-3 space-y-3">{list.isPending ? <Rows h="h-32" /> : list.error ? <Failed error={list.error} /> : !list.items.length ? <Empty icon={Send} title="Nothing to send" text="Confirmations, reminders and follow-ups wait here until you send them." /> : list.items.map((m) => <Card key={m.id} className="p-4"><div className="flex items-center gap-2"><b className="flex-1 truncate">{m.name || showPhone(m.phone)}</b><Badge>{KIND[m.kind] ?? m.kind}</Badge><span className="text-xs text-mute">{ago(m.created_at)}</span></div><p className="mt-1.5 whitespace-pre-line">{m.body}</p><div className="mt-3 flex gap-2"><a className={btn('main', true)} href={wa(m.phone, m.body)} target="_blank" rel="noreferrer" onClick={() => mark(m, 'sent')}><Send className="size-4" />Send on WhatsApp</a><Button small kind="soft" onClick={() => mark(m, 'failed')}>Skip</Button></div></Card>)}<More q={list} /></div></div>;
}
function Thread() {
  const { id } = useParams();
  const d = useDesk();
  const qc = useQueryClient();
  const q = useSalon(`/inbox/${id}`, { refetchInterval: 8000 });
  const [text, setText] = useState('');
  const [key, setKey] = useState(newKey);
  const end = useRef<HTMLDivElement>(null);
  const count = q.data?.messages.length;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count]);
  const m = useMutation({ mutationFn: () => api(`${d.path}/messages`, { key, body: { phone: q.data.phone, body: text.trim() } }), onSuccess: () => { setText(''); setKey(newKey()); qc.invalidateQueries({ queryKey: ['o'] }); } });
  if (q.isPending) return <Rows />;
  if (q.error) return <Failed error={q.error} />;
  const c = q.data;
  const open = c.last_inbound_at && Date.now() - Date.parse(c.last_inbound_at) < 23.9 * 3600000;
  const Mark = ({ s }: { s: string }) => (s === 'read' ? <CheckCheck className="size-3.5 text-accent-ink" aria-label="Read" /> : s === 'delivered' ? <CheckCheck className="size-3.5" aria-label="Delivered" /> : s === 'sent' ? <Check className="size-3.5" aria-label="Sent" /> : s === 'failed' ? <AlertCircle className="size-3.5 text-bad" aria-label="Failed" /> : <Clock className="size-3.5" aria-label={s === 'manual' ? 'Waiting for you to send' : 'Sending'} />);
  return <div className="flex h-[calc(100dvh-10.5rem)] flex-col lg:h-[calc(100dvh-8rem)]"><Title back="/owner/inbox" action={c.customer && d.can('customers') && <Link className={btn('soft', true)} to={`/owner/customers/${c.customer.id}`}>Profile</Link>}>{c.name || showPhone(c.phone)}</Title>
    <div className="flex-1 space-y-2 overflow-y-auto rounded-2xl border border-line bg-card p-4">{c.messages.map((x: any, i: number) => <div key={x.id}>{(i === 0 || fullDay(c.messages[i - 1].created_at) !== fullDay(x.created_at)) && <p className="my-3 text-center text-xs text-mute">{fullDay(x.created_at)}</p>}<div className={cx('w-fit max-w-[82%] rounded-2xl px-4 py-2', x.direction === 'out' ? 'ml-auto rounded-br-md bg-tint' : 'rounded-bl-md bg-soft')}><p className="break-words whitespace-pre-line">{x.body}</p><p className="mt-0.5 flex items-center justify-end gap-1 text-xs text-mute">{x.direction === 'out' && x.kind !== 'chat' && <span>{KIND[x.kind]}</span>}{time(x.created_at)}{x.direction === 'out' && <Mark s={x.status} />}</p>{x.error && x.status === 'failed' && <p className="text-xs text-bad">{x.error}</p>}</div></div>)}<div ref={end} /></div>
    {d.connected.whatsapp && !open ? <p className="mt-3 rounded-xl bg-warn/12 px-4 py-3 text-sm">WhatsApp allows free replies only within 24 hours of the customer's last message. <a className="font-semibold underline" href={wa(c.phone, '')} target="_blank" rel="noreferrer">Message from your phone</a></p>
      : <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) m.mutate(); }}><textarea aria-label="Message" rows={1} className="field flex-1 resize-none" placeholder="Write a message" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && innerWidth > 1024) { e.preventDefault(); if (text.trim() && !m.isPending) m.mutate(); } }} /><Button type="submit" icon={Send} busy={m.isPending} aria-label="Send" /></form>}{m.error && <p role="alert" className="mt-2 text-bad">{m.error.message}</p>}</div>;
}
