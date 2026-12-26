# Salon platform: requirements and design

One platform, many salons. Three kinds of user:

| Role | Where | What they do |
|---|---|---|
| Customer | `/s/<salon>/` | Install the salon's app from a QR code, book, reschedule, pay, collect points, review |
| Salon (owner, manager, receptionist, stylist) | `/owner/` | Run the salon: calendar, billing, staff, customers, stock, WhatsApp, reports |
| Platform admin (us) | `/admin/` | Approve and suspend salons, plans, feature switches, website links, password resets, audit log, health |

## What a salon needs

1. **Booking**: online and walk-in, by stylist, no double booking, reschedule, cancellation window, no-show tracking.
2. **Billing**: services and products on one bill, GST, coupon, membership discount, loyalty points, tip, split payment (cash, UPI, card, online).
3. **Staff**: own hours, time off, services they perform, commission, restricted login.
4. **Customers**: visit history, spend, notes (allergies, preferences), tags, birthday, inactive customers.
5. **Repeat business**: memberships, points, coupons, reminders, birthday and win-back messages, reviews.
6. **WhatsApp**: inbox, lead capture, keyword auto-replies, follow-ups, campaigns.
7. **Stock and expenses**: low-stock alert, stock deducted by billing, expenses against revenue.
8. **Reach**: QR poster, own page, link to a full website when the salon buys one.

## App without the stores

The app is an installable PWA. Each salon has its own manifest, name, icon and colour, so the customer's home screen
shows the salon's app, not ours. Android offers an install prompt. On iPhone it is Safari > Share > Add to Home Screen,
and the app shows those steps. Push works on Android and on iOS 16.4+ once the app is installed.

## Architecture

```
nginx (host, TLS) -> haproxy -> app_a, app_b (stateless Fastify) -> PostgreSQL 17 (RLS) + Redis
                                worker (jobs, reminders, WhatsApp, push) -> PostgreSQL
                                backup (nightly pg_dump, 14 days)
```

- **Tenant isolation**: every salon table has Row Level Security. Tenant requests use a DB role that only sees rows of
  the salon set for that transaction. A second role, for admin and worker code, bypasses it.
- **No double booking**: a PostgreSQL exclusion constraint, so it holds with any number of app servers.
- **Jobs**: a PostgreSQL table with `SKIP LOCKED`, written in the same transaction as the booking, retried with backoff.
- **Money**: integer paise everywhere.
- **WhatsApp**: Meta Cloud API per salon. Until a salon connects it, messages wait in a "ready to send" list
  that opens the owner's own WhatsApp with the text filled in.
- **Images**: converted to WebP on upload, stored in PostgreSQL so app servers stay stateless and backups are complete.
