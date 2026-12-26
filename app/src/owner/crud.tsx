import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api, usePages } from '../api';
import { AutoForm, Button, Card, Empty, Failed, More, Rows, SearchBox, Sheet, useAct, useToast, type FieldDef } from '../ui';
import { useDesk } from './ctx';

/** List, add, edit and delete-with-undo for one kind of record. */
export function Crud({ table, one, icon, fields, row, blank = {}, empty, group, tools, search, open = (x) => x, close = (v) => v }: { table: string; one: string; icon: LucideIcon; fields: FieldDef[] | ((items: any[]) => FieldDef[]); row: (x: any) => ReactNode; blank?: any; empty: string; group?: (x: any) => string; tools?: (x: any) => ReactNode; search?: boolean; open?: (x: any) => any; close?: (v: any) => any }) {
  const d = useDesk();
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const [edit, setEdit] = useState<any>(null);
  const [find, setFind] = useState('');
  const key = ['o', d.salon.id, `/${table}`, 'list'];
  const q = usePages(key, `${d.path}/${table}`);
  const done = () => qc.invalidateQueries({ queryKey: ['o', d.salon.id] });
  const archive = (x: any, archived: boolean) => api(`${d.path}/${table}/${x.id}/archive`, { body: { archived } });
  const remove = async (x: any) => {
    qc.setQueryData(key, (o: any) => o && { ...o, pages: o.pages.map((p: any) => ({ ...p, items: p.items.filter((i: any) => i.id !== x.id) })) });
    const ok = await act(() => archive(x, true));
    done();
    if (ok) toast({ text: `${one} removed`, undo: () => act(async () => { await archive(x, false); done(); }, 'Brought back') });
  };
  const items = q.items.filter((x) => !find || JSON.stringify([x.name, x.category, x.brand]).toLowerCase().includes(find.toLowerCase()));
  const groups = group ? [...new Set(items.map(group))] : [''];
  return <div><div className="mb-4 flex gap-2">{search && <div className="flex-1"><SearchBox value={find} onChange={setFind} placeholder={`Find a ${one.toLowerCase()}`} /></div>}<Button icon={Plus} className={search ? '' : 'ml-auto'} onClick={() => setEdit({ ...blank })}>{`Add ${one.toLowerCase()}`}</Button></div>
    {q.isPending ? <Rows /> : q.error ? <Failed error={q.error} retry={() => q.refetch()} /> : !items.length ? <Empty icon={icon} title={find ? 'Nothing matches' : `No ${one.toLowerCase()} yet`} text={find ? undefined : empty} /> : groups.map((g) => <section key={g} className="mb-5">{g && <h2 className="mb-2 text-lg">{g}</h2>}<Card className="divide-y divide-line">{items.filter((x) => !group || group(x) === g).map((x) => <div key={x.id} className="flex min-h-16 items-center gap-2 py-2 pr-2 pl-4"><div className="min-w-0 flex-1">{row(x)}</div>{tools?.(x)}<button aria-label={`Edit ${x.name ?? one}`} onClick={() => setEdit(open(x))} className="grid size-11 place-items-center rounded-xl text-mute hover:bg-soft"><Pencil className="size-4" /></button><button aria-label={`Remove ${x.name ?? one}`} onClick={() => remove(x)} className="grid size-11 place-items-center rounded-xl text-mute hover:bg-soft"><Trash2 className="size-4" /></button></div>)}</Card></section>)}<More q={q} />
    <Sheet open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${one.toLowerCase()}` : `Add ${one.toLowerCase()}`}>{edit && <AutoForm key={edit.id ?? 'new'} mediaPath={`${d.path}/media`} fields={typeof fields === 'function' ? fields(q.items) : fields} initial={edit} action="Save" submit={async (v) => { await api(`${d.path}/${table}${edit.id ? `/${edit.id}` : ''}`, { method: edit.id ? 'PUT' : 'POST', body: close(v) }); done(); setEdit(null); toast('Saved'); }} />}</Sheet></div>;
}
