import { useQueryClient } from '@tanstack/react-query';
import { Package, Scissors } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, mins, rupees } from '../api';
import { AutoForm, Badge, Button, Chips, Photo, Sheet, Title, useToast } from '../ui';
import { Crud } from './crud';
import { useDesk } from './ctx';

export default function Catalog() {
  const d = useDesk();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'services';
  const [stock, setStock] = useState<any>(null);
  const qc = useQueryClient();
  const toast = useToast();
  return <div><Title>Services and stock</Title>{d.on('inventory') && <div className="mb-4"><Chips label="Section" value={tab} onChange={(t) => setParams({ tab: t })} options={[['services', 'Services'], ['products', 'Products and stock']]} /></div>}
    {tab === 'services' ? <Crud key="s" table="services" one="Service" icon={Scissors} search empty="Add what you offer, with price and time. Customers see this menu." group={(s) => s.category} blank={{ duration_min: 30, audience: 'all' }}
      row={(s) => <div className="flex items-center gap-3">{s.image_media && <Photo id={s.image_media} small alt="" className="size-12 rounded-lg" />}<div className="min-w-0"><b className="block truncate">{s.name}</b><span className="num text-sm text-mute">{rupees(s.price)} · {mins(s.duration_min)}{s.audience !== 'all' && ` · ${s.audience}`}</span></div></div>}
      fields={(items) => [{ name: 'name', label: 'Name', placeholder: 'Haircut and wash' }, { name: 'category', label: 'Category', placeholder: 'Hair', suggest: [...new Set([...items.map((i) => i.category as string), 'Hair', 'Skin', 'Nails', 'Makeup', 'Spa', 'Bridal', 'Grooming'])] }, { name: 'price', label: 'Price', type: 'money', half: true }, { name: 'duration_min', label: 'Minutes', type: 'number', half: true }, { name: 'audience', label: 'For', type: 'select', options: [['all', 'Everyone'], ['women', 'Women'], ['men', 'Men'], ['kids', 'Kids']] }, { name: 'description', label: 'Description', type: 'area' }, { name: 'image_media', label: 'Photo', type: 'photo' }]} />
      : <Crud key="p" table="products" one="Product" icon={Package} search empty="Add products you sell. Stock goes down with every bill." blank={{ low_stock: 3 }}
        row={(p) => <div><b className="block truncate">{p.name}</b><span className="num text-sm text-mute">{[p.brand, rupees(p.price)].filter(Boolean).join(' · ')} </span><Badge tone={p.stock <= p.low_stock ? 'bad' : 'mute'}>{p.stock} in stock</Badge></div>} tools={(p) => <Button small kind="soft" onClick={() => setStock(p)}>Stock</Button>}
        fields={[{ name: 'name', label: 'Name' }, { name: 'brand', label: 'Brand' }, { name: 'price', label: 'Selling price', type: 'money', half: true }, { name: 'cost', label: 'Cost price', type: 'money', half: true }, { name: 'low_stock', label: 'Warn me at', type: 'number' }]} />}
    <Sheet open={Boolean(stock)} onClose={() => setStock(null)} title={stock ? `Stock of ${stock.name}` : ''}>{stock && <AutoForm initial={{ reason: 'Stock added' }} fields={[{ name: 'qty', label: `Add to ${stock.stock}`, type: 'number', hint: 'Use a minus number for damage or salon use' }, { name: 'reason', label: 'Reason', suggest: ['Stock added', 'Used in salon', 'Damaged', 'Count corrected'] }]} action="Update stock" submit={async (v) => { await api(`${d.path}/products/${stock.id}/stock`, { body: v }); qc.invalidateQueries({ queryKey: ['o'] }); setStock(null); toast('Stock updated'); }} />}</Sheet></div>;
}
