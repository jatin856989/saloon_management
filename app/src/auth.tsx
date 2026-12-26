import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, KeyRound, LogOut, ShieldCheck, UserRound } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { ago, api, showPhone } from './api';
import { disablePush, enablePush, installed, isIos, pushOn, pushSupported } from './device';
import { AutoForm, Badge, Button, Card, cx, Empty, Rows, Sheet, useAct } from './ui';

export type Me = { user: { id: string; name: string; phone: string; is_admin: boolean; totp_enabled: boolean } | null; mfa?: boolean; salons: { id: string; slug: string; name: string; status: string; theme: string; role: string }[]; vapid: string | null };
export const useMe = () => useQuery<Me>({ queryKey: ['me'], queryFn: () => api('/me'), staleTime: 60_000 });

export function SignIn({ onDone, allowNew = true, note }: { onDone?: () => void; allowNew?: boolean; note?: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'in' | 'new' | 'code' | 'forgot'>('in');
  const done = async () => { await qc.invalidateQueries(); onDone?.(); };
  const step = me.data?.mfa ? 'code' : mode;
  return <div>
    {step === 'code' ? <AutoForm key="code" action="Continue" fields={[{ name: 'code', label: 'Code from your authenticator app', auto: 'one-time-code', placeholder: '6 digits' }]} submit={async (v) => { await api('/auth/mfa', { body: v }); await done(); }} />
      : step === 'forgot' ? <div className="space-y-4"><p>Ask your salon for a new password link. It is sent to you after they confirm it is you.</p><Button kind="soft" onClick={() => setMode('in')}>Back to sign in</Button></div>
        : step === 'new' ? <AutoForm key="new" action="Create account" fields={[{ name: 'name', label: 'Your name', auto: 'name' }, { name: 'phone', label: 'Mobile number', type: 'tel', auto: 'tel' }, { name: 'password', label: 'Choose a password', type: 'password', auto: 'new-password', hint: 'At least 8 characters' }]} submit={async (v) => { await api('/auth/register', { body: v }); await done(); }} />
          : <AutoForm key="in" action="Sign in" fields={[{ name: 'phone', label: 'Mobile number', type: 'tel', auto: 'tel' }, { name: 'password', label: 'Password', type: 'password', auto: 'current-password' }]} submit={async (v) => { const r = await api('/auth/login', { body: v }); if (r.mfa) await qc.invalidateQueries({ queryKey: ['me'] }); else await done(); }} />}
    {(step === 'in' || step === 'new') && <div className="mt-3 flex flex-wrap justify-between gap-2">
      {allowNew && <Button kind="text" small onClick={() => setMode(step === 'in' ? 'new' : 'in')}>{step === 'in' ? 'New here? Create account' : 'I have an account'}</Button>}
      {step === 'in' && <Button kind="text" small onClick={() => setMode('forgot')}>Forgot password</Button>}</div>}
    {note && <p className="mt-4 text-sm text-mute">{note}</p>}
  </div>;
}
export const Center = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => <main className="mx-auto grid min-h-dvh w-full max-w-md content-center p-5"><div className="nail mb-6 h-16 w-11 bg-accent" aria-hidden /><h1 className="text-3xl">{title}</h1>{text && <p className="mt-2 text-mute">{text}</p>}<div className="mt-7">{children}</div></main>;

export function SetPassword() {
  // The token is after #, so it never reaches server logs.
  const [token] = useState(() => location.hash.slice(1));
  useEffect(() => { history.replaceState(null, '', '/set-password'); }, []);
  if (!token) return <Center title="This link is incomplete" text="Open the full link you were sent, or ask for a new one."><span /></Center>;
  return <Center title="Set your password" text="You will use it with your mobile number to sign in."><AutoForm action="Save and continue" fields={[{ name: 'password', label: 'New password', type: 'password', auto: 'new-password', hint: 'At least 8 characters' }]} submit={async (v) => {
    await api('/auth/set-password', { body: { ...v, token } });
    const me = await api<Me>('/me');
    location.href = me.user?.is_admin ? '/admin/' : me.salons?.length || me.mfa ? '/owner/' : '/';
  }} /></Center>;
}

export function PushCard({ why }: { why: string }) {
  const { data: me } = useMe();
  const [on, setOn] = useState<boolean | null>(null);
  const act = useAct();
  useEffect(() => { pushOn().then(setOn); }, []);
  if (!me?.vapid || on === null || on) return null;
  if (!pushSupported) return isIos && !installed() ? <Card className="flex gap-3 p-4"><Bell className="size-5 shrink-0 text-accent-ink" /><p className="text-sm">Add this app to your Home Screen to get notifications on iPhone.</p></Card> : null;
  return <Card className="flex items-center gap-3 p-4"><Bell className="size-5 shrink-0 text-accent-ink" /><p className="flex-1 text-sm">{why}</p><Button small onClick={() => act(async () => { await enablePush(me.vapid!); setOn(true); }, 'Notifications are on')}>Turn on</Button></Card>;
}
export function Notifications({ slug }: { slug?: string }) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications', slug], queryFn: () => api(`/notifications${slug ? `?slug=${slug}` : ''}`), refetchInterval: 60_000 });
  const n = q.data?.unread ?? 0;
  return <><button aria-label={n ? `Notifications, ${n} new` : 'Notifications'} onClick={() => { setOpen(true); if (n) api('/notifications/read', { body: {} }).catch(() => {}); }} className="relative grid size-11 place-items-center rounded-xl hover:bg-soft"><Bell className="size-5" />{n > 0 && <span className="absolute top-1 right-1 grid min-w-5 place-items-center rounded-full bg-accent px-1 text-xs font-bold text-on-accent">{n > 9 ? '9+' : n}</span>}</button>
    <Sheet open={open} onClose={() => { setOpen(false); qc.invalidateQueries({ queryKey: ['notifications'] }); }} title="Notifications">
      <PushCard why="Get these on your phone, even when the app is closed." />
      {q.isPending ? <Rows n={4} /> : !q.data?.items.length ? <Empty icon={Bell} title="Nothing yet" text="Booking updates will show here." /> : <ul className="mt-3 divide-y divide-line">{q.data.items.map((i: any) => <li key={i.id}><a href={i.url} className="flex gap-3 py-3"><span className={cx('mt-2 size-2 shrink-0 rounded-full', i.read_at ? 'bg-line' : 'bg-accent')} /><span className="min-w-0 flex-1"><b className="block">{i.title}</b><span className="block text-sm text-mute">{i.body}</span></span><span className="text-xs text-mute">{ago(i.created_at)}</span></a></li>)}</ul>}
    </Sheet></>;
}

