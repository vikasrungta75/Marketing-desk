import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { config } from './config.js';
import { shared, inCompany } from './db.js';
import { seal, open, hashPassword, checkPassword, newToken, sha, readContact } from './crypto.js';
import { audienceWhere } from './audience.js';
import { buildEmail, badFields, fill, FIELDS } from './render.js';
import { KINDS, checks, resendSigned, whatsappSigned, sendResend, sendSmtp, hubspotPage, ProviderError } from './providers/index.js';
import { write } from './providers/writer.js';
import * as engine from './engine.js';
import { playbooks } from './seed/index.js';
import { formPage, messagePage } from './pages.js';
import { findRoutes } from './find.js';
import { inboxRoutes } from './inbox.js';
import { score, SIGNALS, categoryOf } from './leads.js';
import * as microsoft from './providers/microsoft.js';
import { ASK_FIRST } from './world.js';

class Oops extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const uuid = z.uuid();
const text = (max = 200) => z.string().trim().max(max);
const email = z.string().trim().toLowerCase().pipe(z.email());
const optEmail = z.union([z.literal('').transform(() => null), z.null(), email]);
/** Indian numbers are often typed without the country code. */
export const phone = z.preprocess(v => {
  if (v == null || v === '') return null;
  let d = String(v).replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+')) d = d.length === 10 ? `+91${d}` : d.length === 11 && d[0] === '0' ? `+91${d.slice(1)}` : `+${d}`;
  return d;
}, z.string().regex(/^\+\d{8,15}$/, 'Phone needs a country code, like +91 98765 43210').nullable());
const read = async (c, schema) => {
  const r = schema.safeParse(await c.req.json().catch(() => ({})));
  if (r.success) return r.data;
  const i = r.error.issues[0];
  throw new Oops(`${i.path.join(' ').replace(/_/g, ' ') || 'Input'}: ${i.message}`);
};
const one = (rows, what = 'That item') => { if (!rows.length) throw new Oops(`${what} was not found in this company.`, 404); return rows[0]; };
const set = (o, start = 2) => { const k = Object.keys(o).filter(k => o[k] !== undefined); return { sql: k.map((x, i) => `"${x}"=$${i + start}`).join(','), vals: k.map(x => o[x]), any: k.length > 0 }; };

const Contact = z.object({
  email: optEmail.optional(), phone: phone.optional(), first_name: text(), last_name: text(), job_title: text(), organisation: text(),
  industry: text(), fleet_size: z.coerce.number().int().min(0).max(1e6).nullable(), city: text(), country: text(), linkedin_url: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]),
  relationship: z.enum(['customer', 'prospect', 'partner']), stage: z.enum(['new', 'contacted', 'engaged', 'replied', 'meeting', 'won', 'lost']),
  email_consent: z.enum(['opted_in', 'customer', 'none']), whatsapp_consent: z.boolean(), notes: text(5000), tags: z.array(text(40)).max(20), source: text(80),
}).partial();
const Rules = z.object({
  relationship: z.array(text(20)), stage: z.array(text(20)), industry: z.array(text(80)), country: z.array(text(80)), source: z.array(text(80)), email_consent: z.array(text(20)),
  title_has: z.array(text(80)), tags: z.array(text(40)), fleet_min: z.number().int().min(0), fleet_max: z.number().int().min(0), quiet_days: z.number().int().min(1).max(3650),
}).partial().strict();
const Step = z.object({ channel: z.enum(['email', 'whatsapp', 'linkedin', 'call']), delay_days: z.number().int().min(0).max(90), subject: text(300).default(''), body: z.string().max(20000), wa_template: text(200).default('') });

const tries = new Map();
function slowDown(key, max, ms) {
  const now = Date.now(), t = (tries.get(key) || []).filter(x => now - x < ms);
  if (t.length >= max) throw new Oops('Too many tries. Wait a few minutes.', 429);
  t.push(now); tries.set(key, t);
  if (tries.size > 5000) for (const [k, v] of tries) if (now - v.at(-1) > 9e5) tries.delete(k);
}
// Behind one proxy (Render, Caddy), the last address in the header is the one the proxy saw.
const ip = c => c.req.header('x-forwarded-for')?.split(',').at(-1).trim() || 'local';

export const app = new Hono();
app.onError((e, c) => {
  if (e instanceof Oops) return c.json({ error: e.message }, e.status);
  if (e.code === '23505') return c.json({ error: 'That already exists.' }, 409);
  if (e.code === '22P02' || e.code === '23514') return c.json({ error: 'One of those values is not allowed.' }, 400);
  if (e.code === '23503') return c.json({ error: 'Something else still uses this, so it was kept.' }, 409);
  console.error(e);
  return c.json({ error: 'Something went wrong on our side. Nothing was changed.' }, 500);
});
app.use('*', async (c, next) => {
  await next();
  c.header('x-content-type-options', 'nosniff'); c.header('referrer-policy', 'strict-origin-when-cross-origin');
  if (config.prod) c.header('strict-transport-security', 'max-age=31536000');
  if (!c.req.path.startsWith('/f/')) c.header('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
});
app.get('/healthz', async c => { await shared('select 1'); return c.text('ok'); });

/* ---------- signing in ---------- */
app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET' && c.req.header('x-desk') !== '1') throw new Oops('Blocked.', 403); // other sites can't set this header
  c.header('cache-control', 'no-store');
  await next();
});
app.post('/api/login', async c => {
  const d = await read(c, z.object({ email, password: z.string().max(200) }));
  slowDown(`login:${ip(c)}`, 20, 9e5); slowDown(`login:${d.email}`, 8, 9e5);
  const [u] = await shared('select * from users where email=$1 and active', [d.email]);
  const ok = await checkPassword(d.password, u?.password_hash || `${'0'.repeat(32)}:${'0'.repeat(128)}`);
  if (!u || !ok) throw new Oops('That email and password do not match.', 401);
  const t = newToken();
  await shared(`delete from sessions where expires_at < now()`);
  await shared(`insert into sessions values ($1,$2,now()+interval '14 days')`, [sha(t), u.id]);
  setCookie(c, 'desk', t, { httpOnly: true, sameSite: 'Lax', secure: config.publicUrl.startsWith('https'), path: '/', maxAge: 14 * 86400 });
  return c.json({ ok: true });
});
app.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/login') return next();
  const t = getCookie(c, 'desk');
  const [u] = t ? await shared('select u.id,u.email,u.name,u.role from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now() and u.active', [sha(t)]) : [];
  if (!u) throw new Oops('Please sign in.', 401);
  c.set('user', u);
  await next();
});
const admin = async (c, next) => { if (c.get('user').role !== 'admin') throw new Oops('Only an admin can do this.', 403); await next(); };
app.post('/api/logout', async c => { await shared('delete from sessions where token_hash=$1', [sha(getCookie(c, 'desk'))]); deleteCookie(c, 'desk'); return c.json({ ok: true }); });
app.get('/api/me', async c => c.json({ user: c.get('user'), companies: await shared(
  'select c.slug,c.name,c.stage,c.mode,c.brand from companies c join memberships m on m.company_id=c.id where m.user_id=$1 order by c.position', [c.get('user').id]) }));
