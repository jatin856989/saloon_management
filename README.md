# Salon platform

One platform for many salons: a customer app per salon (installed by QR or link), a desk for the salon team, and an admin panel.
Requirements and design: [docs/PLAN.md](docs/PLAN.md).

| | Production | Staging |
|---|---|---|
| Address | https://salon.200-141-1-187.sslip.io | https://salon-staging.200-141-1-187.sslip.io |
| Folder on the server | `/opt/salon-app` | `/opt/salon-app-staging` |
| Docker project | `salon-app` | `salon-app-staging` |
| Local port | 4400 | 4401 |

Paths: customer `/s/<salon>/`, salon `/owner/`, platform `/admin/`.

## Work locally

```
cd app && npm install && npm run build
cd ../server && npm install && npm run demo    # http://localhost:4455, with demo data
npm test                                       # real PostgreSQL, started and removed by the test run
```

## Deploy

```
deploy/push.sh staging root@SERVER
deploy/push.sh production root@SERVER
```

Two app servers are replaced one at a time. If the new release is not healthy, the old one comes back by itself.
Migrations run first, so each one must also work with the release before it (add columns first, remove them later).

## First admin

```
docker exec salon-app-app_a-1 node dist/cli.js admin 98XXXXXXXX "Your Name"
```

This prints a one-time link to set the password. Then turn on two-step sign-in in Account.

## Connect WhatsApp

1. Create a Meta app with WhatsApp. Put its App secret in `/opt/salon-app/.env` as `WA_APP_SECRET`, then deploy again.
2. In Meta, set the webhook to `https://<address>/api/webhooks/whatsapp`. The verify token is `WA_VERIFY_TOKEN` in the same file. Subscribe to `messages`.
3. Each salon enters its Phone number ID and permanent token in Settings.
4. Messages sent more than 24 hours after the customer last wrote need a template approved by Meta. Add its name under Marketing > Automatic messages.

Until then, messages wait under WhatsApp > Ready to send, and the salon sends them from its own phone with one tap.

## Look after it

| Task | How |
|---|---|
| Health, p95, failed jobs | Admin > Health |
| Logs (JSON) | `docker logs salon-app-app_a-1` |
| Traces | `ssh -L 4410:127.0.0.1:4410 root@SERVER`, then http://localhost:4410 |
| Error alerts | Put a Sentry address in `.env` as `SENTRY_DSN`, then deploy again |
| Backups | `/opt/salon-app/backups`, every 24 hours, 14 days kept. Copy them to another machine too |
| Restore | `docker exec -i salon-app-db-1 pg_restore -U postgres -d salon --clean --if-exists < backups/FILE.dump` |
| Stop everything | `docker compose -p salon-app stop` affects only this project |

Never change `ENCRYPTION_KEY`: saved WhatsApp and Razorpay keys, and two-step sign-in, cannot be read without it. Keep a copy of `.env` somewhere safe.
