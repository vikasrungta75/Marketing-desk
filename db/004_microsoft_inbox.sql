-- The Microsoft 365 mailbox, leads that flow into it, and who looks after whom.
alter table integrations drop constraint integrations_kind_check;
alter table integrations add constraint integrations_kind_check
  check (kind in ('resend','smtp','microsoft','whatsapp','hubspot','buffer','claude','apollo','hunter','easyleadz'));

-- Every new contact is due to be written to the mailbox, whichever source added it. Empty means done.
alter table contacts
  add column lead_due_at timestamptz default now(),
  add column lead_why text not null default 'new' check (lead_why in ('new','form','whatsapp')),
  add column lead_mailed_at timestamptz,
  add column owner_id uuid references users on delete set null;
create index on contacts (company_id, lead_due_at) where lead_due_at is not null;

-- Opens the same email in Outlook.
alter table messages add column link text not null default '';
