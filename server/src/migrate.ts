import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

/** Creates the two runtime roles, then applies each migration once. A lock keeps parallel deploys apart. */
export async function migrate(adminUrl: string, appUrl: string, sysUrl: string) {
  const sql = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await sql`select pg_advisory_lock(727001)`;
    for (const [role, url, extra] of [['salon_app', appUrl, 'nobypassrls'], ['salon_sys', sysUrl, 'bypassrls']] as const) {
      const pw = decodeURIComponent(new URL(url).password).replaceAll("'", "''");
      const [exists] = await sql`select 1 from pg_roles where rolname = ${role}`;
      await sql.unsafe(`${exists ? 'alter' : 'create'} role ${role} login ${extra} password '${pw}'`);
    }
    await sql`create table if not exists migrations (name text primary key, at timestamptz default now())`;
    const dir = join(__dirname, '../migrations');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const [done] = await sql`select 1 from migrations where name = ${file}`;
      if (done) continue;
      await sql.begin(async (tx) => {
        await tx.unsafe(readFileSync(join(dir, file), 'utf8'));
        await tx`insert into migrations (name) values (${file})`;
      });
      console.log(`applied ${file}`);
    }
  } finally {
    await sql.end();
  }
}
if (require.main === module) {
  const e = process.env;
  migrate(e.DATABASE_ADMIN_URL!, e.DATABASE_APP_URL!, e.DATABASE_SYS_URL!).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
