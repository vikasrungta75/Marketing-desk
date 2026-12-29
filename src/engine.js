import { inCompany, shared } from './db.js';
import { open } from './crypto.js';
import { audienceWhere } from './audience.js';
import { askFirst, localWindow } from './world.js';
import { buildEmail, fill } from './render.js';
import { sendResend, sendSmtp, sendWhatsapp, hubspotUpsert, publishBuffer } from './providers/index.js';
import { sendMicrosoft } from './providers/microsoft.js';

export const connection = async (q, company, kind) => {
  const [r] = await q('select * from integrations where kind=$1', [kind]);
  return r && { ...r.config, ...open(r.secrets, company.id) };
};
export const log = (q, contact_id, kind, detail = '', user_id = null) =>
  q('insert into events(contact_id,kind,detail,user_id) values ($1,$2,$3,$4)', [contact_id, kind, detail, user_id]);

/* ---------- when may we send ---------- */
export function windowOpen(s, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: s.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]));
  const t = `${p.hour}:${p.minute}`;
  return s.days.includes(p.weekday) && t >= s.from && t < s.to;
}

/** Which door a message goes through, or why it can't go at all. */
export function route(step, contact, blocked, settings = {}) {
  if (step.channel === 'email') {
    if (!contact.email) return { skip: 'no email address' };
    if (blocked.email) return { skip: 'asked not to be emailed, or the address bounced' };
    const ask = contact.email_consent === 'none' && askFirst(contact, settings);
    if (ask) return { skip: `${ask} needs permission before a first email`, ask };
    return { provider: contact.email_consent === 'none' ? 'smtp' : 'resend' };
  }
  if (!contact.phone) return { skip: 'no phone number' };
  if (!contact.whatsapp_consent) return { skip: 'has not agreed to WhatsApp messages' };
  if (blocked.whatsapp) return { skip: 'asked not to be messaged on WhatsApp' };
  return { provider: 'whatsapp' };
}
/** The kinds that can really be used: Microsoft counts only after someone has signed in. */
export const connected = async q => new Set((await q(`select kind from integrations where kind<>'microsoft' or config->>'account' is not null`)).map(r => r.kind));
/** The Microsoft mailbox does the outreach when it is connected, and takes customer email too when there is no Resend. */
export const door = (provider, have) => have.has('microsoft') && (provider === 'smtp' || (provider === 'resend' && !have.has('resend'))) ? 'microsoft' : provider;
const MAILBOX = ['smtp', 'microsoft'];
const blockedFor = async (q, c) => Object.fromEntries((await q(
  `select channel from suppressions where (channel='email' and address=$1) or (channel='whatsapp' and address=$2)`, [c.email, c.phone])).map(r => [r.channel, true]));

/* ---------- starting a campaign ---------- */
export async function enrol(q, campaign) {
  const [a] = await q('select rules from audiences where id=$1', [campaign.audience_id]);
  if (!a) return 0;
  const { where, params } = audienceWhere(a.rules, 2);
  return (await q(`insert into enrollments(campaign_id, contact_id, next_at)
    select $1, c.id, now() + make_interval(days => coalesce((select delay_days from campaign_steps where campaign_id=$1 and position=1),0))
    from contacts c where ${where} and c.stage not in ('replied','meeting','lost')
      and not exists (select 1 from enrollments e join campaigns k on k.id=e.campaign_id
        where e.contact_id=c.id and e.status='active' and k.status='running' and k.mode='live')
    on conflict do nothing returning id`, [campaign.id, ...params])).length;
}