app.post('/api/password', async c => {
  const d = await read(c, z.object({ current: z.string(), next: z.string().min(12, 'Use at least 12 characters').max(200) })), id = c.get('user').id;
  const [u] = await shared('select password_hash from users where id=$1', [id]);
  if (!await checkPassword(d.current, u.password_hash)) throw new Oops('The current password is not right.');
  await shared('update users set password_hash=$2 where id=$1', [id, await hashPassword(d.next)]);
  await shared('delete from sessions where user_id=$1 and token_hash<>$2', [id, sha(getCookie(c, 'desk'))]);
  return c.json({ ok: true });
});
app.get('/api/team', admin, async c => c.json(await shared(`select u.id,u.name,u.email,u.role,u.active, coalesce(array_agg(c.slug order by c.position) filter (where c.slug is not null),'{}') companies
  from users u left join memberships m on m.user_id=u.id left join companies c on c.id=m.company_id group by u.id order by u.created_at`)));
app.post('/api/team', admin, async c => {
  const d = await read(c, z.object({ name: text().min(1), email, password: z.string().min(12, 'Use at least 12 characters').max(200), role: z.enum(['admin', 'member']), companies: z.array(text(40)).min(1, 'Pick at least one company') }));
  const [u] = await shared(`insert into users(name,email,password_hash,role) values ($1,$2,$3,$4) returning id`, [d.name, d.email, await hashPassword(d.password), d.role]);
  await shared('insert into memberships select $1,id from companies where slug=any($2)', [u.id, d.companies]);
  return c.json({ ok: true });
});
app.patch('/api/team/:id', admin, async c => {
  const id = uuid.parse(c.req.param('id'));
  const d = await read(c, z.object({ role: z.enum(['admin', 'member']), active: z.boolean(), password: z.string().min(12).max(200), companies: z.array(text(40)) }).partial());
  if (id === c.get('user').id && (d.active === false || d.role === 'member')) throw new Oops('You cannot remove your own admin access.');
  const s = set({ role: d.role, active: d.active, password_hash: d.password && await hashPassword(d.password) });
  if (s.any) await shared(`update users set ${s.sql} where id=$1`, [id, ...s.vals]);
  if (d.active === false || d.password) await shared('delete from sessions where user_id=$1', [id]);
  if (d.companies) { await shared('delete from memberships where user_id=$1', [id]); await shared('insert into memberships select $1,id from companies where slug=any($2)', [id, d.companies]); }
  return c.json({ ok: true });
});

/* ---------- THE SWITCH. Every company feature sits behind this one line of defence ---------- */
const co = new Hono();
app.use('/api/c/:slug/*', async (c, next) => {
  const [company] = await shared('select c.* from companies c join memberships m on m.company_id=c.id where c.slug=$1 and m.user_id=$2', [c.req.param('slug'), c.get('user').id]);
  if (!company) throw new Oops('You do not have access to this company.', 404);
  c.set('company', company);
  c.set('q', fn => inCompany(company.id, fn));
  await next();
});
const idOf = c => { const r = uuid.safeParse(c.req.param('id')); if (!r.success) throw new Oops('Not found.', 404); return r.data; };

co.get('/home', async c => c.json(await c.get('q')(async q => {
  const [n] = await q(`select (select count(*) from contacts)::int contacts,
    (select count(*) from contacts where created_at>now()-interval '30 days')::int new_contacts,
    (select count(*) from messages where direction='out' and status not in ('practice','failed') and created_at>now()-interval '30 days')::int sent,
    (select count(distinct contact_id) from messages where direction='in' and created_at>now()-interval '30 days')::int replies,
    (select count(*) from contacts where stage='meeting')::int meetings,
    (select count(*) from tasks where done_at is null and due_at<=now())::int todo`);
  const have = (await q('select kind,status,last_error from integrations')), usable = await engine.connected(q);
  const s = c.get('company').settings;
  return { numbers: n,
    tasks: await q(`select t.*, c.first_name,c.last_name,c.organisation from tasks t left join contacts c on c.id=t.contact_id where done_at is null and due_at<=now() order by (kind in ('reply','lead')) desc, due_at limit 5`),
    campaigns: await campaignList(q, `where k.status in ('running','paused')`),
    posts: await q(`select id,network,body,scheduled_at,status from posts where status in ('approved','handed_over') and scheduled_at>now() order by scheduled_at limit 3`),
    problems: have.filter(h => h.status === 'error'),
    setup: [
      { key: 'contacts', done: n.contacts > 0, label: 'Bring in your contacts', to: 'contacts' },
      { key: 'address', done: !!(s.postal_address && s.sender_name), label: 'Set the sender name and postal address', to: 'settings' },
      { key: 'connect', done: ['resend', 'smtp', 'microsoft', 'whatsapp'].some(x => usable.has(x)), label: 'Connect a way to send', to: 'settings/connections' },
      { key: 'campaign', done: (await q('select 1 from campaigns limit 1')).length > 0, label: 'Make your first campaign from a playbook', to: 'campaigns' },
      { key: 'live', done: c.get('company').mode === 'live', label: 'Leave practice mode', to: 'settings' },
    ] };
})));

