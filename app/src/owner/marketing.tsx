import { useQueryClient } from '@tanstack/react-query';
import { Bot, Crown, ImagePlus, Megaphone, Star, Tag, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api, fullDay, newKey, rupees, usePages } from '../api';
import { AutoForm, Badge, Button, Card, Chips, cx, Empty, Failed, More, Photo, Rows, Sheet, Stars, Title, Toggle, upload, useAct, useToast, btn } from '../ui';
import { Crud } from './crud';
import { useDesk, useSalon } from './ctx';

export default function Marketing() {
  const d = useDesk();
  const loc = useLocation();
  const nav = useNavigate();
  const tab = loc.pathname.endsWith('/reviews') ? 'reviews' : (loc.pathname.split('/')[3] || 'offers');
  const tabs = ([['offers', 'Offers', true], ['memberships', 'Memberships', d.on('memberships')], ['automations', 'Automatic messages', d.on('whatsapp')], ['replies', 'Auto-replies', d.on('whatsapp')], ['campaigns', 'Campaigns', d.on('campaigns')], ['reviews', 'Reviews', d.on('reviews')], ['gallery', 'Gallery', d.on('gallery')]] as [string, string, boolean][]).filter((t) => t[2]);
  return <div><Title>Marketing</Title><div className="mb-5"><Chips label="Section" value={tab} onChange={(t) => nav(`/owner/marketing/${t}`, { viewTransition: true })} options={tabs.map(([k, l]) => [k, l])} /></div>
    {tab === 'offers' && <Crud table="coupons" one="Offer" icon={Tag} empty="A code customers show at the counter, like GLOW10." blank={{ kind: 'pct', is_public: true }} open={(c) => ({ ...c, flat: c.kind === 'flat' ? c.value : null })} close={({ flat, ...v }) => ({ ...v, value: v.kind === 'flat' ? flat : v.value })} row={(c) => <div><b className="font-mono">{c.code}</b> {!c.is_public && <Badge>Private</Badge>}<span className="num block text-sm text-mute">{c.kind === 'pct' ? `${c.value}% off` : `${rupees(c.value)} off`}{c.ends_on && `, till ${fullDay(c.ends_on)}`} · used {c.used}{c.usage_limit ? ` of ${c.usage_limit}` : ''}</span></div>}
      fields={[{ name: 'code', label: 'Code', placeholder: 'GLOW10' }, { name: 'description', label: 'What customers see', placeholder: '10% off your first visit' }, { name: 'kind', label: 'Type', type: 'select', half: true, options: [['pct', 'Percent off'], ['flat', 'Amount off']] }, { name: 'value', label: 'Percent', type: 'number', half: true, show: (v) => v.kind === 'pct' }, { name: 'flat', label: 'Amount', type: 'money', half: true, show: (v) => v.kind === 'flat' }, { name: 'min_amount', label: 'Minimum bill', type: 'money', half: true }, { name: 'max_discount', label: 'Most off', type: 'money', nullable: true, half: true }, { name: 'ends_on', label: 'Ends on', type: 'date', nullable: true, half: true }, { name: 'usage_limit', label: 'Total uses', type: 'number', nullable: true, half: true }, { name: 'is_public', label: 'Show in the customer app', type: 'toggle' }]} />}
    {tab === 'memberships' && <Crud table="membership_plans" one="Membership" icon={Crown} empty="Sell a plan that gives a fixed discount on every service." blank={{ validity_days: 365 }} row={(p) => <div><b>{p.name}</b><span className="num block text-sm text-mute">{rupees(p.price)} · {Number(p.discount_pct)}% off for {p.validity_days} days</span></div>} fields={[{ name: 'name', label: 'Name', placeholder: 'Gold' }, { name: 'price', label: 'Price', type: 'money', half: true }, { name: 'validity_days', label: 'Days', type: 'number', half: true }, { name: 'discount_pct', label: 'Percent off services', type: 'number' }, { name: 'description', label: 'Description', type: 'area' }]} />}
    {tab === 'automations' && <Automations />}{tab === 'replies' && <Replies />}{tab === 'campaigns' && <Campaigns />}{tab === 'reviews' && <Reviews />}{tab === 'gallery' && <Gallery />}</div>;
}
const RULES: Record<string, [string, string, string?]> = { booking_confirmed: ['Booking confirmed', 'Right after a booking'], reminder: ['Reminder', 'Before the visit', 'Hours before the visit'], review_request: ['Ask for a review', 'After the visit', 'Hours after the visit'], birthday: ['Birthday wish', 'On the birthday'], win_back: ['Win back', 'When someone has not come for a while', 'Hours since last visit (1080 is 45 days)'], lead_welcome: ['Welcome a new lead', 'Right after an enquiry'], lead_follow_up: ['Follow up a lead', 'If the lead is still open', 'Hours after the enquiry'] };
const VARS = 'You can use {name} {salon} {service} {date} {time} {staff} {link}';
const tmpl = { name: 'wa_template', label: 'Approved WhatsApp template (optional)', hint: 'Needed when the customer has not messaged you in 24 hours. Make the same text in Meta with {{1}}, {{2}}… in the same order.', placeholder: 'booking_ok:en' };
function Automations() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const q = useSalon('/automations');
  const [edit, setEdit] = useState<any>(null);
  const save = async (r: any) => { await api(`${d.path}/automations/${r.kind}`, { method: 'PUT', body: { enabled: r.enabled, delay_hours: r.delay_hours, body: r.body, wa_template: r.wa_template } }); await qc.invalidateQueries({ queryKey: ['o'] }); };
  if (q.isPending) return <Rows h="h-28" />;
  if (q.error) return <Failed error={q.error} />;
  return <div className="grid gap-3 lg:grid-cols-2">{q.data.rules.map((r: any) => <Card key={r.kind} className="p-4"><Toggle on={r.enabled} label={RULES[r.kind]![0]} hint={RULES[r.kind]![1]} onChange={(enabled) => { qc.setQueryData(['o', d.salon.id, '/automations'], (o: any) => ({ ...o, rules: o.rules.map((x: any) => (x.kind === r.kind ? { ...x, enabled } : x)) })); act(() => save({ ...r, enabled })); }} /><p className="mt-2 text-sm text-mute">{r.body}</p><Button small kind="soft" className="mt-3" onClick={() => setEdit(r)}>Edit message</Button></Card>)}
    <Sheet open={Boolean(edit)} onClose={() => setEdit(null)} title={edit ? RULES[edit.kind]![0] : ''}>{edit && <AutoForm initial={edit} action="Save" fields={[{ name: 'body', label: 'Message', type: 'area', hint: VARS }, ...(RULES[edit.kind]![2] ? [{ name: 'delay_hours', label: RULES[edit.kind]![2]!, type: 'number' as const }] : []), tmpl]} submit={async (v) => { await save({ ...edit, ...v }); setEdit(null); toast('Saved'); }} />}</Sheet></div>;
}
function Replies() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const q = useSalon('/automations');
  const [edit, setEdit] = useState<any>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['o'] });
  const clean = ({ keywords, reply, is_fallback, enabled }: any) => ({ keywords, reply, is_fallback, enabled });
  if (q.isPending) return <Rows />;
  if (q.error) return <Failed error={q.error} />;
  return <div><div className="mb-4 flex items-center gap-3"><p className="flex-1 text-mute">When a WhatsApp message has one of these words, the reply goes out by itself. It pauses for 4 hours after you reply yourself.</p><Button onClick={() => setEdit({ is_fallback: false, enabled: true })}>Add reply</Button></div>
    {!q.data.replies.length ? <Empty icon={Bot} title="No replies yet" /> : <Card className="divide-y divide-line">{q.data.replies.map((r: any) => <div key={r.id} className="flex items-start gap-2 p-4"><button className="min-w-0 flex-1 text-left" onClick={() => setEdit(r)}><span className="flex flex-wrap gap-1.5">{r.is_fallback ? <Badge tone="accent">Anything else</Badge> : r.keywords.map((k: string) => <Badge key={k}>{k}</Badge>)}{!r.enabled && <Badge tone="warn">Off</Badge>}</span><span className="mt-1.5 block">{r.reply}</span></button><button aria-label="Remove reply" className="grid size-11 place-items-center rounded-xl text-mute hover:bg-soft" onClick={() => act(async () => { await api(`${d.path}/auto-replies/${r.id}`, { method: 'DELETE', body: {} }); done(); toast({ text: 'Reply removed', undo: () => act(async () => { await api(`${d.path}/auto-replies`, { body: clean(r) }); done(); }) }); })}><Trash2 className="size-4" /></button></div>)}</Card>}
    <Sheet open={Boolean(edit)} onClose={() => setEdit(null)} title="Auto-reply">{edit && <AutoForm initial={edit} action="Save" fields={[{ name: 'is_fallback', label: 'Use when no word matches', type: 'toggle' }, { name: 'keywords', label: 'Words', type: 'words', hint: 'Separate with commas: price, rate, kitna', show: (v) => !v.is_fallback }, { name: 'reply', label: 'Reply', type: 'area', hint: 'You can use {name} {salon} {link}' }, { name: 'enabled', label: 'On', type: 'toggle' }]} submit={async (v) => { await api(`${d.path}/auto-replies${edit.id ? `/${edit.id}` : ''}`, { method: edit.id ? 'PUT' : 'POST', body: v }); done(); setEdit(null); toast('Saved'); }} />}</Sheet></div>;
}
function Campaigns() {
  const d = useDesk();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useSalon('/campaigns');
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(newKey);
  if (q.isPending) return <Rows />;
  if (q.error) return <Failed error={q.error} />;
  const s = q.data.segments;
  const names: Record<string, string> = { all: 'Everyone', new: 'New in 30 days', regular: 'Regulars (3+ visits)', inactive: 'Not seen in 45 days', members: 'Members' };
  return <div><div className="mb-4 flex justify-end"><Button icon={Megaphone} onClick={() => setOpen(true)}>New campaign</Button></div>{!q.data.items.length ? <Empty icon={Zap} title="No campaigns yet" text="Send one offer to a group of customers, on WhatsApp and in the app." /> : <Card className="divide-y divide-line">{q.data.items.map((c: any) => <div key={c.id} className="p-4"><div className="flex justify-between gap-3"><b>{c.name}</b><span className="text-sm text-mute">{fullDay(c.created_at)}</span></div><p className="text-sm text-mute">{names[c.segment]}, {c.recipients} people</p><p className="mt-1">{c.body}</p></div>)}</Card>}
    <Sheet open={open} onClose={() => setOpen(false)} title="New campaign"><AutoForm initial={{ segment: 'all' }} action="Send now" fields={[{ name: 'name', label: 'Campaign name', placeholder: 'Diwali offer' }, { name: 'segment', label: 'Send to', type: 'select', options: Object.entries(names).map(([k, l]) => [k, `${l}: ${s[k]}`]) }, { name: 'body', label: 'Message', type: 'area', hint: 'You can use {name} {salon} {link}' }, tmpl]} extra={<p className="text-sm text-mute">Goes out between 9 am and 8 pm. People who opted out are skipped.{!d.connected.whatsapp && ' WhatsApp is not connected, so WhatsApp messages wait in Ready to send; app notifications go by themselves.'}</p>}
      submit={async (v) => { try { await api(`${d.path}/campaigns`, { body: v, key }); } finally { setKey(newKey()); } qc.invalidateQueries({ queryKey: ['o'] }); setOpen(false); toast('Campaign started'); }} /></Sheet></div>;
}
function Reviews() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const [reply, setReply] = useState<any>(null);
  const q = usePages(['o', d.salon.id, 'reviews'], `${d.path}/reviews`);
  const patch = (r: any, body: object) => api(`${d.path}/reviews/${r.id}`, { method: 'PATCH', body }).then(() => qc.invalidateQueries({ queryKey: ['o'] }));
  if (q.isPending) return <Rows h="h-28" />;
  if (!q.items.length) return <Empty icon={Star} title="No reviews yet" text="Customers are asked after each visit." />;
  return <div className="space-y-3">{q.items.map((r) => <Card key={r.id} className={cx('p-4', r.hidden && 'opacity-60')}><div className="flex items-center gap-3"><b className="flex-1">{r.customer}</b><Stars value={r.rating} /></div><p className="text-sm text-mute">{fullDay(r.created_at)}{r.staff && ` · ${r.staff}`}</p>{r.comment && <p className="mt-2">{r.comment}</p>}{r.reply && <p className="mt-2 border-l-2 border-line pl-3 text-sm text-mute">{r.reply}</p>}<div className="mt-3 flex gap-2"><Button small kind="soft" onClick={() => setReply(r)}>{r.reply ? 'Edit reply' : 'Reply'}</Button><Button small kind="text" onClick={() => act(() => patch(r, { hidden: !r.hidden }), r.hidden ? 'Shown again' : 'Hidden from customers')}>{r.hidden ? 'Show' : 'Hide'}</Button></div></Card>)}<More q={q} /><Sheet open={Boolean(reply)} onClose={() => setReply(null)} title="Reply">{reply && <AutoForm initial={reply} fields={[{ name: 'reply', label: 'Your reply', type: 'area' }]} action="Post reply" submit={async (v) => { await patch(reply, v); setReply(null); }} />}</Sheet></div>;
}
function Gallery() {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const q = useSalon<any[]>('/gallery');
  const [busy, setBusy] = useState(0);
  const done = () => qc.invalidateQueries({ queryKey: ['o'] });
  return <div><div className="mb-4 flex items-center justify-between"><p className="text-mute">Your best work, on your page.</p><label className={btn()}><ImagePlus className="size-5" />{busy ? `Uploading ${busy}…` : 'Add photos'}<input type="file" accept="image/*" multiple className="sr-only" onChange={async (e) => { const files = [...(e.target.files ?? [])].slice(0, 12); e.target.value = ''; setBusy(files.length); for (const f of files) { await act(async () => { const m = await upload(`${d.path}/media`, f); await api(`${d.path}/gallery`, { body: { media_id: m.id } }); }); setBusy((n) => n - 1); } done(); }} /></label></div>
    {q.isPending ? <Rows /> : !q.data?.length ? <Empty icon={ImagePlus} title="No photos yet" text="Add a few before and after shots." /> : <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{q.data.map((g) => <div key={g.id} className="relative"><Photo id={g.media_id} small alt={g.caption || 'Gallery photo'} className="aspect-square rounded-xl" /><button aria-label="Remove photo" className="absolute top-1 right-1 grid size-10 place-items-center rounded-lg bg-black/60 text-white" onClick={() => act(async () => { await api(`${d.path}/gallery/${g.id}`, { method: 'DELETE', body: {} }); done(); toast({ text: 'Photo removed', undo: () => act(async () => { await api(`${d.path}/gallery`, { body: { media_id: g.media_id, caption: g.caption } }); done(); }) }); })}><Trash2 className="size-4" /></button></div>)}</div>}</div>;
}
