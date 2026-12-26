import type { Db } from './db';

/** Queues work in the same transaction as the change that caused it, so neither can happen without the other. */
export async function enqueue(db: Db, kind: string, payload: object, opts: { runAt?: Date; dedupe?: string } = {}) {
  await db`insert into jobs (kind, payload, run_at, dedupe_key)
    values (${kind}, ${db.json(payload as never)}, ${opts.runAt ?? new Date()}, ${opts.dedupe ?? null})
    on conflict (dedupe_key) do nothing`;
}
export async function audit(db: Db, salonId: string | null, userId: string | null, action: string, meta: object = {}) {
  await db`insert into audit_log (salon_id, user_id, action, meta) values (${salonId}, ${userId}, ${action}, ${db.json(meta as never)})`;
}