/* ---------- contacts ---------- */
co.get('/contacts', async c => c.json(await c.get('q')(async q => {
  const { search = '', relationship, stage, audience, page = '0' } = c.req.query();
  let rules = {};
  if (audience) rules = one(await q('select rules from audiences where id=$1', [uuid.parse(audience)])).rules;
  const { where, params } = audienceWhere(rules), w = [where];
  const add = (sql, v) => { params.push(v); w.push(sql.replaceAll('?', `$${params.length}`)); };
  if (relationship) add('c.relationship=?', relationship);
  if (stage) add('c.stage=?', stage);
  if (search) add(`(c.first_name||' '||c.last_name||' '||coalesce(c.email,'')||' '||c.organisation||' '||c.job_title||' '||c.city) ilike ?`, `%${search.replace(/[\\%_]/g, '\\$&')}%`);
  const [{ n }] = await q(`select count(*)::int n from contacts c where ${w.join(' and ')}`, params);
  const rows = await q(`select c.id,c.first_name,c.last_name,c.email,c.phone,c.organisation,c.job_title,c.city,c.industry,c.fleet_size,c.relationship,c.stage,c.email_consent,c.whatsapp_consent,c.source,c.last_activity_at,
    exists(select 1 from suppressions s where s.channel='email' and s.address=c.email) opted_out
    from contacts c where ${w.join(' and ')} order by c.last_activity_at desc nulls last, c.created_at desc, c.id limit 50 offset ${Math.max(0, parseInt(page) || 0) * 50}`, params);
  return { total: n, rows };
})));
co.post('/contacts', async c => {
  const d = await read(c, Contact);
  if (!d.email && !d.phone && !d.linkedin_url) throw new Oops('Add an email, a phone number or a LinkedIn link.');
  const s = Object.entries(d).filter(([, v]) => v !== undefined);
  return c.json(await c.get('q')(async q => {
    const [r] = await q(`insert into contacts(${s.map(([k]) => `"${k}"`)}) values (${s.map((_, i) => `$${i + 1}`)}) returning id`, s.map(([, v]) => v));
    await engine.log(q, r.id, 'added', '', c.get('user').id);
    return r;
  }));
});
const Import = z.object({ rows: z.array(z.record(z.string(), z.any())).min(1).max(5000), relationship: z.enum(['customer', 'prospect', 'partner']), email_consent: z.enum(['opted_in', 'customer', 'none']), source: text(80) });
co.post('/contacts/import', async c => {
  const d = await read(c, Import), bad = [];
  return c.json(await c.get('q')(async q => {
    let added = 0, updated = 0;
    for (const [i, raw] of d.rows.entries()) {
      const r = Contact.pick({ email: true, phone: true, first_name: true, last_name: true, job_title: true, organisation: true, industry: true, fleet_size: true, city: true, country: true, linkedin_url: true })
        .safeParse(Object.fromEntries(Object.entries(raw).filter(([k, v]) => v !== '' && v != null && k)));
      if (!r.success || !(r.data.email || r.data.phone || r.data.linkedin_url)) { bad.push({ row: i + 2, why: r.success ? 'no email, phone or LinkedIn' : `${r.error.issues[0].path[0]}: ${r.error.issues[0].message}` }); continue; }
      if ((await upsert(q, { ...r.data, relationship: d.relationship, email_consent: d.email_consent, source: d.source })).added) added++; else updated++;
    }
    return { added, updated, bad: bad.slice(0, 50), bad_total: bad.length };
  }));
});
/** Outside data fills gaps only. It never overwrites what the team typed, and never re-subscribes anyone. */
async function upsert(q, d) {
  const LINK = v => `lower(regexp_replace(${v}, '^https?://(www\\.|[a-z]{2}\\.)?|/+$', '', 'g'))`;
  let [x] = d.hubspot_id ? await q('select id from contacts where hubspot_id=$1', [d.hubspot_id]) : [];
  if (!x && d.email) [x] = await q('select id from contacts where email=$1', [d.email]);
  if (!x && d.finder_id) [x] = await q('select id from contacts where finder_id=$1', [d.finder_id]);
  if (!x && d.linkedin_url) [x] = await q(`select id, true by_link from contacts where linkedin_url<>'' and ${LINK('linkedin_url')}=${LINK('$1::text')} order by created_at limit 1`, [d.linkedin_url]);
  if (!x && !d.email && d.phone) [x] = await q('select id from contacts where phone=$1 limit 1', [d.phone]);
  const e = Object.entries(d).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!x) { [x] = await q(`insert into contacts(${e.map(([k]) => `"${k}"`)}) values (${e.map((_, i) => `$${i + 1}`)}) returning id`, e.map(([, v]) => v)); return { id: x.id, added: true }; }
  const gaps = e.filter(([k]) => ['phone', 'first_name', 'last_name', 'job_title', 'organisation', 'industry', 'city', 'country', 'linkedin_url', 'fleet_size', 'hubspot_id', 'finder_id', 'domain'].includes(k));
  if (gaps.length) await q(`update contacts set ${gaps.map(([k], i) => ['phone', 'fleet_size', 'hubspot_id', 'finder_id'].includes(k) ? `"${k}"=coalesce("${k}",$${i + 2})` : `"${k}"=case when "${k}"='' then $${i + 2} else "${k}" end`)} where id=$1`, [x.id, ...gaps.map(([, v]) => v)]);
  if (d.relationship === 'customer') await q(`update contacts set relationship='customer', email_consent=case when email_consent='none' then 'customer' else email_consent end where id=$1`, [x.id]);
  else if (d.email_consent === 'opted_in') await q(`update contacts set email_consent='opted_in' where id=$1`, [x.id]);
  if (x.by_link && d.email) await q('update contacts set email=$2 where id=$1 and email is null', [x.id, d.email]); // no contact has this email: looked up above
  return { id: x.id, added: false };
}
co.get('/contacts/:id', async c => c.json(await c.get('q')(async q => {
  const id = idOf(c), contact = one(await q('select * from contacts where id=$1', [id]), 'That contact');
  return { contact, phone_waiting: (await q(`select 1 from lookups where contact_id=$1 and status='waiting'`, [id])).length > 0,
    opted_out: (await q('select channel,reason from suppressions where address=any($1::text[])', [[contact.email, contact.phone].filter(Boolean)])),
    history: await q(`select * from (
      select m.created_at at, case when direction='in' then 'reply' else m.status end kind, m.channel, m.subject title, m.body detail, k.name campaign from messages m left join campaigns k on k.id=m.campaign_id where contact_id=$1
      union all select e.at, e.kind, '', '', e.detail, u.name from events e left join users u on u.id=e.user_id where contact_id=$1
      union all select t.done_at, 'done', t.kind, t.title, coalesce(t.outcome,''), u.name from tasks t left join users u on u.id=t.done_by where contact_id=$1 and done_at is not null) h order by at desc limit 100`, [id]) };
})));
co.patch('/contacts/:id', async c => {
  const id = idOf(c), d = await read(c, Contact);
  return c.json(await c.get('q')(async q => {
    const old = one(await q('select * from contacts where id=$1 for update', [id]), 'That contact'), s = set(d);
    if (s.any) await q(`update contacts set ${s.sql} where id=$1`, [id, ...s.vals]);
    if (d.stage && d.stage !== old.stage) {
      await engine.log(q, id, 'stage', `${old.stage} to ${d.stage}`, c.get('user').id);
      if (['replied', 'meeting', 'won', 'lost'].includes(d.stage)) await engine.stopFor(q, id, d.stage);
    }
    return { ok: true };
  }));
});
co.delete('/contacts/:id', async c => c.json(await c.get('q')(async q => {
  const x = one(await q('delete from contacts where id=$1 returning email,phone', [idOf(c)]), 'That contact');
  // Remember only that this address must not be contacted, so a later import can't bring it back into campaigns.
  await engine.suppress(q, 'email', x.email, 'manual'); await engine.suppress(q, 'whatsapp', x.phone, 'manual');
  return { ok: true };
})));
co.post('/contacts/:id/note', async c => { const d = await read(c, z.object({ note: text(5000).min(1) })); await c.get('q')(async q => { one(await q('select 1 from contacts where id=$1', [idOf(c)])); await engine.log(q, idOf(c), 'note', d.note, c.get('user').id); }); return c.json({ ok: true }); });
co.post('/contacts/:id/opt-out', async c => {
  const d = await read(c, z.object({ channel: z.enum(['email', 'whatsapp']) }));
  await c.get('q')(async q => { const x = one(await q('select email,phone from contacts where id=$1', [idOf(c)])); await engine.suppress(q, d.channel, d.channel === 'email' ? x.email : x.phone, 'manual'); });
  return c.json({ ok: true });
});
co.post('/hubspot/sync', async c => {
  const company = c.get('company');
  const { conn, cursor } = await c.get('q')(async q => ({ conn: await engine.connection(q, company, 'hubspot'), cursor: (await q(`select cursor from integrations where kind='hubspot'`))[0]?.cursor }));
  if (!conn) throw new Oops('Connect HubSpot in Settings first.');
  let after = cursor?.after, added = 0, updated = 0, skipped = 0, pages = 0;
  do {
    const page = await hubspotPage(conn, after).catch(e => { throw new Oops(e.message); });
    await c.get('q')(async q => {
      for (const { id, properties: p } of page.rows) {
        const e = email.safeParse(p.email || ''), ph = phone.safeParse(p.mobilephone || p.phone || '');
        const linkedin = z.url({ protocol: /^https?$/ }).safeParse(p.hs_linkedin_url);
        if (!e.success && !(ph.success && ph.data)) { skipped++; continue; }
        const customer = p.lifecyclestage === 'customer' || p.lifecyclestage === 'evangelist';
        const { added: isNew } = await upsert(q, { hubspot_id: id, email: e.data, phone: ph.data, first_name: p.firstname, last_name: p.lastname, job_title: p.jobtitle, organisation: p.company, industry: p.industry, city: p.city, country: p.country,
          linkedin_url: linkedin.data, relationship: customer ? 'customer' : 'prospect', email_consent: customer ? 'customer' : 'none', source: 'HubSpot' });
        isNew ? added++ : updated++;
        if (p.hs_email_optout === 'true') await engine.suppress(q, 'email', e.data, 'unsubscribed');
      }
      after = page.after || null;
      await q(`update integrations set cursor=$1, status='ok', last_error=null, checked_at=now() where kind='hubspot'`, [{ after }]);
    });
  } while (after && ++pages < 20);
  return c.json({ added, updated, skipped, more: !!after });
});

