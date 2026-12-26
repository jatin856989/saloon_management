import { useQuery } from '@tanstack/react-query';
import { Printer, Share2 } from 'lucide-react';
import { api, fullDay, rupees, showPhone, time, wa } from './api';
import { Badge, Button, Failed, Rows } from './ui';

export function Receipt({ inv, share }: { inv: any; share?: boolean }) {
  const line = (l: string, v: string, strong = false) => <div className={`flex justify-between py-0.5 ${strong ? 'text-lg font-bold' : ''}`}><span>{l}</span><span className="num">{v}</span></div>;
  const text = `${inv.salon.name}\nBill #${inv.number}, ${fullDay(inv.created_at)}\n${inv.items.map((i: any) => `${i.name}${i.qty > 1 ? ` x${i.qty}` : ''}: ${rupees(i.unit_price * i.qty)}`).join('\n')}\nTotal: ${rupees(inv.total)}\nThank you!`;
  return <div>
    <div className="print rounded-2xl border border-line bg-card p-5">
      <div className="text-center"><h3 className="text-xl">{inv.salon.name}</h3><p className="text-sm text-mute">{[inv.salon.address, inv.salon.city].filter(Boolean).join(', ')}{inv.salon.phone && <><br />{showPhone(inv.salon.phone)}</>}{inv.salon.gst_number && <><br />GSTIN {inv.salon.gst_number}</>}</p></div>
      <div className="my-4 flex justify-between border-y border-dashed border-line py-2 text-sm"><span>Bill #{inv.number}<br />{inv.customer}</span><span className="text-right">{fullDay(inv.created_at)}<br />{time(inv.created_at)}</span></div>
      {inv.status === 'void' && <p className="mb-2 text-center"><Badge tone="bad">Voided</Badge></p>}
      {inv.items.map((i: any, n: number) => <div key={n} className="flex justify-between gap-4 py-1"><span>{i.name}{i.qty > 1 && ` × ${i.qty}`}{i.staff && <span className="block text-sm text-mute">{i.staff}</span>}</span><span className="num">{rupees(i.unit_price * i.qty)}</span></div>)}
      <div className="mt-3 border-t border-dashed border-line pt-2">{line('Subtotal', rupees(inv.subtotal))}{inv.discount > 0 && line(inv.discount_note || 'Discount', `−${rupees(inv.discount)}`)}{inv.points_value > 0 && line(`${inv.points_redeemed} points`, `−${rupees(inv.points_value)}`)}{inv.tax > 0 && line('GST', rupees(inv.tax))}{inv.tip > 0 && line('Tip', rupees(inv.tip))}{line('Total', rupees(inv.total), true)}
        <p className="mt-1 text-sm text-mute">Paid: {inv.payments.map((p: any) => `${{ cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online' }[p.method as string]} ${rupees(p.amount)}`).join(', ') || 'nothing due'}{inv.points_earned > 0 && ` · ${inv.points_earned} points earned`}</p></div>
    </div>
    <div className="mt-4 flex gap-3"><Button kind="soft" className="flex-1" icon={Printer} onClick={() => window.print()}>Print</Button>{share && inv.phone && <a className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-5 font-semibold text-on-accent" href={wa(inv.phone, text)} target="_blank" rel="noreferrer"><Share2 className="size-5" />WhatsApp</a>}</div>
  </div>;
}
export function Bill({ path, share }: { path: string; share?: boolean }) {
  const q = useQuery({ queryKey: ['bill', path], queryFn: () => api(path) });
  return q.data ? <Receipt inv={q.data} share={share} /> : q.error ? <Failed error={q.error} /> : <Rows />;
}