/** Before starting: who would get what, and what is missing. */
export async function readiness(q, company, campaign) {
  const steps = await q('select * from campaign_steps where campaign_id=$1 order by position', [campaign.id]);
  const stops = [], notes = [], counts = { people: 0, resend: 0, smtp: 0, whatsapp: 0, skipped: 0, ask: 0 };
  if (!steps.length) stops.push('Add at least one step.');
  for (const s of steps) {
    if (!s.body.trim()) stops.push(`Step ${s.position} has no message.`);
    if (s.channel === 'email' && !s.subject.trim()) stops.push(`Step ${s.position} has no subject line.`);
    if (s.channel === 'whatsapp' && !s.wa_template) (company.mode === 'live' ? stops : notes).push(`Step ${s.position} needs the name of a WhatsApp template approved by Meta.`);
    if (/\[[^\]]+\]/.test(s.subject + s.body)) stops.push(`Step ${s.position} still has a [placeholder] to fill in.`);
  }
  if (campaign.trigger === 'audience') {
    const [a] = campaign.audience_id ? await q('select rules from audiences where id=$1', [campaign.audience_id]) : [];
    if (!a) stops.push('Choose who this goes to.');
    else {
      const { where, params } = audienceWhere(a.rules);
      const people = await q(`select c.*, exists(select 1 from suppressions s where s.channel='email' and s.address=c.email) be,
        exists(select 1 from suppressions s where s.channel='whatsapp' and s.address=c.phone) bw from contacts c where ${where} and c.stage not in ('replied','meeting','lost')`, params);
      counts.people = people.length;
      if (!people.length) stops.push('Nobody matches this audience yet.');
      for (const ch of ['email', 'whatsapp']) if (steps.some(s => s.channel === ch)) for (const p of people) {
        const r = route({ channel: ch }, p, { email: p.be, whatsapp: p.bw }, company.settings);
        counts[r.provider || (r.ask ? 'ask' : 'skipped')]++;
      }
    }
  }
  if (company.mode === 'live') {
    const have = await connected(q);
    if (counts.resend && !have.has(door('resend', have))) stops.push('Connect Resend or a Microsoft mailbox to email customers and opted-in contacts.');
    if (counts.smtp && !have.has(door('smtp', have))) stops.push('Connect an outreach mailbox to email new prospects.');
    if (counts.whatsapp && !have.has('whatsapp')) stops.push('Connect WhatsApp Business.');
    if (!company.settings.postal_address) stops.push('Add a postal address in Settings. It goes in every email footer.');
  }
  const cap = company.settings.caps.smtp;
  if (counts.smtp > cap) notes.push(`${counts.smtp} new prospects at ${cap} a day will take about ${Math.ceil(counts.smtp / cap)} working days for the first email.`);
  if (counts.ask) notes.push(`${counts.ask} ${counts.ask === 1 ? 'person lives' : 'people live'} where a first email needs permission. They get the LinkedIn and call steps only. You can change the countries in Settings.`);
  if (counts.skipped) notes.push(`${counts.skipped} ${counts.skipped === 1 ? 'person' : 'people'} will be skipped on a channel: no address, no WhatsApp permission, or they opted out.`);
  return { ok: !stops.length, stops, notes, counts };
}

/* ---------- the worker ---------- */
export async function runCompany(company, { ignoreWindow = false, limit = 100 } = {}) {
  let n = 0;
  for (; n < limit; n++) if (!await runOne(company, ignoreWindow)) break;
  return n;
}

