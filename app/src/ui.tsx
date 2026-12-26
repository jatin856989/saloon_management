import { ArrowLeft, ImagePlus, Loader2, Search, Star, X, type LucideIcon } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from './api';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'soft' | 'line' | 'danger' | 'text'; busy?: boolean; icon?: LucideIcon; small?: boolean };
export const btn = (kind: BtnProps['kind'] = 'main', small = false) => cx(
  'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-[background,transform,opacity] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap select-none',
  small ? 'min-h-10 px-3 text-sm' : 'min-h-12 px-5',
  kind === 'main' && 'bg-accent text-on-accent hover:brightness-110', kind === 'soft' && 'bg-soft text-ink hover:bg-line', kind === 'line' && 'border border-line bg-card text-ink hover:bg-soft',
  kind === 'danger' && 'bg-bad/10 text-bad hover:bg-bad/20', kind === 'text' && 'text-accent-ink hover:bg-tint');
export function Button({ kind, busy, icon: Icon, small, className, children, ...p }: BtnProps) {
  return <button type="button" {...p} disabled={busy || p.disabled} className={cx(btn(kind, small), className)}>
    {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : Icon && <Icon className={small ? 'size-4' : 'size-5'} aria-hidden />}{children}
  </button>;
}
export const Card = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cx('rounded-2xl border border-line bg-card', className)}>{children}</div>;
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cx('skeleton rounded-xl', className)} />;
export const Rows = ({ n = 5, h = 'h-16' }: { n?: number; h?: string }) => <div className="space-y-2.5" role="status" aria-label="Loading">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className={h} />)}</div>;
export function Empty({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: ReactNode }) {
  return <div className="mx-auto flex max-w-sm flex-col items-center px-4 py-12 text-center">
    <div className="nail mb-4 grid h-20 w-14 place-items-center bg-tint text-accent-ink"><Icon className="size-6" aria-hidden /></div>
    <h3 className="text-lg">{title}</h3>{text && <p className="mt-1 text-mute">{text}</p>}{action && <div className="mt-5">{action}</div>}
  </div>;
}
export function Failed({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div className="py-10 text-center" role="alert"><p className="font-semibold">{error instanceof Error ? error.message : 'Could not load this'}</p>{retry && <Button kind="line" className="mt-4" onClick={retry}>Try again</Button>}</div>;
}
export const Badge = ({ tone = 'mute', children }: { tone?: 'mute' | 'good' | 'warn' | 'bad' | 'accent'; children: ReactNode }) => <span className={cx('inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
  { mute: 'bg-soft text-mute', good: 'bg-good/12 text-good', warn: 'bg-warn/12 text-warn', bad: 'bg-bad/12 text-bad', accent: 'bg-tint text-accent-ink' }[tone])}>{children}</span>;
export const STATUS: Record<string, { label: string; tone: 'mute' | 'good' | 'warn' | 'bad' | 'accent' }> = {
  pending: { label: 'Waiting', tone: 'warn' }, confirmed: { label: 'Confirmed', tone: 'accent' }, in_service: { label: 'In chair', tone: 'warn' }, completed: { label: 'Done', tone: 'good' }, cancelled: { label: 'Cancelled', tone: 'mute' }, no_show: { label: 'No-show', tone: 'bad' },
};
export const StatusBadge = ({ s }: { s: string }) => <Badge tone={STATUS[s]?.tone}>{STATUS[s]?.label ?? s}</Badge>;

/** Fixed box, lazy loading, small file for small places: no layout jumps. */
export function Photo({ id, small, alt, className, fallback, eager }: { id?: string | null; small?: boolean; alt: string; className?: string; fallback?: ReactNode; eager?: boolean }) {
  return <div className={cx('relative shrink-0 overflow-hidden bg-tint', className)}>
    {id ? <img src={`/media/${id}${small ? '-s' : ''}.webp`} alt={alt} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} decoding="async" className="absolute inset-0 size-full object-cover" />
      : <div className="absolute inset-0 grid place-items-center font-display font-semibold text-accent-ink">{fallback ?? alt.split(' ').map((w) => w[0]).filter((x) => x && /[\p{L}\p{N}]/u.test(x)).join('').slice(0, 2).toUpperCase()}</div>}
  </div>;
}
export function Stars({ value, onChange, size = 'size-4' }: { value: number; onChange?: (n: number) => void; size?: string }) {
  if (!onChange) return <span className="inline-flex text-warn" role="img" aria-label={`${value} out of 5`}>{[1, 2, 3, 4, 5].map((n) => <Star key={n} className={size} fill={n <= Math.round(value) ? 'currentColor' : 'none'} aria-hidden />)}</span>;
  return <div className="flex gap-1 text-warn" role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={n === value} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => onChange(n)} className="grid size-12 place-items-center rounded-xl hover:bg-soft"><Star className="size-8" fill={n <= value ? 'currentColor' : 'none'} /></button>)}</div>;
}