inboxRoutes(co, { read, Oops, idOf, one, text, slowDown });
findRoutes(co, { read, Oops, upsert, phone, idOf, one, text });

/* ---------- audiences ---------- */
co.get('/audiences', async c => c.json(await c.get('q')(async q => {
  const rows = await q('select * from audiences order by (key is null), name');
  for (const a of rows) { const { where, params } = audienceWhere(a.rules); a.count = (await q(`select count(*)::int n from contacts c where ${where}`, params))[0].n; }
  return { rows, options: (await q(`select (select array_agg(distinct industry order by industry) from contacts where industry<>'') industry, (select array_agg(distinct source order by source) from contacts) source, (select array_agg(distinct country order by country) from contacts where country<>'') country`))[0] };
})));
const Audience = z.object({ name: text(120).min(1), description: text(400).default(''), rules: Rules });
co.post('/audiences', async c => { const d = await read(c, Audience); return c.json(await c.get('q')(q => q('insert into audiences(name,description,rules) values ($1,$2,$3) returning id', [d.name, d.description, d.rules]).then(one))); });
co.put('/audiences/:id', async c => { const d = await read(c, Audience); return c.json(await c.get('q')(q => q('update audiences set name=$2,description=$3,rules=$4 where id=$1 returning id', [idOf(c), d.name, d.description, d.rules]).then(one))); });
co.delete('/audiences/:id', async c => c.json(await c.get('q')(q => q('delete from audiences where id=$1 returning id', [idOf(c)]).then(one))));

/* ---------- campaigns ---------- */
const campaignList = (q, where = '', params = []) => q(`select k.*, a.name audience, (select count(*) from campaign_steps where campaign_id=k.id)::int steps,
  (select array_agg(distinct channel) from campaign_steps where campaign_id=k.id) channels, e.*, m.*
  from campaigns k left join audiences a on a.id=k.audience_id
  left join lateral (select count(*)::int people, count(*) filter (where status='active')::int active, count(*) filter (where stop_reason='replied')::int stopped_replied from enrollments where campaign_id=k.id) e on true
  left join lateral (select count(*) filter (where direction='out' and status not in ('failed'))::int sent, count(*) filter (where delivered_at is not null)::int delivered, count(*) filter (where opened_at is not null)::int opened,
    count(*) filter (where clicked_at is not null)::int clicked, count(distinct contact_id) filter (where direction='in')::int replied, count(*) filter (where status in ('bounced','failed','unknown'))::int problems from messages where campaign_id=k.id) m on true
  ${where} order by (k.status='running') desc, k.created_at desc`, params);
co.get('/playbooks', c => c.json(playbooks(c.get('company').slug)));
co.get('/campaigns', async c => c.json(await c.get('q')(q => campaignList(q))));
co.post('/campaigns', async c => {
  const d = await read(c, z.object({ playbook: text(60).optional(), name: text(120).optional(), audience_id: uuid.optional() }));
  const p = d.playbook && playbooks(c.get('company').slug).find(p => p.key === d.playbook);
  return c.json(await c.get('q')(async q => {
    const [a] = d.audience_id ? [one(await q('select id from audiences where id=$1', [d.audience_id]), 'That audience')] : p?.audience ? await q('select id from audiences where key=$1', [p.audience]) : [];
    const [k] = await q('insert into campaigns(name,goal,playbook,audience_id,trigger,created_by) values ($1,$2,$3,$4,$5,$6) returning id', [d.name || p?.name || 'New campaign', p?.goal || '', p?.key || null, a?.id || null, p?.trigger || 'audience', c.get('user').id]);
    await saveSteps(q, k.id, p?.steps || [{ channel: 'email', delay_days: 0, subject: '', body: '' }]);
    return k;
  }));
});
async function saveSteps(q, id, steps) {
  await q('delete from campaign_steps where campaign_id=$1', [id]);
  for (const [i, s] of steps.entries()) await q('insert into campaign_steps(campaign_id,position,channel,delay_days,subject,body,wa_template) values ($1,$2,$3,$4,$5,$6,$7)', [id, i + 1, s.channel, s.delay_days, s.subject || '', s.body, s.wa_template || '']);
}
co.get('/campaigns/:id', async c => c.json(await c.get('q')(async q => {
  const id = idOf(c), k = one(await campaignList(q, 'where k.id=$1', [id]), 'That campaign');
  k.step_list = await q(`select s.*, (select count(*) from messages m where m.step_id=s.id and m.status<>'failed')::int sent, (select count(*) from messages m where m.step_id=s.id and m.clicked_at is not null)::int clicked from campaign_steps s where campaign_id=$1 order by position`, [id]);
  k.ready = await engine.readiness(q, c.get('company'), k);
  k.recent = await q(`select m.id,m.channel,m.status,m.subject,m.body,m.error,m.created_at,m.opened_at,m.clicked_at,m.direction,c.id contact_id,c.first_name,c.last_name,c.organisation from messages m join contacts c on c.id=m.contact_id where campaign_id=$1 order by m.created_at desc limit 30`, [id]);
  const [sample] = k.audience_id ? await (async () => { const { where, params } = audienceWhere(one(await q('select rules from audiences where id=$1', [k.audience_id])).rules); return q(`select c.* from contacts c where ${where} order by (c.first_name='') limit 1`, params); })() : [];
  k.sample = sample ? Object.fromEntries(FIELDS.map(f => [f, fill(`{{${f}}}`, sample, c.get('company'))])) : null;
  return k;
})));
co.put('/campaigns/:id', async c => {
  const d = await read(c, z.object({ name: text(120).min(1), goal: text(300), audience_id: uuid.nullable(), trigger: z.enum(['audience', 'form']), steps: z.array(Step).min(1).max(10) }));
  for (const [i, s] of d.steps.entries()) { const b = badFields(s.subject + s.body); if (b.length) throw new Oops(`Step ${i + 1} uses {{${b[0]}}}, which is not a field. Use: ${FIELDS.join(', ')}.`); }
  return c.json(await c.get('q')(async q => {
    const k = one(await q('select status from campaigns where id=$1 for update', [idOf(c)]), 'That campaign');
    if (k.status !== 'draft') throw new Oops('This campaign has started. Copy it to make changes.');
    await q('update campaigns set name=$2,goal=$3,audience_id=$4,trigger=$5 where id=$1', [idOf(c), d.name, d.goal, d.audience_id, d.trigger]);
    await saveSteps(q, idOf(c), d.steps);
    return { ok: true };
  }));
});
co.post('/campaigns/:id/copy', async c => c.json(await c.get('q')(async q => {
  const k = one(await q('select * from campaigns where id=$1', [idOf(c)]), 'That campaign');
  const [n] = await q('insert into campaigns(name,goal,playbook,audience_id,trigger,created_by) values ($1,$2,$3,$4,$5,$6) returning id', [`${k.name} (copy)`.slice(0, 120), k.goal, k.playbook, k.audience_id, k.trigger, c.get('user').id]);
  await saveSteps(q, n.id, await q('select * from campaign_steps where campaign_id=$1 order by position', [k.id]));
  return n;
})));
co.post('/campaigns/:id/start', async c => {
  const company = c.get('company');
  const out = await c.get('q')(async q => {
    const k = one(await q('select * from campaigns where id=$1 for update', [idOf(c)]), 'That campaign');
    if (k.status !== 'draft' && k.mode !== 'practice') throw new Oops('This campaign has already started.');
    if (company.mode === 'live' && company.stage === 'planned') throw new Oops(`${company.name} has not launched yet. Mark it as launched in Settings first.`);
    const r = await engine.readiness(q, company, k);
    if (!r.ok) throw new Oops(r.stops[0]);
    await q('delete from messages where campaign_id=$1 and status=\'practice\'', [k.id]); // clear an earlier practice run
    await q('delete from enrollments where campaign_id=$1', [k.id]);
    await q(`update campaigns set status='running', mode=$2, launched_at=now() where id=$1`, [k.id, company.mode]);
    return { mode: company.mode, people: k.trigger === 'form' ? 0 : await engine.enrol(q, k) };
  });
  if (out.mode === 'practice') { await engine.runCompany(company, { limit: 5000 }); await engine.tidy(company); }
  return c.json(out);
});
for (const [verb, from, to] of [['pause', 'running', 'paused'], ['resume', 'paused', 'running']])
  co.post(`/campaigns/:id/${verb}`, async c => c.json(await c.get('q')(q => q('update campaigns set status=$3 where id=$1 and status=$2 returning id', [idOf(c), from, to]).then(r => one(r, 'A campaign in that state')))));
