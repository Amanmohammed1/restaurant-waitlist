/** Runs on every start. Every statement is safe to repeat. */
export const schema = `
create table if not exists outlets (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  timezone text not null default 'Asia/Kolkata',
  country_code text not null default '91',
  is_demo boolean not null default false,
  open boolean not null default true,
  settings jsonb not null,
  whatsapp text not null default 'manual' check (whatsapp in ('manual', 'cloud')),
  whatsapp_phone_id text unique,
  created_at timestamptz not null default now()
);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists members (
  user_id uuid not null references users on delete cascade,
  outlet_id uuid not null references outlets on delete cascade,
  role text not null default 'manager',
  primary key (user_id, outlet_id)
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  outlet_id uuid not null references outlets on delete cascade,
  user_id uuid references users on delete cascade,
  role text not null check (role in ('manager', 'host')),
  device text not null default '',
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists pair_codes (
  code_hash text primary key,
  outlet_id uuid not null references outlets on delete cascade,
  expires_at timestamptz not null
);

create table if not exists areas (
  id uuid primary key,
  outlet_id uuid not null references outlets on delete cascade,
  name text not null,
  cols int not null,
  rows int not null,
  sort int not null default 0
);

create table if not exists dining_tables (
  id uuid primary key,
  outlet_id uuid not null references outlets on delete cascade,
  area_id uuid not null references areas on delete cascade,
  label text not null,
  seats int not null,
  min_party int not null,
  shape text not null,
  x int not null,
  y int not null,
  rotated boolean not null default false,
  joins uuid[] not null default '{}'
);

create table if not exists parties (
  id uuid primary key default gen_random_uuid(),
  outlet_id uuid not null references outlets on delete cascade,
  name text not null,
  phone text,
  size int not null check (size between 1 and 99),
  area_id uuid,
  note text not null default '',
  status text not null default 'waiting',
  source text not null default 'host',
  sample boolean not null default false,
  joined_at timestamptz not null default now(),
  order_at timestamptz not null default now(),
  not_before timestamptz,
  coming_back boolean not null default false,
  delays int not null default 0,
  passes int not null default 0,
  quote_low int,
  quote_high int,
  table_ids uuid[] not null default '{}',
  table_label text not null default '',
  notified_at timestamptz,
  hold_until timestamptz,
  on_way boolean not null default false,
  seated_at timestamptz,
  extended_to timestamptz,
  ended_at timestamptz,
  token text not null unique,
  rev int not null default 0
);
create index if not exists parties_active on parties (outlet_id) where status in ('waiting', 'notified', 'seated');
create index if not exists parties_history on parties (outlet_id, joined_at);
create index if not exists parties_phone on parties (outlet_id, phone);

-- One row per table in use. The primary key makes it impossible to give one table to two parties.
create table if not exists table_claims (
  table_id uuid primary key references dining_tables on delete restrict,
  outlet_id uuid not null references outlets on delete cascade,
  party_id uuid not null references parties on delete cascade
);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  outlet_id uuid not null references outlets on delete cascade,
  party_id uuid not null references parties on delete cascade,
  kind text not null,
  body text not null,
  params jsonb not null default '{}',
  direction text not null default 'out',
  status text not null,
  provider_id text,
  error text,
  attempts int not null default 0,
  next_try timestamptz not null default now(),
  at timestamptz not null default now()
);
create index if not exists messages_party on messages (party_id, at);
create index if not exists messages_queued on messages (next_try) where status = 'queued';
create unique index if not exists messages_provider on messages (provider_id) where provider_id is not null;

create table if not exists events (
  id bigint generated always as identity primary key,
  outlet_id uuid not null references outlets on delete cascade,
  party_id uuid references parties on delete cascade,
  actor text not null,
  action text not null,
  before jsonb,
  after_rev int,
  undone boolean not null default false,
  at timestamptz not null default now()
);
create index if not exists events_outlet on events (outlet_id, at);

create table if not exists whatsapp_tokens (
  outlet_id uuid primary key references outlets on delete cascade,
  token text not null,
  language text not null default 'en'
);

create table if not exists images (
  outlet_id uuid not null references outlets on delete cascade,
  kind text not null check (kind in ('logo', 'cover')),
  type text not null,
  data bytea not null,
  primary key (outlet_id, kind)
);

-- Row-level security: a query can only see the outlet that was set for its transaction.
do $$
declare t text;
begin
  foreach t in array array['areas', 'dining_tables', 'parties', 'table_claims', 'messages', 'events', 'whatsapp_tokens', 'images'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists tenant on %I', t);
    execute format($p$create policy tenant on %I using (
      outlet_id = nullif(current_setting('app.outlet', true), '')::uuid or current_setting('app.system', true) = 'on'
    )$p$, t);
  end loop;
end $$;
`;