export function Account() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const act = useAct();
  const [sheet, setSheet] = useState<'' | 'name' | 'password' | '2fa'>('');
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  if (!me?.user) return null;
  const u = me.user;
  const close = () => { setSheet(''); setSetup(null); };
  const row = 'flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-soft first:rounded-t-2xl last:rounded-b-2xl';
  return <><Card className="divide-y divide-line">
    <button className={row} onClick={() => setSheet('name')}><UserRound className="size-5 text-mute" /><span className="flex-1"><b className="block">{u.name}</b><span className="text-sm text-mute">{showPhone(u.phone)}</span></span></button>
    <button className={row} onClick={() => setSheet('password')}><KeyRound className="size-5 text-mute" /><span className="flex-1 font-medium">Change password</span></button>
    <button className={row} onClick={async () => { setSheet('2fa'); if (!u.totp_enabled) setSetup((await act(() => api('/account/2fa/setup', { body: {} }))) ?? null); }}><ShieldCheck className="size-5 text-mute" /><span className="flex-1 font-medium">Two-step sign-in</span><Badge tone={u.totp_enabled ? 'good' : 'mute'}>{u.totp_enabled ? 'On' : 'Off'}</Badge></button>
    <button className={cx(row, 'text-bad')} onClick={() => act(async () => { await disablePush(); await api('/auth/logout', { body: {} }); qc.clear(); location.reload(); })}><LogOut className="size-5" /><span className="font-medium">Sign out</span></button>
  </Card>
    <Sheet open={sheet === 'name'} onClose={close} title="Your name"><AutoForm fields={[{ name: 'name', label: 'Name', auto: 'name' }]} initial={u} action="Save" submit={async (v) => { await api('/account', { method: 'PATCH', body: v }); await qc.invalidateQueries({ queryKey: ['me'] }); close(); }} /></Sheet>
    <Sheet open={sheet === 'password'} onClose={close} title="Change password"><AutoForm fields={[{ name: 'current', label: 'Current password', type: 'password', auto: 'current-password' }, { name: 'password', label: 'New password', type: 'password', auto: 'new-password', hint: 'Other devices will be signed out' }]} action="Change password" submit={async (v) => { await api('/account/password', { body: v }); close(); }} /></Sheet>
    <Sheet open={sheet === '2fa'} onClose={close} title="Two-step sign-in">
      {!u.totp_enabled && <><p>Scan this with Google Authenticator or a similar app, then enter the 6 digits it shows.</p>{setup ? <div className="my-4 text-center"><img src={setup.qr} alt="QR code for your authenticator app" width={220} height={220} className="mx-auto rounded-xl" /><p className="mt-2 text-sm text-mute">Or type this key: <code className="break-all select-all">{setup.secret}</code></p></div> : <Rows n={2} h="h-24" />}</>}
      {u.totp_enabled && <p className="mb-4">To turn this off, enter a code from your app.</p>}
      <AutoForm fields={[{ name: 'code', label: '6-digit code', auto: 'one-time-code' }]} action={u.totp_enabled ? 'Turn off' : 'Turn on'} submit={async (v) => { await api(`/account/2fa/${u.totp_enabled ? 'disable' : 'enable'}`, { body: v }); await qc.invalidateQueries({ queryKey: ['me'] }); close(); }} />
    </Sheet></>;
}