co.post('/campaigns/:id/top-up', async c => c.json(await c.get('q')(async q => {
  const k = one(await q(`select * from campaigns where id=$1 and status in ('running','finished') and mode='live' and trigger='audience'`, [idOf(c)]), 'A started campaign');
  const people = await engine.enrol(q, k); if (people) await q(`update campaigns set status='running' where id=$1`, [k.id]);
  return { people };
})));
co.delete('/campaigns/:id', async c => c.json(await c.get('q')(q => q(`delete from campaigns where id=$1 and (status='draft' or mode='practice') returning id`, [idOf(c)]).then(r => one(r, 'A draft or practice campaign')))));
co.post('/campaigns/:id/test', async c => {
  const d = await read(c, z.object({ step: z.number().int().min(1) })), company = c.get('company'), u = c.get('user');
  const { s, conn, kind } = await c.get('q')(async q => {
    const s = one(await q(`select * from campaign_steps where campaign_id=$1 and position=$2 and channel='email'`, [idOf(c), d.step]), 'An email step');
    const have = await engine.connected(q), kind = ['resend', 'microsoft', 'smtp'].find(x => have.has(x));
    if (kind) return { s, conn: await engine.connection(q, company, kind), kind };
    throw new Oops('Connect Resend or a mailbox to send yourself a test.');
  });
  slowDown(`test:${u.id}`, 20, 36e5);
  const m = buildEmail({ company, contact: { id: '00000000-0000-0000-0000-000000000000', first_name: u.name.split(' ')[0], organisation: 'Test company' }, campaign: { name: 'test' }, subject: `[Test] ${s.subject}`, body: s.body });
  const mail = { ...m, key: newToken(), to: u.email, fromName: company.settings.sender_name || company.name, replyTo: company.settings.reply_to };
  await (kind === 'microsoft' ? microsoft.sendMicrosoft(company, conn, mail) : (kind === 'resend' ? sendResend : sendSmtp)(conn, mail)).catch(e => { throw new Oops(e.message); });
  return c.json({ to: u.email });
});

/* ---------- content ---------- */
co.get('/templates', async c => c.json(await c.get('q')(q => q('select * from templates order by (key is null) desc, name'))));
const Template = z.object({ name: text(120).min(1), channel: z.enum(['email', 'whatsapp', 'linkedin', 'call', 'social']), subject: text(300).default(''), body: z.string().min(1, 'Write something first').max(20000) });
co.post('/templates', async c => { const d = await read(c, Template); return c.json(await c.get('q')(q => q('insert into templates(name,channel,subject,body) values ($1,$2,$3,$4) returning id', [d.name, d.channel, d.subject, d.body]).then(one))); });
co.put('/templates/:id', async c => { const d = await read(c, Template); return c.json(await c.get('q')(q => q('update templates set name=$2,channel=$3,subject=$4,body=$5,updated_at=now() where id=$1 returning id', [idOf(c), d.name, d.channel, d.subject, d.body]).then(one))); });
co.delete('/templates/:id', async c => c.json(await c.get('q')(q => q('delete from templates where id=$1 returning id', [idOf(c)]).then(one))));
co.post('/write', async c => {
  const d = await read(c, z.object({ channel: z.enum(['email', 'whatsapp', 'linkedin', 'call', 'social']), audience: text(300).default(''), brief: text(2000).min(5, 'Say in a sentence what it should do'), current: z.string().max(20000).default('') }));
  const conn = await c.get('q')(q => engine.connection(q, c.get('company'), 'claude'));
  if (!conn && !process.env.ANTHROPIC_API_KEY) throw new Oops('Connect Claude in Settings to draft with AI. The playbooks and templates work without it.');
  slowDown(`write:${c.get('user').id}`, 60, 36e5);
  return c.json(await write({ apiKey: conn?.api_key, company: c.get('company'), ...d }).catch(e => { console.error('writer:', e.message); throw new Oops(e.status === 401 ? 'The Claude key was refused. Check it in Settings.' : e.status ? 'Claude is not available right now. Try again in a minute.' : e.message, 502); }));
});
co.get('/posts', async c => c.json(await c.get('q')(q => q('select * from posts order by scheduled_at nulls last, created_at'))));
const Post = z.object({ network: z.enum(['linkedin', 'x', 'instagram', 'facebook', 'youtube']), body: z.string().trim().min(1, 'Write something first').max(3000), scheduled_at: z.iso.datetime({ offset: true }).nullable(), status: z.enum(['draft', 'approved', 'published']) })
  .refine(p => p.status !== 'approved' || p.scheduled_at, { message: 'pick a date and time first', path: ['schedule'] });