async function runOne(company, ignoreWindow) {
  // Step 1: in one transaction, decide and record what will happen. A crash after this can never send twice.
  const job = await inCompany(company.id, async q => {
    const [e] = await q(`select e.*, k.mode, k.name campaign_name from enrollments e join campaigns k on k.id=e.campaign_id
      where e.status='active' and e.next_at<=now() and k.status='running' and (k.mode='practice' or $1)
      order by e.next_at limit 1 for update of e skip locked`, [company.mode === 'live']);
    if (!e) return null;
    const [contact] = await q('select * from contacts where id=$1 for update', [e.contact_id]);
    const steps = await q('select * from campaign_steps where campaign_id=$1 order by position', [e.campaign_id]);
    const step = steps.find(s => s.position === e.next_position);
    const end = (status, why) => q('update enrollments set status=$2, stop_reason=$3 where id=$1', [e.id, status, why]);
    if (!step) { await end('finished'); return {}; }
    if (['replied', 'meeting', 'lost'].includes(contact.stage)) { await end('stopped', contact.stage); return {}; }
    const practice = e.mode === 'practice';
    if (!practice && !ignoreWindow && !windowOpen(localWindow(contact, company.settings.window))) {
      await q(`update enrollments set next_at=now()+interval '15 minutes' where id=$1`, [e.id]); return {}; // not working hours where they are
    }
    const next = steps.find(s => s.position > step.position);
    const advance = () => next
      ? q(`update enrollments set next_position=$2, next_at=now()+make_interval(days=>$3::int) where id=$1`, [e.id, next.position, practice ? 0 : next.delay_days])
      : end('finished');

    if (step.channel === 'linkedin' || step.channel === 'call') {
      if (!practice) await q(`insert into tasks(contact_id,campaign_id,kind,title,body) values ($1,$2,$3,$4,$5)`, [contact.id, e.campaign_id, step.channel,
        `${step.channel === 'call' ? 'Call' : 'Message on LinkedIn'}: ${[contact.first_name, contact.last_name].join(' ').trim() || contact.organisation}`, fill(step.body, contact, company)]);
      await advance(); return {};
    }
    const r = route(step, contact, await blockedFor(q, contact), company.settings);
    if (r.skip) { await log(q, contact.id, 'skipped', `${e.campaign_name}, step ${step.position}: ${r.skip}`); await advance(); return {}; }

    r.provider = door(r.provider, await connected(q));
    const mailbox = MAILBOX.includes(r.provider), doors = mailbox ? MAILBOX : [r.provider];
    const wait = async (why, minutes = 30) => { await q(`update enrollments set next_at=now()+make_interval(mins=>$2::int) where id=$1`, [e.id, minutes]); return { waiting: why }; };
    let conn;
    if (!practice) {
      conn = await connection(q, company, r.provider);
      if (!conn) return wait('not connected');
      const [{ n }] = await q(`select count(*)::int n from messages where provider=any($1::text[]) and campaign_id is not null and direction='out' and status not in ('practice','failed')
        and created_at >= date_trunc('day', now() at time zone $2) at time zone $2`, [doors, company.settings.window.timezone]);
      if (n >= company.settings.caps[mailbox ? 'smtp' : r.provider]) return wait('daily limit reached');
      // Spread mailbox emails out the way a person would send them.
      const gap = mailbox ? company.settings.mailbox_gap_minutes : 0;
      if (gap && (await q(`select 1 from messages where provider in ('smtp','microsoft') and campaign_id is not null and direction='out' and status<>'practice' and created_at > now()-make_interval(mins=>$1::int) limit 1`, [gap])).length) return wait('spacing out', gap);
    }
    const mail = step.channel === 'email'
      ? buildEmail({ company, contact, campaign: { name: e.campaign_name }, subject: step.subject, body: step.body })
      : { subject: '', main: fill(step.body, contact, company) };
    const [m] = await q(`insert into messages(contact_id,campaign_id,enrollment_id,step_id,channel,provider,subject,body,status,sent_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,case when $9='practice' then now() end) returning id`,
      [contact.id, e.campaign_id, e.id, step.id, step.channel, r.provider, mail.subject, mail.main, practice ? 'practice' : 'sending']);
    await advance();
    return practice ? {} : { send: { id: m.id, provider: r.provider, conn, contact, step, mail, enrolment: e } };
  });
  if (!job) return false;
  if (!job.send) return true;

  // Step 2: talk to the provider, then write down what it said.
  const { send: s } = job, c = company.settings;
  try {
    const mail = { ...s.mail, key: s.id, to: s.contact.email, fromName: c.sender_name || company.name, replyTo: c.reply_to };
    const pid = s.provider === 'resend' ? await sendResend(s.conn, mail)
      : s.provider === 'smtp' ? await sendSmtp(s.conn, mail)
      : s.provider === 'microsoft' ? await sendMicrosoft(company, s.conn, mail)
      : await sendWhatsapp(s.conn, { to: s.contact.phone, template: s.step.wa_template, language: c.whatsapp_language, params: waParams(s.step.body, s.contact, company) });
    await inCompany(company.id, async q => {
      await q(`update messages set status='sent', provider_id=$2, sent_at=now() where id=$1`, [s.id, pid]);
      await q(`update contacts set stage=case when stage='new' then 'contacted' else stage end, last_activity_at=now() where id=$1`, [s.contact.id]);
    });
  } catch (err) {
    await inCompany(company.id, async q => {
      if (err.connection) { // the connection is at fault, not this person: undo and wait
        await q('delete from messages where id=$1', [s.id]);
        await q(`update enrollments set status='active', next_position=$2, next_at=now()+interval '30 minutes' where id=$1`, [s.enrolment.id, s.step.position]);
        await q(`update integrations set status='error', last_error=$2, checked_at=now() where kind=$1`, [s.provider, err.message]);
      } else await q('update messages set status=$2, error=$3 where id=$1', [s.id, err.notSent ? 'failed' : 'unknown', err.message]);
    });
    if (err.connection) return false;
  }
  return true;
}
/** WhatsApp templates use numbered blanks, filled in the order the fields appear. */
export const waParams = (body, contact, company) => [...body.matchAll(/\{\{[^}]+\}\}/g)].map(m => fill(m[0], contact, company) || '-');

