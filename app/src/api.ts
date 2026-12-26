import { QueryClient, useInfiniteQuery } from '@tanstack/react-query';

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: Record<string, string> = {}) { super(message); }
}
type Opts = { method?: string; body?: unknown; key?: string; form?: FormData };
export async function api<T = any>(path: string, o: Opts = {}): Promise<T> {
  const method = o.method ?? (o.body !== undefined || o.form ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, credentials: 'same-origin', signal: AbortSignal.timeout(o.form ? 60000 : 20000),
      headers: { ...(method !== 'GET' ? { 'x-app': '1' } : {}), ...(o.form ? {} : method !== 'GET' ? { 'content-type': 'application/json' } : {}), ...(o.key ? { 'idempotency-key': o.key } : {}) },
      body: o.form ?? (method === 'GET' ? undefined : JSON.stringify(o.body ?? {})),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong. Please try again.', data.fields);
  return data as T;
}
export const newKey = () => crypto.randomUUID();

export const client = new QueryClient({
  defaultOptions: { queries: {
    staleTime: 20_000,
    retry: (n, e) => n < 3 && !(e instanceof ApiError && e.status >= 400 && e.status < 500),
    retryDelay: (n) => Math.min(1000 * 2 ** n, 8000) + Math.random() * 300,
  } },
});
export type Page<T> = { items: T[]; next: number | null };
export function usePages<T = any>(key: unknown[], path: string, enabled = true) {
  const q = useInfiniteQuery({ queryKey: key, enabled, initialPageParam: 0, queryFn: ({ pageParam }) => api<Page<T>>(`${path}${path.includes('?') ? '&' : '?'}page=${pageParam}`), getNextPageParam: (p) => p.next });
  return { ...q, items: q.data?.pages.flatMap((p) => p.items) ?? [] };
}
export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const TZ = 'Asia/Kolkata';
const f = (o: Intl.DateTimeFormatOptions) => { const d = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, ...o }); return (x: string | Date) => d.format(new Date(x)); };
export const time = f({ hour: 'numeric', minute: '2-digit', hour12: true });
export const day = f({ weekday: 'short', day: 'numeric', month: 'short' });
export const fullDay = f({ day: 'numeric', month: 'short', year: 'numeric' });
export const iso = (d: Date | string = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
export const plusDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
/** Minutes since midnight in the salon. */
export const minutes = (d: string) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(d)).split(':'); return Number(h) * 60 + Number(m); };
export const at = (d: string, hhmm: string) => new Date(`${d}T${hhmm}:00+05:30`).toISOString();
export const ago = (d: string) => { const m = (Date.now() - new Date(d).getTime()) / 60000; return m < 1 ? 'now' : m < 60 ? `${Math.floor(m)} min` : m < 1440 ? `${Math.floor(m / 60)} h` : fullDay(d); };
export const mins = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);
export const wa = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
export const showPhone = (p: string) => (p.length === 12 && p.startsWith('91') ? `${p.slice(2, 7)} ${p.slice(7)}` : p ? `+${p}` : '');
export const THEMES: Record<string, string> = { ruby: '#b3123f', teal: '#0b6e6e', indigo: '#3b3fa6', olive: '#5c6618', copper: '#a34a1a', graphite: '#33343d' };
