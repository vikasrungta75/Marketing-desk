-- More places to find people: EasyLeadz for numbers, and referrals.
alter table integrations drop constraint integrations_kind_check;
alter table integrations add constraint integrations_kind_check
  check (kind in ('resend','smtp','whatsapp','hubspot','buffer','claude','apollo','hunter','easyleadz','microsoft'));
alter table lookups drop constraint lookups_provider_check;
alter table lookups add constraint lookups_provider_check check (provider in ('apollo','hunter','easyleadz'));
-- referrer is the name we may mention. It stays empty when the person did not agree to be named.
alter table contacts add column referred_by uuid, add column referrer text not null default '';
alter table contacts add foreign key (company_id, referred_by) references contacts (company_id, id) on delete set null (referred_by);