/* ---------- what comes back ---------- */
export async function suppress(q, channel, address, reason) {
  if (address) await q(`insert into suppressions(channel,address,reason) values ($1,$2,$3) on conflict do nothing`, [channel, address, reason]);
}
export async function messageEvent(q, provider, providerId, kind, error) {
  const [m] = await q('select m.*, c.email, c.phone from messages m join contacts c on c.id=m.contact_id where provider=$1 and provider_id=$2', [provider, providerId]);
  if (!m) return false;
  if (kind === 'delivered') await q(`update messages set delivered_at=coalesce(delivered_at,now()), status=case when status in ('sent','sending') then 'delivered' else status end where id=$1`, [m.id]);
  if (kind === 'opened') await q(`update messages set opened_at=coalesce(opened_at,now()), delivered_at=coalesce(delivered_at,now()) where id=$1`, [m.id]);
  if (kind === 'clicked') {
    await q(`update messages set clicked_at=coalesce(clicked_at,now()), opened_at=coalesce(opened_at,now()), delivered_at=coalesce(delivered_at,now()) where id=$1`, [m.id]);
    await q(`update contacts set stage='engaged', last_activity_at=now() where id=$1 and stage in ('new','contacted')`, [m.contact_id]);
    if (!m.clicked_at) await log(q, m.contact_id, 'clicked', m.subject);
  }
  if (kind === 'bounced' || kind === 'complained') { await q(`update messages set status='bounced', error=$2 where id=$1`, [m.id, error || kind]); await suppress(q, m.channel, m.channel === 'email' ? m.email : m.phone, kind); }
  if (kind === 'failed') await q(`update messages set status='failed', error=$2 where id=$1`, [m.id, error]);
  return true;
}
/** A person wrote back: stop every campaign for them in this company and put the reply in To do. */
export async function reply(q, contact, { channel, provider, providerId, subject = '', body, link = '' }) {
  const [last] = await q(`select campaign_id from messages where contact_id=$1 and direction='out' and status<>'practice' order by created_at desc limit 1`, [contact.id]);
  const fresh = await q(`insert into messages(contact_id,campaign_id,direction,channel,provider,provider_id,subject,body,status,link)
    values ($1,$2,'in',$3,$4,$5,$6,$7,'received',$8) on conflict do nothing returning id`, [contact.id, last?.campaign_id, channel, provider, providerId, subject.slice(0, 500), body.slice(0, 20000), link]);
  if (!fresh.length) return false;
  await stopFor(q, contact.id, 'replied');
  if (channel === 'whatsapp') await q(`update contacts set lead_due_at=now(), lead_why='whatsapp' where id=$1`, [contact.id]); // email replies are in the mailbox already
  await q(`update contacts set stage=case when stage in ('meeting','won') then stage else 'replied' end, last_activity_at=now() where id=$1`, [contact.id]);
  await q(`insert into tasks(contact_id,campaign_id,kind,title,body) values ($1,$2,'reply',$3,$4)`, [contact.id, last?.campaign_id,
    `Answer ${[contact.first_name, contact.last_name].join(' ').trim() || contact.organisation || contact.email}`, body.slice(0, 2000)]);
  if (/^\s*(stop|unsubscribe|remove me|opt out)\b/i.test(body)) await suppress(q, channel, channel === 'email' ? contact.email : contact.phone, 'unsubscribed');
  return true;
}
export const stopFor = (q, contactId, why) => q(`update enrollments set status='stopped', stop_reason=$2 where contact_id=$1 and status='active'`, [contactId, why]);

