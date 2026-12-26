import { cx } from '../ui';
const D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function Hours({ value, onChange }: { value: any; onChange: (h: any) => void }) {
  const t = 'min-h-10 w-0 min-w-0 max-w-32 flex-1 rounded-lg border border-line bg-card px-1.5 text-sm';
  return <div className="space-y-1.5">{[1, 2, 3, 4, 5, 6, 0].map((i) => { const h = value[i]; return <div key={i} className="flex min-h-11 items-center gap-1.5 sm:gap-2"><label className="flex w-30 shrink-0 cursor-pointer items-center gap-2.5"><input type="checkbox" checked={Boolean(h)} onChange={(e) => onChange({ ...value, [i]: e.target.checked ? ['10:00', '20:00'] : null })} className="size-5 accent-(--accent)" /><span className={cx(!h && 'text-mute')}>{D[i]}</span></label>{h ? <><input type="time" aria-label={`${D[i]} opens`} className={t} value={h[0]} onChange={(e) => onChange({ ...value, [i]: [e.target.value, h[1]] })} /><span>to</span><input type="time" aria-label={`${D[i]} closes`} className={t} value={h[1]} onChange={(e) => onChange({ ...value, [i]: [h[0], e.target.value] })} /></> : <span className="text-mute">Closed</span>}</div>; })}</div>;
}
