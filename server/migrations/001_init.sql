create extension if not exists btree_gist;
create extension if not exists pg_trgm;

create table users (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  name text not null,
  email text,
  password_hash text not null,
  is_admin boolean not null default false,
  totp_secret text,
  totp_enabled boolean not null default false,
  totp_last_step bigint not null default 0,
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  mfa_ok boolean not null default true,
  user_agent text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index on sessions (user_id);
create index on sessions (expires_at);
create table password_resets (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table salons (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text not null,
  tagline text not null default '',
  about text not null default '',
  phone text not null default '',
  whatsapp text not null default '',
  email text not null default '',
  address text not null default '',
  city text not null default '',
  maps_url text not null default '',
  instagram text not null default '',
  website_url text not null default '',
  logo_media uuid,
  cover_media uuid,
  theme text not null default 'ruby',
  timezone text not null default 'Asia/Kolkata',
  gst_number text not null default '',
  gst_pct numeric(5,2) not null default 0 check (gst_pct between 0 and 50),
  status text not null default 'pending' check (status in ('pending','active','suspended')),
  plan text not null default 'trial' check (plan in ('trial','basic','pro')),
  plan_expires_on date,
  hours jsonb not null default '{"0":["10:00","20:00"],"1":["10:00","20:00"],"2":["10:00","20:00"],"3":["10:00","20:00"],"4":["10:00","20:00"],"5":["10:00","20:00"],"6":["10:00","20:00"]}',
  booking jsonb not null default '{"slotMin":15,"leadMin":30,"maxDays":30,"cancelHours":2,"autoConfirm":true}',
  loyalty jsonb not null default '{"earnPer100":5,"pointValuePaise":100,"maxRedeemPct":50}',
  features jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table salon_secrets (
  salon_id uuid primary key references salons on delete cascade,
  wa_phone_number_id text unique,
  wa_token text,
  razorpay_key_id text,
  razorpay_secret text,
  razorpay_webhook_secret text
);
create table media (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  bytes bytea not null,
  thumb bytea not null,
  width int not null,
  height int not null,
  created_at timestamptz not null default now()
);

create table staff (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  user_id uuid references users on delete set null,
  name text not null,
  phone text not null default '',
  role text not null default 'stylist' check (role in ('owner','manager','receptionist','stylist')),
  title text not null default '',
  commission_pct numeric(5,2) not null default 0 check (commission_pct between 0 and 100),
  bookable boolean not null default true,
  hours jsonb,
  photo_media uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (salon_id, user_id)
);
create index on staff (user_id);
create table staff_time_off (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  staff_id uuid not null references staff on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  reason text not null default ''
);
create index on staff_time_off (salon_id, staff_id, starts_at);

create table services (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  category text not null,
  name text not null,
  description text not null default '',
  duration_min int not null check (duration_min between 5 and 600),
  price int not null check (price >= 0),
  audience text not null default 'all' check (audience in ('all','women','men','kids')),
  image_media uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index on services (salon_id, category, name);
create table staff_services (
  salon_id uuid not null references salons on delete cascade,
  staff_id uuid not null references staff on delete cascade,
  service_id uuid not null references services on delete cascade,
  primary key (staff_id, service_id)
);
create index on staff_services (salon_id);

create table customers (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  user_id uuid references users on delete set null,
  name text not null,
  phone text not null default '',
  gender text not null default '',
  birthday date,
  notes text not null default '',
  tags text[] not null default '{}',
  points int not null default 0 check (points >= 0),
  visits int not null default 0,
  spent bigint not null default 0,
  last_visit_at timestamptz,
  source text not null default 'walk_in',
  marketing_ok boolean not null default true,
  created_at timestamptz not null default now(),
  unique (salon_id, user_id)
);
create index on customers (salon_id, phone);
create index on customers (salon_id, created_at desc);
create index on customers (user_id);
create index on customers using gin (name gin_trgm_ops);
create table favorites (
  salon_id uuid not null references salons on delete cascade,
  customer_id uuid not null references customers on delete cascade,
  service_id uuid not null references services on delete cascade,
  primary key (customer_id, service_id)
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  customer_id uuid not null references customers on delete cascade,
  staff_id uuid not null references staff,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  status text not null default 'confirmed'
    check (status in ('pending','confirmed','in_service','completed','cancelled','no_show')),
  source text not null default 'app' check (source in ('app','walk_in','phone','whatsapp')),
  note text not null default '',
  total int not null default 0,
  cancel_reason text not null default '',
  cancelled_by text,
  status_before text,
  created_at timestamptz not null default now(),
  constraint no_double_booking exclude using gist (
    staff_id with =, tstzrange(starts_at, ends_at) with &&
  ) where (status in ('pending','confirmed','in_service','completed'))
);
create index on appointments (salon_id, starts_at);
create index on appointments (customer_id, starts_at desc);
create table appointment_items (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  appointment_id uuid not null references appointments on delete cascade,
  service_id uuid not null references services,
  name text not null,
  price int not null,
  duration_min int not null
);
create index on appointment_items (appointment_id);

create table products (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  name text not null,
  brand text not null default '',
  price int not null check (price >= 0),
  cost int not null default 0 check (cost >= 0),
  stock int not null default 0,
  low_stock int not null default 3,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index on products (salon_id, name);
create table stock_moves (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  product_id uuid not null references products on delete cascade,
  qty int not null,
  reason text not null,
  created_at timestamptz not null default now()
);
create index on stock_moves (salon_id, product_id, created_at desc);

create table membership_plans (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  name text not null,
  description text not null default '',
  price int not null check (price >= 0),
  validity_days int not null check (validity_days between 1 and 1825),
  discount_pct numeric(5,2) not null check (discount_pct between 0 and 100),
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index on membership_plans (salon_id);
create table memberships (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  customer_id uuid not null references customers on delete cascade,
  plan_id uuid not null references membership_plans,
  discount_pct numeric(5,2) not null,
  starts_on date not null,
  ends_on date not null,
  invoice_id uuid
);
create index on memberships (salon_id, customer_id, ends_on);

create table coupons (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  code text not null,
  description text not null default '',
  kind text not null check (kind in ('pct','flat')),
  value int not null check (value > 0),
  min_amount int not null default 0,
  max_discount int,
  ends_on date,
  usage_limit int,
  used int not null default 0,
  is_public boolean not null default true,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind = 'flat' or value <= 100)
);
create unique index on coupons (salon_id, code) where archived_at is null;

create table invoice_counters (
  salon_id uuid primary key references salons on delete cascade,
  last int not null default 0
);
create table invoices (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  number int not null,
  customer_id uuid not null references customers,
  appointment_id uuid references appointments,
  subtotal int not null,
  discount int not null default 0,
  discount_note text not null default '',
  coupon_id uuid references coupons,
  points_redeemed int not null default 0,
  points_value int not null default 0,
  points_earned int not null default 0,
  tax int not null default 0,
  tip int not null default 0,
  total int not null,
  status text not null default 'paid' check (status in ('paid','void')),
  created_by uuid references users,
  created_at timestamptz not null default now(),
  unique (salon_id, number)
);
create index on invoices (salon_id, created_at desc);
create index on invoices (customer_id, created_at desc);
create unique index on invoices (appointment_id) where status = 'paid';
create table invoice_items (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  invoice_id uuid not null references invoices on delete cascade,
  kind text not null check (kind in ('service','product','membership')),
  ref_id uuid not null,
  name text not null,
  qty int not null check (qty > 0),
  unit_price int not null,
  staff_id uuid references staff,
  commission int not null default 0
);
create index on invoice_items (invoice_id);
create index on invoice_items (salon_id, staff_id);
create table payments (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  invoice_id uuid references invoices on delete cascade,
  appointment_id uuid references appointments on delete cascade,
  method text not null check (method in ('cash','upi','card','online')),
  amount int not null check (amount > 0),
  status text not null default 'paid' check (status in ('created','paid','failed')),
  provider_order_id text unique,
  provider_payment_id text,
  created_at timestamptz not null default now()
);
create index on payments (salon_id, created_at desc);
create index on payments (invoice_id);
create index on payments (appointment_id);
create table expenses (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  category text not null,
  amount int not null check (amount > 0),
  note text not null default '',
  spent_on date not null,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index on expenses (salon_id, spent_on desc);

create table reviews (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  customer_id uuid not null references customers on delete cascade,
  appointment_id uuid not null unique references appointments on delete cascade,
  staff_id uuid references staff,
  rating int not null check (rating between 1 and 5),
  comment text not null default '',
  reply text not null default '',
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index on reviews (salon_id, created_at desc);
create table gallery (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  media_id uuid not null references media on delete cascade,
  caption text not null default '',
  created_at timestamptz not null default now()
);
create index on gallery (salon_id, created_at desc);

create table leads (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  name text not null,
  phone text not null,
  source text not null default 'manual',
  interest text not null default '',
  stage text not null default 'new' check (stage in ('new','contacted','follow_up','won','lost')),
  note text not null default '',
  next_follow_up_at timestamptz,
  created_at timestamptz not null default now()
);
create index on leads (salon_id, stage, created_at desc);
create index on leads (salon_id, phone);
create table wa_conversations (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  phone text not null,
  name text not null default '',
  unread int not null default 0,
  last_body text not null default '',
  last_message_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  bot_paused_until timestamptz,
  unique (salon_id, phone)
);
create index on wa_conversations (salon_id, last_message_at desc);
create table wa_messages (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  conversation_id uuid not null references wa_conversations on delete cascade,
  direction text not null check (direction in ('in','out')),
  kind text not null default 'chat',
  body text not null,
  status text not null check (status in ('received','queued','manual','sent','delivered','read','failed')),
  provider_id text unique,
  error text not null default '',
  created_at timestamptz not null default clock_timestamp() -- a reply can share its transaction with the message it answers
);
create index on wa_messages (conversation_id, created_at desc);
create index on wa_messages (salon_id, status, created_at desc);
create table auto_replies (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  keywords text[] not null default '{}',
  reply text not null,
  is_fallback boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index on auto_replies (salon_id);
create table automations (
  salon_id uuid not null references salons on delete cascade,
  kind text not null,
  enabled boolean not null default true,
  delay_hours int not null default 0 check (delay_hours between 0 and 8760),
  body text not null,
  wa_template text not null default '',
  primary key (salon_id, kind)
);
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  salon_id uuid not null references salons on delete cascade,
  name text not null,
  segment text not null,
  body text not null,
  wa_template text not null default '',
  recipients int not null default 0,
  created_at timestamptz not null default now()
);
create index on campaigns (salon_id, created_at desc);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  salon_id uuid references salons on delete cascade,
  title text not null,
  body text not null,
  url text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on notifications (user_id, created_at desc);
create table push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references users on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index on push_subscriptions (user_id);
create table jobs (
  id bigint generated always as identity primary key,
  kind text not null,
  payload jsonb not null,
  dedupe_key text unique,
  run_at timestamptz not null default now(),
  attempts int not null default 0,
  locked_until timestamptz,
  done_at timestamptz,
  failed_at timestamptz,
  last_error text
);
create index jobs_due on jobs (run_at) where done_at is null and failed_at is null;
create table audit_log (
  id bigint generated always as identity primary key,
  salon_id uuid references salons on delete cascade,
  user_id uuid references users on delete set null,
  action text not null,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on audit_log (salon_id, created_at desc);
create index on audit_log (created_at desc);
create table idempotency (
  user_id uuid not null references users on delete cascade,
  key text not null,
  request_hash text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Row Level Security: the app role sees only the salon set for the transaction.
do $$
declare t text;
begin
  foreach t in array array['media','staff','staff_time_off','services','staff_services','customers','favorites',
    'appointments','appointment_items','products','stock_moves','membership_plans','memberships','coupons',
    'invoice_counters','invoices','invoice_items','payments','expenses','reviews','gallery','leads',
    'wa_conversations','wa_messages','auto_replies','automations','campaigns']
  loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy tenant on %I using (salon_id = nullif(current_setting('app.salon_id', true), '')::uuid)
      with check (salon_id = nullif(current_setting('app.salon_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to salon_app', t);
  end loop;
end $$;
alter table salons enable row level security;
create policy tenant on salons using (id = nullif(current_setting('app.salon_id', true), '')::uuid);
grant select on salons to salon_app;
grant update (name, tagline, about, phone, whatsapp, email, address, city, maps_url, instagram, logo_media,
  cover_media, theme, gst_number, gst_pct, hours, booking, loyalty) on salons to salon_app;
grant insert on jobs, audit_log to salon_app;
grant select (dedupe_key) on jobs to salon_app;

grant select, insert, update, delete on all tables in schema public to salon_sys;