/** A form lead: save, make a task, start any form-triggered campaign, copy to HubSpot. */
export async function newLead(company, d) {
  const out = await inCompany(company.id, async q => {
    const [c] = await q(`insert into contacts(email,first_name,last_name,organisation,job_title,phone,fleet_size,source,utm,email_consent,whatsapp_consent,last_activity_at,lead_why)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now(),'form')
      on conflict (company_id,email) do update set last_activity_at=now(), lead_due_at=now(), lead_why='form',
        first_name=case when contacts.first_name='' then excluded.first_name else contacts.first_name end,
        organisation=case when contacts.organisation='' then excluded.organisation else contacts.organisation end,
        phone=coalesce(contacts.phone,excluded.phone), fleet_size=coalesce(contacts.fleet_size,excluded.fleet_size),
        email_consent=case when excluded.email_consent='opted_in' then 'opted_in' else contacts.email_consent end,
        whatsapp_consent=contacts.whatsapp_consent or (excluded.whatsapp_consent and (contacts.phone is null or contacts.phone=excluded.phone))
      returning *, (xmax=0) is_new`,
      [d.email, d.first_name, d.last_name || '', d.organisation, d.job_title || '', d.phone || null, d.fleet_size ?? null, d.utm.utm_source || 'website form', d.utm, d.email_ok ? 'opted_in' : 'none', !!d.whatsapp_ok]);
    await log(q, c.id, 'form', d.message || 'Asked for a demo');
    await q(`insert into tasks(contact_id,kind,title,body) values ($1,'lead',$2,$3)`, [c.id, `New lead: ${c.first_name} at ${c.organisation}`, d.message || 'Asked for a demo on the website form.']);
    if (d.email_ok) await q(`insert into enrollments(campaign_id,contact_id) select id,$1 from campaigns where trigger='form' and status='running' and mode='live' on conflict do nothing`, [c.id]);
    return { c, hub: await connection(q, company, 'hubspot') };
  });
  if (out.hub && company.mode === 'live') hubspotUpsert(out.hub, out.c).catch(e => inCompany(company.id, q => q(`update integrations set status='error', last_error=$1 where kind='hubspot'`, [e.message])).catch(console.error));
  return out.c;
}

export async function publishDue(company) {
  if (company.mode !== 'live') return;
  const conn = await inCompany(company.id, q => connection(q, company, 'buffer'));
  if (!conn) return;
  // Buffer holds the post until its time, so hand it over as soon as it is approved.
  for (;;) {
    const [p] = await inCompany(company.id, q => q(`update posts set status='handed_over' where id=(select id from posts where status='approved' and scheduled_at > now() order by scheduled_at limit 1 for update skip locked) returning *`));
    if (!p) return;
    try { const id = await publishBuffer(conn, p); await inCompany(company.id, q => q('update posts set provider_id=$2 where id=$1', [p.id, id])); }
    catch (e) { await inCompany(company.id, q => q(`update posts set status='failed', error=$2 where id=$1`, [p.id, e.message])); }
  }
}

export async function tidy(company) {
  await inCompany(company.id, async q => {
    await q(`update messages set status='unknown', error='The app stopped while sending. Not sent again, to avoid a duplicate.' where status='sending' and created_at < now() - interval '10 minutes'`);
    await q(`update campaigns k set status='finished' where status='running' and trigger='audience' and exists (select 1 from enrollments where campaign_id=k.id)
      and not exists (select 1 from enrollments where campaign_id=k.id and status='active')`);
  });
}
export const allCompanies = () => shared('select * from companies order by position');
