-- Finding new prospects: where a person came from, and what each lookup cost.
alter table contacts add column finder_id text, add column domain text not null default '';
create unique index on contacts (company_id, finder_id) where finder_id is not null;

alter table integrations drop constraint integrations_kind_check;
alter table integrations add constraint integrations_kind_check
  check (kind in ('resend','smtp','whatsapp','hubspot','buffer','claude','apollo','hunter'));

create table lookups (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null default current_company() references companies,
  provider text not null check (provider in ('apollo','hunter')),
  what text not null,
  credits numeric(8,1) not null check (credits >= 0),
  contact_id uuid,
  request_id text,
  status text not null default 'done' check (status in ('done','waiting')),
  user_id uuid references users on delete set null,
  created_at timestamptz not null default now(),
  primary key (id), unique (company_id, id),
  foreign key (company_id, contact_id) references contacts (company_id, id) on delete cascade
);
create index on lookups (company_id, provider, created_at);
create index on lookups (company_id) where status = 'waiting';
alter table lookups enable row level security;
alter table lookups force row level security;
create policy one_company on lookups using (company_id = current_company()) with check (company_id = current_company());
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'marketing_tenant') then
    grant select, insert, update, delete on lookups to marketing_tenant;
  end if;
end $$;
