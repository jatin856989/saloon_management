import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';

const db = `t_${randomBytes(5).toString('hex')}`;
const at = (u: string, d = db) => `postgres://${u}:pw@${process.env.TEST_PG}/${d}`;
Object.assign(process.env, { NODE_ENV: 'test', PUBLIC_URL: 'http://salon.test', DATABASE_APP_URL: at('salon_app'), DATABASE_SYS_URL: at('salon_sys'), DB_POOL: '5',
  ENCRYPTION_KEY: 'k'.repeat(40), WA_APP_SECRET: 'wa-secret', WA_VERIFY_TOKEN: 'verify-me', WA_API: 'http://wa.test', RAZORPAY_API: 'http://rzp.test' });

export async function boot() {
  const admin = postgres(at('postgres', 'postgres'), { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${db}`);
  await admin.end();
  const { migrate } = await import('../src/migrate');
  // Roles are shared by all test databases, so parallel files may collide once.
  for (let i = 0; ; i++) try { await migrate(at('postgres'), at('salon_app'), at('salon_sys')); break; } catch (e) { if (i > 8) throw e; await new Promise((r) => setTimeout(r, 200 + Math.random() * 300)); }
  const { buildApp } = await import('../src/app');
  const { sys, closeDb } = await import('../src/db');
  const app = await buildApp();
  await app.ready();
  let n = 0;

  class Client {
    cookie = '';
    async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
      const r = await app.inject({ method: method as 'GET', url, headers: { 'x-app': '1', ...(this.cookie ? { cookie: this.cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, payload: body === undefined ? undefined : JSON.stringify(body) });
      const set = r.cookies.find((c) => c.name.endsWith('sid'));
      if (set) this.cookie = set.value ? `${set.name}=${set.value}` : '';
      let json: any = null;
      try { json = r.json(); } catch { /* not JSON */ }
      return { status: r.statusCode, body: json, text: r.body, headers: r.headers };
    }
    get = (u: string) => this.req('GET', u);
    post = (u: string, b: unknown = {}, key: string = randomUUID()) => this.req('POST', u, b, { 'idempotency-key': key });
    put = (u: string, b: unknown) => this.req('PUT', u, b);
    patch = (u: string, b: unknown) => this.req('PATCH', u, b);
  }
  const user = async (name = 'Asha Rao') => {
    const c = new Client();
    const phone = `98${String(10000000 + ++n * 7919).slice(0, 8)}`;
    const r = await c.post('/api/auth/register', { name, phone, password: 'secret-pass-1' });
    if (r.status !== 200) throw new Error(r.text);
    const id = (await c.get('/api/me')).body.user.id as string;
    return Object.assign(c, { id, phone });
  };
  /** An active salon with one owner, one stylist and one service, open all day. */
  const salon = async (name = 'Glow Studio') => {
    const owner = await user('Olga Owner');
    const s = (await owner.post('/api/auth/register-salon', { salon: name, city: 'Pune' })).body;
    const day = ['00:00', '23:59'];
    await sys`update salons set status = 'active', hours = ${sys.json({ 0: day, 1: day, 2: day, 3: day, 4: day, 5: day, 6: day })} where id = ${s.id}`;
    const o = `/api/o/${s.id}`;
    const me = (await owner.get(`${o}/staff`)).body.items[0];
    await owner.put(`${o}/staff/${me.id}`, { name: 'Olga Owner', role: 'owner', commission_pct: 0, bookable: false });
    const stylist = (await owner.post(`${o}/staff`, { name: 'Neha', role: 'stylist', commission_pct: 10, bookable: true })).body;
    const service = (await owner.post(`${o}/services`, { category: 'Hair', name: 'Haircut', duration_min: 60, price: 50000 })).body;
    return { ...s, owner, o, s: `/api/s/${s.slug}`, stylist, service } as { id: string; slug: string; owner: Client; o: string; s: string; stylist: any; service: any };
  };
  const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + 86400000));
  /** That time tomorrow in India. */
  const t = (hhmm: string) => new Date(`${tomorrow}T${hhmm}:00+05:30`).toISOString();
  const { runDue } = await import('../src/worker');
  const drain = async () => { for (let i = 0; i < 20 && (await runDue(100)); i++); };
  return { app, sys, Client, user, salon, tomorrow, t, drain, close: async () => { await app.close(); await closeDb(); } };
}
