import { useState } from 'react';
import { rupees } from '../api';

/** One series, one colour. Hover or focus shows the value; a table carries the same numbers for screen readers. */
export function Bars({ data, label }: { data: { d: string; total: number }[]; label: string }) {
  const [hot, setHot] = useState<number | null>(null);
  const max = Math.max(...data.map((x) => x.total), 1);
  const best = data.findIndex((x) => x.total === max);
  const show = hot ?? (data.length && data[best]!.total > 0 ? best : null);
  const name = (d: string, long = false) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', ...(long || data.length > 7 ? { day: 'numeric', month: 'short' } : { weekday: 'short' }) });
  const every = Math.ceil(data.length / 7);
  return <figure><figcaption className="mb-3 flex justify-between gap-3 text-sm"><span className="font-semibold">{label}</span><span className="num text-mute">{show !== null && data[show] ? `${name(data[show]!.d, true)}: ${rupees(data[show]!.total)}` : 'No sales yet'}</span></figcaption>
    <div className="flex h-36 items-end gap-0.5 border-b border-line" onPointerLeave={() => setHot(null)} aria-hidden>
      {data.map((x, i) => <div key={x.d} className="flex h-full flex-1 items-end justify-center" onPointerEnter={() => setHot(i)} onPointerDown={() => setHot(i)}><div className="w-full max-w-6 rounded-t bg-accent transition-opacity" style={{ height: `${(x.total / max) * 100}%`, minHeight: x.total ? 3 : 0, opacity: show === null || show === i ? 1 : 0.55 }} /></div>)}
    </div><div className="mt-1.5 flex gap-0.5 text-center text-xs text-mute" aria-hidden>{data.map((x, i) => <span key={x.d} className="flex-1 whitespace-nowrap">{i % every === 0 ? name(x.d) : ''}</span>)}</div>
    <table className="sr-only"><caption>{label}</caption><tbody>{data.map((x) => <tr key={x.d}><th>{name(x.d, true)}</th><td>{rupees(x.total)}</td></tr>)}</tbody></table></figure>;
}