// Toasts, with Undo
type Toast = { id: number; text: string; undo?: () => void; bad?: boolean };
const ToastCtx = createContext<(t: Omit<Toast, 'id'> | string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }: { children: ReactNode }) {
  const [list, set] = useState<Toast[]>([]);
  const drop = (id: number) => set((l) => l.filter((t) => t.id !== id));
  const add = useCallback((t: Omit<Toast, 'id'> | string) => {
    const x = { id: Math.random(), ...(typeof t === 'string' ? { text: t } : t) };
    set((l) => [...l.slice(-2), x]);
    setTimeout(() => drop(x.id), x.undo ? 7000 : 4000);
  }, []);
  return <ToastCtx value={add}>{children}
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-4 lg:bottom-8" role="status" aria-live="polite">
      {list.map((t) => <div key={t.id} className={cx('pointer-events-auto flex min-h-12 max-w-md items-center gap-3 rounded-xl px-4 py-2 font-medium shadow-lg', t.bad ? 'bg-bad text-card' : 'bg-ink text-bg')}>
        <span>{t.text}</span>{t.undo && <button className="min-h-10 px-2 font-bold underline underline-offset-4" onClick={() => { t.undo!(); drop(t.id); }}>Undo</button>}
      </div>)}
    </div></ToastCtx>;
}
/** Runs an action and shows any failure as a toast. */
export function useAct() {
  const toast = useToast();
  return useCallback(async <T,>(fn: () => Promise<T>, ok?: string) => {
    try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast({ text: (e as Error).message, bad: true }); return undefined; }
  }, [toast]);
}

export function Sheet({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const d = ref.current!; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} className="sheet" style={wide ? { maxWidth: '48rem' } : undefined} aria-labelledby={id} onClose={(e) => { if (e.target === ref.current && open) onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
    {open && <div className="flex max-h-[92dvh] flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-line py-2 pr-2 pl-5"><h2 id={id} className="text-lg">{title}</h2><button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-xl hover:bg-soft"><X className="size-5" /></button></header>
      <div className="overflow-y-auto overscroll-contain p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">{children}</div>
    </div>}
  </dialog>;
}
export function Confirm({ open, onClose, title, text, action, onYes }: { open: boolean; onClose: () => void; title: string; text: string; action: string; onYes: () => Promise<unknown> | void }) {
  const [busy, setBusy] = useState(false);
  return <Sheet open={open} onClose={onClose} title={title}><p className="text-mute">{text}</p><div className="mt-6 flex gap-3"><Button kind="soft" className="flex-1" onClick={onClose}>Go back</Button>
    <Button kind="danger" className="flex-1" busy={busy} onClick={async () => { setBusy(true); try { await onYes(); onClose(); } finally { setBusy(false); } }}>{action}</Button></div></Sheet>;
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: ReactNode; children: (p: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string; className: string }) => ReactNode }) {
  const id = useId();
  return <div><label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{label}</label>
    {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? `${id}-h` : undefined, className: cx('field', error && 'border-bad!') })}
    {(error || hint) && <p id={`${id}-h`} className={cx('mt-1.5 text-sm', error ? 'font-medium text-bad' : 'text-mute')}>{error || hint}</p>}</div>;
}
export const Toggle = ({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) => <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
  <span><span className="block font-medium">{label}</span>{hint && <span className="block text-sm text-mute">{hint}</span>}</span>
  <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
  <span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full bg-line transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent-ink after:absolute after:top-1 after:left-1 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" /></label>;
export const Chips = <T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) => <div role="radiogroup" aria-label={label} className="no-bar -mx-4 flex gap-2 overflow-x-auto px-4 py-1">
  {options.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)} className={cx('min-h-10 shrink-0 rounded-full border px-4 text-sm font-semibold transition-colors', v === value ? 'border-ink bg-ink text-bg' : 'border-line bg-card text-ink hover:bg-soft')}>{l}</button>)}</div>;

