-- Shared tables: people and companies only. No customer data lives here.
create extension if not exists pgcrypto;

create table companies (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null check (slug ~ '^[a-z][a-z0-9-]+$'),
  name text not null,
  stage text not null default 'live' check (stage in ('live','planned')),
  mode text not null default 'practice' check (mode in ('practice','live')),
  brand jsonb not null default '{}',
  profile jsonb not null default '{}',
  settings jsonb not null default '{}',
  position int not null default 0
);
create table users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null check (email = lower(email)),
  name text not null,
  password_hash text not null,
  role text not null default 'member' check (role in ('admin','member')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table memberships (
  user_id uuid references users on delete cascade,
  company_id uuid references companies on delete cascade,
  primary key (user_id, company_id)
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null
);

-- The company the current transaction is working for. Unset means no rows at all.
create function current_company() returns uuid language sql stable as
$$ select nullif(current_setting('app.company_id', true), '')::uuid $$;

-- Company tables. Every row carries company_id, and every link between two rows
-- includes company_id, so one company's row can never point at another's.
create table contacts (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  email text check (email = lower(email)),
  phone text check (phone ~ '^\+[0-9]{8,15}$'),
  first_name text not null default '',
  last_name text not null default '',
  job_title text not null default '',
  organisation text not null default '',
  industry text not null default '',
  fleet_size int check (fleet_size >= 0),
  city text not null default '',
  country text not null default '',
  linkedin_url text not null default '',
  relationship text not null default 'prospect' check (relationship in ('customer','prospect','partner')),
  stage text not null default 'new' check (stage in ('new','contacted','engaged','replied','meeting','won','lost')),
  email_consent text not null default 'none' check (email_consent in ('opted_in','customer','none')),
  whatsapp_consent boolean not null default false,
  source text not null default 'manual',
  utm jsonb not null default '{}',
  tags text[] not null default '{}',
  notes text not null default '',
  hubspot_id text,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz,
  primary key (id),
  unique (company_id, id),
  unique (company_id, email),
  check (email is not null or phone is not null or linkedin_url <> '')
);
create index on contacts (company_id, stage);
create index on contacts (company_id, phone);

create table suppressions (
  company_id uuid not null default current_company() references companies,
  channel text not null check (channel in ('email','whatsapp')),
  address text not null,
  reason text not null check (reason in ('unsubscribed','bounced','complained','manual')),
  created_at timestamptz not null default now(),
  primary key (company_id, channel, address)
);

create table audiences (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  key text,
  name text not null,
  description text not null default '',
  rules jsonb not null default '{}',
  primary key (id), unique (company_id, id), unique (company_id, key)
);

create table templates (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  key text,
  name text not null,
  channel text not null check (channel in ('email','whatsapp','linkedin','call','social')),
  subject text not null default '',
  body text not null default '',
  updated_at timestamptz not null default now(),
  primary key (id), unique (company_id, id), unique (company_id, key)
);

create table campaigns (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  name text not null,
  goal text not null default '',
  playbook text,
  audience_id uuid,
  trigger text not null default 'audience' check (trigger in ('audience','form')),
  status text not null default 'draft' check (status in ('draft','running','paused','finished')),
  mode text check (mode in ('practice','live')),
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now(),
  launched_at timestamptz,
  primary key (id), unique (company_id, id),
  foreign key (company_id, audience_id) references audiences (company_id, id)
);
create table campaign_steps (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  campaign_id uuid not null,
  position int not null,
  channel text not null check (channel in ('email','whatsapp','linkedin','call')),
  delay_days int not null default 0 check (delay_days between 0 and 90),
  subject text not null default '',
  body text not null default '',
  wa_template text not null default '',
  primary key (id), unique (company_id, id), unique (campaign_id, position),
  foreign key (company_id, campaign_id) references campaigns (company_id, id) on delete cascade
);
create table enrollments (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  campaign_id uuid not null,
  contact_id uuid not null,
  status text not null default 'active' check (status in ('active','finished','stopped')),
  stop_reason text,
  next_position int not null default 1,
  next_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (id), unique (company_id, id), unique (campaign_id, contact_id),
  foreign key (company_id, campaign_id) references campaigns (company_id, id) on delete cascade,
  foreign key (company_id, contact_id) references contacts (company_id, id) on delete cascade
);
create index on enrollments (company_id, status, next_at);

create table messages (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  contact_id uuid not null,
  campaign_id uuid,
  enrollment_id uuid,
  step_id uuid,
  direction text not null default 'out' check (direction in ('out','in')),
  channel text not null check (channel in ('email','whatsapp')),
  provider text not null default '',
  provider_id text,
  subject text not null default '',
  body text not null default '',
  status text not null default 'sending' check (status in ('sending','practice','sent','delivered','bounced','failed','unknown','received')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz, delivered_at timestamptz, opened_at timestamptz, clicked_at timestamptz,
  primary key (id), unique (company_id, id),
  unique (enrollment_id, step_id), -- a step can only ever go out once per person
  foreign key (company_id, contact_id) references contacts (company_id, id) on delete cascade,
  foreign key (company_id, campaign_id) references campaigns (company_id, id) on delete cascade,
  foreign key (company_id, enrollment_id) references enrollments (company_id, id) on delete cascade
);
create unique index on messages (company_id, provider, provider_id) where provider_id is not null;
create index on messages (company_id, created_at);
create index on messages (company_id, contact_id);

create table tasks (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  contact_id uuid,
  campaign_id uuid,
  kind text not null check (kind in ('linkedin','call','reply','lead','other')),
  title text not null,
  body text not null default '',
  due_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references users on delete set null,
  outcome text,
  created_at timestamptz not null default now(),
  primary key (id), unique (company_id, id),
  foreign key (company_id, contact_id) references contacts (company_id, id) on delete cascade,
  foreign key (company_id, campaign_id) references campaigns (company_id, id) on delete cascade
);
create index on tasks (company_id, done_at, due_at);

create table posts (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  network text not null default 'linkedin' check (network in ('linkedin','x','instagram','facebook','youtube')),
  body text not null,
  scheduled_at timestamptz,
  status text not null default 'draft' check (status in ('draft','approved','handed_over','published','failed')),
  provider_id text,
  error text,
  created_at timestamptz not null default now(),
  primary key (id), unique (company_id, id)
);

create table events (
  id bigint generated always as identity primary key,
  company_id uuid not null default current_company() references companies,
  contact_id uuid,
  user_id uuid references users on delete set null,
  kind text not null,
  detail text not null default '',
  at timestamptz not null default now(),
  foreign key (company_id, contact_id) references contacts (company_id, id) on delete cascade
);
create index on events (company_id, contact_id, at);

create table spend (
  company_id uuid not null default current_company() references companies,
  month date not null check (extract(day from month) = 1),
  source text not null,
  amount_inr numeric(12,2) not null check (amount_inr >= 0),
  primary key (company_id, month, source)
);

create table integrations (
  company_id uuid not null default current_company() references companies,
  kind text not null check (kind in ('resend','smtp','whatsapp','hubspot','buffer','claude')),
  secrets text not null default '',      -- encrypted before it reaches the database
  config jsonb not null default '{}',
  status text not null default 'saved' check (status in ('saved','ok','error')),
  last_error text,
  checked_at timestamptz,
  cursor jsonb not null default '{}',
  primary key (company_id, kind)
);

-- Lock every company table: rows are visible and writable only for current_company().
do $$
declare t text;
begin
  foreach t in array array['contacts','suppressions','audiences','templates','campaigns','campaign_steps',
    'enrollments','messages','tasks','posts','events','spend','integrations'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy one_company on %I using (company_id = current_company()) with check (company_id = current_company())', t);
  end loop;
end $$;

-- A role with no way around those policies. If this database user may not create
-- roles, the app runs as itself, and refuses to start if that user bypasses policies.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'marketing_tenant') then
    create role marketing_tenant nologin nosuperuser nobypassrls;
  end if;
  execute format('grant marketing_tenant to %I', current_user);
  grant usage on schema public to marketing_tenant;
  grant select, insert, update, delete on contacts, suppressions, audiences, templates, campaigns,
    campaign_steps, enrollments, messages, tasks, posts, events, spend, integrations to marketing_tenant;
  grant select on companies to marketing_tenant;
  grant select (id, name) on users to marketing_tenant;
exception when insufficient_privilege then
  raise notice 'Could not create marketing_tenant; using the connection user.';
end $$;