co.post('/posts', async c => { const d = await read(c, Post); return c.json(await c.get('q')(q => q('insert into posts(network,body,scheduled_at,status) values ($1,$2,$3,$4) returning id', [d.network, d.body, d.scheduled_at, d.status]).then(one))); });
co.put('/posts/:id', async c => { const d = await read(c, Post); return c.json(await c.get('q')(q => q(`update posts set network=$2,body=$3,scheduled_at=$4,status=$5,error=null where id=$1 and (status<>'handed_over' or $5='published') returning id`, [idOf(c), d.network, d.body, d.scheduled_at, d.status]).then(r => one(r, 'An editable post (Buffer already has this one)')))); });
co.delete('/posts/:id', async c => c.json(await c.get('q')(q => q(`delete from posts where id=$1 and status<>'handed_over' returning id`, [idOf(c)]).then(r => one(r, 'An editable post (Buffer already has this one)')))));

/* ---------- to do ---------- */
co.get('/tasks', async c => c.json(await c.get('q')(async q => (await q(`select t.*, c.first_name,c.last_name,c.organisation,c.job_title,c.phone,c.email,c.linkedin_url,c.stage,c.industry,c.fleet_size,c.source, ${SIGNALS}, k.name campaign from tasks t left join contacts c on c.id=t.contact_id left join campaigns k on k.id=t.campaign_id
  where done_at is null order by (kind in ('reply','lead')) desc, due_at limit 200`)).map(t => t.contact_id ? { ...t, ...score(t, c.get('company').slug) } : t)
  .sort((a, b) => ['reply', 'lead'].includes(b.kind) - ['reply', 'lead'].includes(a.kind) || (['reply', 'lead'].includes(a.kind) ? b.score - a.score : 0)))));
co.post('/tasks', async c => { const d = await read(c, z.object({ title: text(200).min(1), contact_id: uuid.nullable().default(null), due_at: z.iso.datetime({ offset: true }).optional(), kind: z.enum(['call', 'linkedin', 'other']).default('other') })); return c.json(await c.get('q')(q => q('insert into tasks(title,contact_id,due_at,kind) values ($1,$2,coalesce($3,now()),$4) returning id', [d.title, d.contact_id, d.due_at || null, d.kind]).then(one))); });
co.post('/tasks/:id/done', async c => {
  const d = await read(c, z.object({ outcome: z.enum(['done', 'no_answer', 'replied', 'meeting', 'lost']), note: text(5000).default('') }));
  return c.json(await c.get('q')(async q => {
    const t = one(await q('update tasks set done_at=now(), done_by=$2, outcome=$3 where id=$1 and done_at is null returning *', [idOf(c), c.get('user').id, d.outcome]), 'An open task');
    if (t.contact_id) {
      if (d.note) await engine.log(q, t.contact_id, 'note', d.note, c.get('user').id);
      if (['replied', 'meeting', 'lost'].includes(d.outcome)) { await q('update contacts set stage=$2 where id=$1', [t.contact_id, d.outcome]); await engine.stopFor(q, t.contact_id, d.outcome); }
      await q(`update contacts set last_activity_at=now(), stage=case when stage='new' then 'contacted' else stage end where id=$1`, [t.contact_id]);
      if (d.outcome === 'no_answer') await q(`insert into tasks(contact_id,campaign_id,kind,title,body,due_at) values ($1,$2,$3,$4,$5,now()+interval '2 days')`, [t.contact_id, t.campaign_id, t.kind, t.title, t.body]);
    }
    return { ok: true };
  }));
});

/* ---------- results ---------- */
co.get('/results', async c => c.json(await c.get('q')(async q => {
  const days = [30, 90, 365].includes(Number(c.req.query('days'))) ? Number(c.req.query('days')) : 90;
  return { days,
    funnel: (await q(`select count(distinct contact_id) filter (where direction='out')::int reached, count(distinct contact_id) filter (where clicked_at is not null)::int clicked,
      count(distinct contact_id) filter (where direction='in')::int replied,
      count(distinct m.contact_id) filter (where c.stage in ('meeting','won'))::int meetings, count(distinct m.contact_id) filter (where c.stage='won')::int won
      from messages m join contacts c on c.id=m.contact_id where m.status not in ('practice','failed') and m.created_at>now()-make_interval(days=>$1::int)`, [days]))[0],
    health: (await q(`select count(*)::int sent, count(*) filter (where status='bounced' and coalesce(error,'')<>'complained')::int bounced, count(*) filter (where error='complained')::int complained from messages where direction='out' and channel='email' and status not in ('practice','failed') and created_at>now()-make_interval(days=>$1::int)`, [days]))[0],
    opt_outs: (await q(`select count(*)::int n from suppressions where reason='unsubscribed' and created_at>now()-make_interval(days=>$1::int)`, [days]))[0].n,
    weeks: await q(`select to_char(w,'YYYY-MM-DD') week, (select count(*) from messages where direction='out' and status not in ('practice','failed') and date_trunc('week',created_at)=w)::int sent,
      (select count(distinct contact_id) from messages where direction='in' and date_trunc('week',created_at)=w)::int replies from generate_series(date_trunc('week',now()-interval '11 weeks'),date_trunc('week',now()),interval '1 week') w`),
    campaigns: (await campaignList(q, `where k.mode='live' and k.launched_at>now()-make_interval(days=>$1::int)`, [days])),
    sources: await q(`with l as (select source, count(*)::int leads, count(*) filter (where stage in ('replied','meeting','won'))::int replied, count(*) filter (where stage in ('meeting','won'))::int meetings from contacts where created_at>now()-make_interval(days=>$1::int) group by 1),
      s as (select source, sum(amount_inr)::float spend from spend where month>=date_trunc('month',now()-make_interval(days=>$1::int)) group by 1)
      select coalesce(l.source,s.source) source, coalesce(leads,0) leads, coalesce(replied,0) replied, coalesce(meetings,0) meetings, spend from l full join s using (source) order by meetings desc, leads desc limit 20`, [days]) };
})));
co.put('/spend', async c => { const d = await read(c, z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), source: text(80).min(1), amount_inr: z.number().min(0).max(1e9) })); await c.get('q')(q => q(`insert into spend(month,source,amount_inr) values ($1,$2,$3) on conflict (company_id,month,source) do update set amount_inr=excluded.amount_inr`, [`${d.month}-01`, d.source, d.amount_inr])); return c.json({ ok: true }); });