// Forms described as data: one component for every edit screen.
export type FieldDef = { name: string; label: string; type?: 'text' | 'tel' | 'email' | 'url' | 'password' | 'date' | 'time' | 'number' | 'money' | 'area' | 'select' | 'toggle' | 'photo' | 'words'; options?: [string, string][]; hint?: string; half?: boolean; placeholder?: string; nullable?: boolean; auto?: string; show?: (v: any) => boolean; suggest?: string[] };
const toForm = (d: FieldDef, v: any) => (d.type === 'money' ? (v == null ? '' : String(v / 100)) : d.type === 'words' ? (v ?? []).join(', ') : d.type === 'toggle' ? Boolean(v) : v == null ? '' : d.type === 'number' ? String(v) : v);
const fromForm = (d: FieldDef, v: any) => {
  if (d.type === 'money') return v === '' ? (d.nullable ? null : 0) : Math.round(Number(v) * 100);
  if (d.type === 'number') return v === '' ? (d.nullable ? null : 0) : Number(v);
  if (d.type === 'words') return String(v).split(',').map((s) => s.trim()).filter(Boolean);
  if (d.type === 'photo') return v || null;
  return v === '' && d.nullable ? null : v;
};
export function AutoForm({ fields, initial = {}, submit, action, extra, mediaPath }: { fields: FieldDef[]; initial?: any; submit: (v: any) => Promise<unknown>; action: string; extra?: ReactNode; mediaPath?: string }) {
  const [v, set] = useState<any>(() => Object.fromEntries(fields.map((d) => [d.name, toForm(d, initial[d.name])])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const change = (k: string, x: any) => { set((o: any) => ({ ...o, [k]: x })); setErrors((e) => ({ ...e, [k]: '', form: '' })); };
  const shown = fields.filter((d) => !d.show || d.show(v));
  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await submit(Object.fromEntries(fields.map((d) => [d.name, fromForm(d, v[d.name])]))); }
    catch (x) {
      const f = x instanceof ApiError ? x.fields : {};
      const visible = Object.keys(f).some((k) => shown.some((d) => d.name === k.split('.')[0]));
      setErrors({ ...Object.fromEntries(Object.entries(f).map(([k, m]) => [k.split('.')[0], m])), form: visible ? '' : (x as Error).message });
    } finally { setBusy(false); }
  };
  return <form onSubmit={send} noValidate className="grid grid-cols-2 gap-4">
    {shown.map((d) => <div key={d.name} className={d.half ? 'col-span-1' : 'col-span-2'}>
      {d.type === 'toggle' ? <Toggle on={v[d.name]} onChange={(x) => change(d.name, x)} label={d.label} hint={d.hint} />
        : d.type === 'photo' ? <PhotoInput label={d.label} value={v[d.name]} onChange={(x) => change(d.name, x)} path={mediaPath!} />
          : <Field label={d.label} error={errors[d.name]} hint={d.hint}>{(p) => {
            const common = { ...p, name: d.name, value: v[d.name], onChange: (e: any) => change(d.name, e.target.value), placeholder: d.placeholder, autoComplete: d.auto };
            if (d.type === 'area') return <textarea {...common} rows={4} />;
            if (d.type === 'select') return <select {...common}>{d.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
            const list = d.suggest ? `${p.id}-l` : undefined;
            return <>{d.type === 'money' ? <div className="relative"><span className="absolute top-3 left-3.5 text-mute">₹</span><input {...common} inputMode="decimal" type="number" step="0.01" min="0" className={cx(p.className, 'pl-8')} /></div>
              : <input {...common} list={list} type={d.type === 'words' ? 'text' : (d.type ?? 'text')} inputMode={d.type === 'number' ? 'numeric' : undefined} />}{list && <datalist id={list}>{d.suggest!.map((s) => <option key={s} value={s} />)}</datalist>}</>;
          }}</Field>}
    </div>)}
    {extra && <div className="col-span-2">{extra}</div>}
    {errors.form && <p role="alert" className="col-span-2 rounded-xl bg-bad/10 px-4 py-3 font-medium text-bad">{errors.form}</p>}
    <Button type="submit" busy={busy} className="col-span-2">{action}</Button>
  </form>;
}
export function PhotoInput({ label, value, onChange, path }: { label: string; value: string | null; onChange: (id: string | null) => void; path: string }) {
  const [busy, setBusy] = useState(false);
  const act = useAct();
  const id = useId();
  return <div><span className="mb-1.5 block text-sm font-semibold">{label}</span><div className="flex items-center gap-3">
    <Photo id={value} small alt={label} className="size-20 rounded-xl" fallback={<ImagePlus className="size-6" />} />
    <label htmlFor={id} className={cx(btn('line', true), busy && 'opacity-50')}>{busy ? 'Uploading…' : value ? 'Change' : 'Add photo'}</label>
    <input id={id} type="file" accept="image/*" className="sr-only" disabled={busy} onChange={async (e) => {
      const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
      setBusy(true); const m = await act(() => upload(path, file)); setBusy(false); if (m) onChange(m.id);
    }} />{value && <Button kind="text" small onClick={() => onChange(null)}>Remove</Button>}</div></div>;
}
/** Shrinks big phone photos before sending, so uploads work on slow data too. */
export async function upload(path: string, file: File): Promise<{ id: string }> {
  let blob: Blob = file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    if (k < 1) blob = (await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.88))) ?? file;
  } catch { /* the server decides if it can read it */ }
  const form = new FormData();
  form.append('file', blob, 'photo');
  return api(path, { form });
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
export const SearchBox = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) => <div className="relative"><Search className="absolute top-3.5 left-3.5 size-5 text-mute" aria-hidden /><input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="field pl-11" /></div>;
/** Loads the next page when it scrolls into view. */
export function More({ q }: { q: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown } }) {
  const ref = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage) return;
    const o = new IntersectionObserver((e) => { if (e[0]!.isIntersecting) fetchNextPage(); }, { rootMargin: '400px' });
    o.observe(ref.current!);
    return () => o.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  return <div ref={ref} className="mt-2.5">{isFetchingNextPage && <Skeleton className="h-16" />}</div>;
}
export function Title({ children, back, action }: { children: ReactNode; back?: string; action?: ReactNode }) {
  const nav = useNavigate();
  return <div className="mb-4 flex min-h-12 items-center gap-2">{back && <button onClick={() => nav(back, { viewTransition: true })} aria-label="Back" className="-ml-2 grid size-11 place-items-center rounded-xl hover:bg-soft"><ArrowLeft className="size-5" /></button>}
    <h1 className="flex-1 text-2xl">{children}</h1>{action}</div>;
}
export const Splash = () => <div className="mx-auto max-w-lg space-y-4 p-4" role="status" aria-label="Loading"><Skeleton className="h-44" /><Skeleton className="h-10 w-2/3" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>;
