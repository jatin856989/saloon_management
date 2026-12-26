import postgres from 'postgres';
import { env } from './env';

const options: postgres.Options<{}> = {
  max: env.DB_POOL,
  idle_timeout: 30,
  connect_timeout: 10,
  onnotice: () => {},
  connection: { statement_timeout: 15000 },
  // Dates stay as 'YYYY-MM-DD' strings: a calendar date has no timezone.
  types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } } as never,
};
const appPool = postgres(env.DATABASE_APP_URL, options);
/** Bypasses RLS. Only for auth, admin, worker and cross-salon lookups. */
export const sys = postgres(env.DATABASE_SYS_URL, options);

export type Tx = postgres.TransactionSql<{}>;
export type Db = postgres.Sql<{}> | Tx;

/** Runs fn in a transaction that can only see one salon's rows. */
export function tenant<T>(salonId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return appPool.begin(async (tx) => {
    await tx`select set_config('app.salon_id', ${salonId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}
export async function closeDb() {
  await Promise.all([appPool.end({ timeout: 5 }), sys.end({ timeout: 5 })]);
}