/* ---------- settings ---------- */
co.get('/settings', async c => { const { slug, name, stage, mode, brand, profile, settings } = c.get('company'); return c.json({ slug, name, stage, mode, brand, profile, settings: { ask_first: ASK_FIRST, ...settings }, form_url: `${config.publicUrl}/f/${slug}` }); });
const Settings = z.object({
  profile: z.object({ legal_name: text(), website: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]), demo_url: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]), tagline: text(300), about: text(3000), buyers: text(1000), voice: text(1000),
    products: z.array(z.object({ name: text(120), what: text(500) })).max(30), proof: z.array(text(500)).max(30) }),
  settings: z.object({ sender_name: text(80), reply_to: z.union([z.literal(''), email]), postal_address: text(300), whatsapp_language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/), mailbox_gap_minutes: z.number().int().min(0).max(120),
    window: z.object({ timezone: z.string().refine(t => { try { new Intl.DateTimeFormat('en', { timeZone: t }); return true; } catch { return false; } }, 'unknown time zone'), days: z.array(z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])).min(1), from: z.string().regex(/^\d\d:\d\d$/), to: z.string().regex(/^\d\d:\d\d$/) }),
    ask_first: z.array(text(60).min(1)).max(100).optional(),
    caps: z.object({ smtp: z.number().int().min(1).max(500), resend: z.number().int().min(1).max(100000), whatsapp: z.number().int().min(1).max(100000) }) }),
  brand: z.object({ shell: z.string().regex(/^#[0-9a-fA-F]{6}$/), accent: z.string().regex(/^#[0-9a-fA-F]{6}$/), mark: z.string().regex(/^#[0-9a-fA-F]{6}$/), logo: z.string().regex(/^(|\/brand\/[\w-]+\.(png|svg|jpg))$/) }),
}).partial();
co.put('/settings', async c => { const d = await read(c, Settings), s = set(d); if (s.any) await shared(`update companies set ${s.sql} where id=$1`, [c.get('company').id, ...s.vals]); return c.json({ ok: true }); });
co.post('/mode', admin, async c => {
  const d = await read(c, z.object({ mode: z.enum(['practice', 'live']).optional(), stage: z.enum(['live', 'planned']).optional() })), k = c.get('company');
  if (d.mode === 'live') {
    if ((d.stage || k.stage) === 'planned') throw new Oops(`Mark ${k.name} as launched first.`);
    if (config.local) throw new Oops('This copy runs on your computer, so opt-out links and replies from outside cannot reach it. Put the tool online before you send to real people.');
    if (!k.settings.postal_address || !k.settings.sender_name) throw new Oops('Set the sender name and postal address first.');
    const have = await c.get('q')(engine.connected);
    if (!['resend', 'smtp', 'microsoft', 'whatsapp'].some(x => have.has(x))) throw new Oops('Connect a way to send first: Resend, a mailbox or WhatsApp.');
  }
  const s = set(d); if (s.any) await shared(`update companies set ${s.sql} where id=$1`, [k.id, ...s.vals]);
  return c.json({ ok: true });
});
co.get('/connections', async c => c.json(await c.get('q')(async q => {
  const have = Object.fromEntries((await q('select * from integrations')).map(r => [r.kind, r])), k = c.get('company');
  return Object.entries(KINDS).map(([kind, d]) => ({ kind, ...d, connected: !!have[kind], status: have[kind]?.status, last_error: have[kind]?.last_error, config: have[kind]?.config || {},
    saved: have[kind] ? Object.keys(open(have[kind].secrets, k.id)) : [], hook: ['resend', 'whatsapp'].includes(kind) ? `${config.publicUrl}/hooks/${k.slug}/${kind}` : null,
    ...(kind === 'microsoft' && { redirect: microsoft.redirectToRegister(), desktop: config.local, category: categoryOf(k) }) }));
})));
const kindOf = c => { const k = c.req.param('kind'); if (!Object.hasOwn(KINDS, k)) throw new Oops('Unknown connection.', 404); return k; };
co.put('/connections/:kind', admin, async c => {
  const kind = kindOf(c), d = await read(c, z.record(z.string(), z.string().trim().max(2000))), id = c.get('company').id;
  return c.json(await c.get('q')(async q => {
    const [old] = await q('select * from integrations where kind=$1', [kind]);
    const secrets = old ? open(old.secrets, id) : {}, conf = {};
    for (const [k, label, type, optional, choices] of KINDS[kind].fields) {
      if (type === 'secret') { if (d[k]) secrets[k] = d[k]; if (!secrets[k] && !optional) throw new Oops(`${label} is needed.`); }
      else if (type === 'choice') conf[k] = Object.hasOwn(choices, d[k]) ? d[k] : Object.keys(choices)[0];
      else { conf[k] = d[k] || ''; if (!conf[k] && !optional) throw new Oops(`${label} is needed.`); }
    }
    if (conf.monthly_limit && !/^\d{1,6}$/.test(conf.monthly_limit)) throw new Oops('The monthly limit must be a whole number.');
    if (conf.from && !email.safeParse(conf.from).success) throw new Oops('From address must be an email address.');
    if (kind === 'microsoft') {
      if (![conf.tenant, conf.client_id].every(x => /^[\w.-]{3,100}$/.test(x))) throw new Oops('The directory and application IDs are letters, numbers and dashes. Copy them from the app\'s Overview page.');
      conf.mailbox = conf.mailbox.toLowerCase();
      if (conf.mailbox && !email.safeParse(conf.mailbox).success) throw new Oops('The shared mailbox must be an email address.');
      if (conf.leads_to && !conf.leads_to.split(/[,;\s]+/).filter(Boolean).every(x => email.safeParse(x).success)) throw new Oops('Check the addresses for new leads.');
      const same = old && ['tenant', 'client_id', 'mailbox'].every(x => (old.config[x] || '') === conf[x]);
      if (same && old.config.account) { // still the same mailbox: stay signed in and keep the place in it
        await q(`update integrations set secrets=$1, config=$2 where kind='microsoft'`, [seal(secrets, id), { ...conf, account: old.config.account }]);
        return { ok: true };
      }
      delete secrets.refresh_token; microsoft.forget(id);
    }
    if (conf.endpoint && !(/^https:\/\/([\w-]+\.)*easyleadz\.com\//i.test(conf.endpoint) && conf.endpoint.includes('{linkedin}') || conf.endpoint.startsWith(config.urls.easyleadz + '/'))) throw new Oops('The request address must start with https://, be on easyleadz.com and contain {linkedin}.');
    await q(`insert into integrations(kind,secrets,config) values ($1,$2,$3) on conflict (company_id,kind) do update set secrets=$2,config=$3,status='saved',last_error=null,cursor=case when integrations.config=$3 then integrations.cursor else '{}' end`, [kind, seal(secrets, id), conf]);
    return { ok: true };
  }));
});
co.post('/connections/:kind/check', admin, async c => {
  const kind = kindOf(c), conn = await c.get('q')(q => engine.connection(q, c.get('company'), kind));
  if (!conn) throw new Oops('Save the details first.');
  const err = await checks[kind](conn, c.get('company')).then(() => null, e => e.message);
  await c.get('q')(q => q('update integrations set status=$2,last_error=$3,checked_at=now() where kind=$1', [kind, err ? 'error' : 'ok', err]));
  return c.json({ ok: !err, error: err });
});
co.post('/connections/microsoft/sign-in', admin, async c => {
  const k = c.get('company'), conn = await c.get('q')(q => engine.connection(q, k, 'microsoft'));
  if (!conn) throw new Oops('Save the details first.');
  return c.json({ url: microsoft.startSignIn(conn, { id: k.id, slug: k.slug }, c.get('user').id) });
});
co.delete('/connections/:kind', admin, async c => { if (c.req.param('kind') === 'microsoft') microsoft.forget(c.get('company').id); await c.get('q')(q => q('delete from integrations where kind=$1', [kindOf(c)])); return c.json({ ok: true }); });
co.get('/opt-outs', async c => c.json(await c.get('q')(q => q('select * from suppressions order by created_at desc limit 500'))));
co.all('*', () => { throw new Oops('Not found.', 404); });
app.route('/api/c/:slug', co);
app.all('/api/*', () => { throw new Oops('Not found.', 404); });

/* ---------- back from the Microsoft sign-in page ---------- */
app.get('/oauth/microsoft', async c => {
  const t = getCookie(c, 'desk');
  const [u] = t ? await shared(`select u.id from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now() and u.active and u.role='admin'`, [sha(t)]) : [];
  const p = u && microsoft.takeSignIn(c.req.query('state') || '', u.id);
  if (!p) throw new Oops('This sign-in is too old or was started somewhere else. Go back to Settings, Connections and try again.', 400);
  const [k] = await shared('select * from companies where id=$1', [p.company.id]);
  const no = m => c.html(messagePage(k, 'The mailbox is not connected yet', `${m} Then go back to Settings, Connections and try again.`), 400);
  if (!c.req.query('code')) return no(microsoft.signInProblem(c.req.query('error'), c.req.query('error_description')));
  try { await microsoft.finishSignIn(p, c.req.query('code')); } catch (e) { if (!(e instanceof ProviderError)) throw e; return no(e.message); }
  return c.redirect(`/#/${k.slug}/settings/connections`);
});

/* ---------- public pages: form, unsubscribe, webhooks ---------- */
const bySlug = async c => { const [k] = await shared('select * from companies where slug=$1', [c.req.param('slug')]); if (!k) throw new Oops('Not found.', 404); return k; };
app.get('/f/:slug', async c => c.html(formPage(await bySlug(c), c.req.query())));
app.post('/f/:slug', async c => {
  const k = await bySlug(c), b = await c.req.parseBody();
  if (b.website_url) return c.html(messagePage(k, 'Thank you', 'We have your request.')); // hidden field: only robots fill it
  slowDown(`form:${ip(c)}`, 10, 36e5);
  const r = z.object({ email, first_name: text(80).min(1), organisation: text(120).min(1), job_title: text(120).default(''), phone: phone.default(null), fleet_size: z.preprocess(v => v || null, z.coerce.number().int().min(0).max(1e6).nullable()), message: text(2000).default('') }).safeParse(b);
  if (!r.success) return c.html(formPage(k, b, `Please check: ${r.error.issues[0].path[0].replace(/_/g, ' ')}.`), 400);
  const utm = Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].filter(x => typeof b[x] === 'string' && b[x]).map(x => [x, b[x].slice(0, 100)]));
  await engine.newLead(k, { ...r.data, utm, email_ok: b.email_ok === 'yes', whatsapp_ok: b.whatsapp_ok === 'yes' && !!r.data.phone });
  return c.html(messagePage(k, `Thank you, ${r.data.first_name}`, k.stage === 'planned' ? 'You are on the list. You will hear from us first.' : 'We have your request and will reply within one working day.'));
});
app.get('/u/:slug/:token', async c => { // looking does nothing: mail scanners open links
  const k = await bySlug(c); if (!readContact(k.id, c.req.param('token'))) throw new Oops('This link is not valid.', 404);
  return c.html(messagePage(k, `Stop emails from ${k.name}?`, 'One click and you will not hear from us by email again.', 'Stop these emails'));
});
app.post('/u/:slug/:token', async c => {
  const k = await bySlug(c), id = readContact(k.id, c.req.param('token')); if (!id) throw new Oops('This link is not valid.', 404);
  await inCompany(k.id, async q => { const [x] = await q('select email from contacts where id=$1', [id]); if (x) { await engine.suppress(q, 'email', x.email, 'unsubscribed'); await engine.log(q, id, 'unsubscribed'); } });
  return c.html(messagePage(k, 'Done', `You will not get more emails from ${k.name}.`));
});
app.post('/hooks/:slug/resend', async c => {
  const k = await bySlug(c), raw = await c.req.text();
  const conn = await inCompany(k.id, q => engine.connection(q, k, 'resend'));
  if (!resendSigned(conn?.webhook_secret, h => c.req.header(h), raw)) throw new Oops('Bad signature.', 401);
  const e = JSON.parse(raw), kind = { 'email.delivered': 'delivered', 'email.opened': 'opened', 'email.clicked': 'clicked', 'email.bounced': 'bounced', 'email.complained': 'complained', 'email.failed': 'failed' }[e.type];
  if (kind) await inCompany(k.id, q => engine.messageEvent(q, 'resend', e.data.email_id, kind, kind === 'complained' ? 'complained' : e.data.bounce?.message));
  return c.json({ ok: true });
});
app.get('/hooks/:slug/whatsapp', async c => {
  const k = await bySlug(c), conn = await inCompany(k.id, q => engine.connection(q, k, 'whatsapp')), t = c.req.query('hub.verify_token');
  if (!conn?.verify_token || t !== conn.verify_token) throw new Oops('No.', 403);
  return c.text(c.req.query('hub.challenge') || '');
});
app.post('/hooks/:slug/whatsapp', async c => {
  const k = await bySlug(c), raw = await c.req.text(), conn = await inCompany(k.id, q => engine.connection(q, k, 'whatsapp'));
  if (!whatsappSigned(conn?.app_secret, c.req.header('x-hub-signature-256'), raw)) throw new Oops('Bad signature.', 401);
  for (const e of JSON.parse(raw).entry || []) for (const { value: v = {} } of e.changes || []) {
    if (v.metadata?.phone_number_id && v.metadata.phone_number_id !== conn.phone_number_id) continue; // another company's number
    await inCompany(k.id, async q => {
      for (const s of v.statuses || []) { const kind = { delivered: 'delivered', read: 'opened', failed: 'failed' }[s.status]; if (kind) await engine.messageEvent(q, 'whatsapp', s.id, kind, s.errors?.[0]?.title); }
      for (const m of v.messages || []) { const [x] = await q('select * from contacts where phone=$1 order by last_activity_at desc nulls last limit 1', [`+${m.from}`]); if (x) await engine.reply(q, x, { channel: 'whatsapp', provider: 'whatsapp', providerId: m.id, body: m.text?.body || m.button?.text || `(${m.type} message)` }); }
    });
  }
  return c.json({ ok: true });
});

/* ---------- the app itself ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
const root = fileURLToPath(new URL('../public', import.meta.url));
app.get('*', async c => {
  const f = path.join(root, path.normalize(decodeURIComponent(c.req.path)));
  const file = f.startsWith(root + path.sep) && TYPES[path.extname(f)] ? f : path.join(root, 'index.html');
  const data = await fs.readFile(file).catch(() => null);
  if (!data) throw new Oops('Not found.', 404);
  return c.body(data, 200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache' });
});
