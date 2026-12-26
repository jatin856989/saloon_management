import { closeDb, sys } from './db';
import { seedDemo } from './demo';
import { normalPhone } from './messaging';
import { passwordLink } from './routes-auth';
import { newToken } from './security';

/** node dist/cli.js admin <phone> <name>  -> makes a platform admin and prints a one-time link to set the password. */
(async () => {
  const [cmd, phone, ...name] = process.argv.slice(2);
  if (cmd === 'demo') {
    const password = newToken().slice(0, 14);
    await seedDemo(password);
    console.log(`owner 9000000002, admin 9000000001, customer 9000000003, password ${password}`);
    await closeDb();
    process.exit(0);
  }
  if (cmd !== 'admin' || !phone || !name.length) throw new Error('usage: cli admin <phone> <name>');
  const [u] = await sys`insert into users (phone, name, password_hash, is_admin) values (${normalPhone(phone)}, ${name.join(' ')}, '!', true)
    on conflict (phone) do update set is_admin = true returning id`;
  console.log(await passwordLink(u!.id, 72));
  await closeDb();
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
