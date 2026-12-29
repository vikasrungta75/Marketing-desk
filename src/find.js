// Find new people: search, spend credits within a limit, save as prospects.
import { z } from 'zod';
import { inCompany } from './db.js';
import { connection, log } from './engine.js';
import { targets } from './seed/targets.js';
import { LIMITS, searchPeople, openPerson, phoneResult, findCompanies, peopleAt, guessEmail } from './providers/finder.js';

const NAME = { apollo: 'Apollo', hunter: 'Hunter' };
const limitOf = (conn, p) => /^\d+$/.test(conn?.monthly_limit || '') ? Number(conn.monthly_limit) : LIMITS[p];
const month = `date_trunc('month', now() at time zone $2) at time zone $2`;
const used = async (q, p, zone) => (await q(`select coalesce(sum(credits),0)::float n from lookups where provider=$1 and created_at >= ${month}`, [p, zone]))[0].n;

export function findRoutes(co, { read, Oops, upsert, phone, idOf, one, text }) {
  const need = async (c, kind) => {
    const conn = await c.get('q')(q => connection(q, c.get('company'), kind));
    if (!conn) throw new Oops(`Connect ${NAME[kind]} in Settings, Connections first.`);
    return conn;
  };
  /** Runs one outside call. A refused key shows up on Home, like every other connection. */
  const ask = async (c, kind, fn) => { try { return await fn(); } catch (e) {
    if (!e.message || e instanceof TypeError) throw e;
    if (e.status === 401) await c.get('q')(q => q(`update integrations set status='error', last_error=$2, checked_at=now() where kind=$1`, [kind, e.message]));
    throw Object.assign(new Oops(e.message, 502), { charged: !e.notSent }); // no clear answer: count it as used
  } };
  /** Sets credits aside before the call, so several people working at once can't pass the limit together. */
  const spend = async (c, kind, conn, credits, what, fn) => {
    const zone = c.get('company').settings.window.timezone;
    const id = await c.get('q')(async q => {
      await q(`select pg_advisory_xact_lock(hashtext($1))`, [`credits:${c.get('company').id}:${kind}`]);
      const max = limitOf(conn, kind), now = await used(q, kind, zone);
      if (now + credits > max) throw new Oops(`This would pass your limit of ${max} ${NAME[kind]} credits a month (${now} used). Raise it in Settings, Connections.`, 409);
      return (await q('insert into lookups(provider,what,credits,user_id) values ($1,$2,$3,$4) returning id', [kind, what, credits, c.get('user').id]))[0].id;
    });
    try { const out = await ask(c, kind, fn); return { out, settle: d => c.get('q')(q => q(`update lookups set credits=coalesce($2,credits), contact_id=$3, request_id=$4, status=case when $4::text is null then 'done' else 'waiting' end where id=$1`, [id, d.credits ?? null, d.contact_id ?? null, d.request_id ?? null])) }; }
    catch (e) { if (e.status === 502 && !e.charged) await c.get('q')(q => q('delete from lookups where id=$1', [id])); throw e; }
  };
  /** Saves one found person. An address nobody could confirm is written down, but never mailed: bounces hurt the mailbox. */
  const save = async (q, c, p, group, source) => {
    const { confirmed, ...d } = p, g = targets(c.get('company').slug).find(t => t.key === group), tag = `found-${g ? g.key : 'search'}`;
    const maybe = d.email && !confirmed ? d.email : '';
    d.email = confirmed && z.email().safeParse(d.email).success ? d.email.toLowerCase() : null;
    const ph = phone.safeParse(d.phone); d.phone = ph.success ? ph.data : null;
    if (!/^https?:\/\//.test(d.linkedin_url || '')) d.linkedin_url = '';
    if (!d.email && !d.phone && !d.linkedin_url) return null;
    if (g) d.industry = g.industry;
    const { id, added } = await upsert(q, { ...d, relationship: 'prospect', email_consent: 'none', source });
    await q('update contacts set tags=(select array_agg(distinct t) from unnest(tags || $2::text[]) t) where id=$1', [id, [tag]]);
    if (added) await log(q, id, 'added', `Found with ${source}`, c.get('user').id);
    if (maybe) await log(q, id, 'note', `${source} suggests ${maybe}, but could not confirm it. Check it before you use it.`);
    return { id, added, mailable: !!d.email };
  };
  const audienceFor = async (q, c, group) => {
    const g = targets(c.get('company').slug).find(t => t.key === group), key = `found-${g ? g.key : 'search'}`;
    await q(`insert into audiences(key,name,description,rules) values ($1,$2,$3,$4) on conflict (company_id,key) do nothing`,
      [key, `Found: ${g ? g.name : 'my own search'}`, 'New prospects added from Find new people.', { relationship: ['prospect'], tags: [key] }]);
    return { audience_id: (await q('select id from audiences where key=$1', [key]))[0].id, playbook: g?.playbook || null };
  };

  co.get('/find', async c => c.json(await c.get('q')(async q => {
    const sources = {};
    for (const p of ['apollo', 'hunter']) { const conn = await connection(q, c.get('company'), p); sources[p] = { connected: !!conn, used: await used(q, p, c.get('company').settings.window.timezone), limit: limitOf(conn, p) }; }
    return { targets: targets(c.get('company').slug), sources };
  })));

  const list = (n = 30) => z.array(text(120).min(1)).max(n).default([]);
  co.post('/find/people', async c => {
    const d = await read(c, z.object({ titles: list(), industries: list(), locations: list(), sizes: z.array(z.string().regex(/^\d+,\d+$/)).max(12).default([]), domains: list(200), verified: z.boolean().default(true), page: z.number().int().min(1).max(500).default(1) }));
    if (!d.titles.length && !d.domains.length) throw new Oops('Enter at least one role, or one company web address.');
    d.domains = d.domains.map(host);
    const conn = await need(c, 'apollo'), r = await ask(c, 'apollo', () => searchPeople(conn, d));
    const have = new Set((await c.get('q')(q => q('select finder_id from contacts where finder_id=any($1::text[])', [r.people.map(p => `apollo:${p.id}`)]))).map(x => x.finder_id));
    return c.json({ ...r, people: r.people.map(p => ({ ...p, saved: have.has(`apollo:${p.id}`) })) });
  });
  co.post('/find/people/save', async c => {
    const d = await read(c, z.object({ ids: z.array(z.string().regex(/^[\w-]{1,64}$/)).min(1).max(10), group: text(40).default('') }));
    const conn = await need(c, 'apollo'), sum = { added: 0, already: 0, no_email: 0, nothing: 0, stopped: null };
    for (const id of new Set(d.ids)) {
      if ((await c.get('q')(q => q('select 1 from contacts where finder_id=$1', [`apollo:${id}`]))).length) { sum.already++; continue; }
      try {
        const { out, settle } = await spend(c, 'apollo', conn, 1, 'person', () => openPerson(conn, { id }));
        const r = out.person && await c.get('q')(q => save(q, c, { ...out.person, finder_id: `apollo:${id}` }, d.group, 'Apollo'));
        await settle({ credits: out.person ? 1 : 0, contact_id: r?.id });
        if (!r) sum.nothing++; else { r.added ? sum.added++ : sum.already++; if (!r.mailable) sum.no_email++; }
      } catch (e) { if (!(e instanceof Oops)) throw e; sum.stopped = e.message; break; } // keep what was already paid for
    }
    return c.json({ ...sum, ...await c.get('q')(q => audienceFor(q, c, d.group)) });
  });

  co.post('/find/companies', async c => {
    const d = await read(c, z.object({ query: text(400).min(5, 'Describe the companies in a few words') }));
    const conn = await need(c, 'hunter');
    return c.json(await ask(c, 'hunter', () => findCompanies(conn, d.query)));
  });
  co.post('/find/company', async c => {
    const d = await read(c, z.object({ domain: text(200).min(3), page: z.number().int().min(0).max(100).default(0) })), domain = host(d.domain);
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new Oops('Enter a web address, like example.com.');
    const conn = await need(c, 'hunter'), { out, settle } = await spend(c, 'hunter', conn, 1, `people at ${domain}`, () => peopleAt(conn, domain, d.page));
    await settle({ credits: out.people.length ? 1 : 0 });
    return c.json({ ...out, domain });
  });
  const Found = z.object({ email: text(254), confirmed: z.boolean(), first_name: text(), last_name: text(), job_title: text(), linkedin_url: text(300), phone: text(40), organisation: text(), domain: text() });
  co.post('/find/company/save', async c => {
    const d = await read(c, z.object({ people: z.array(Found).min(1).max(100), group: text(40).default('') }));
    return c.json(await c.get('q')(async q => {
      const sum = { added: 0, already: 0, no_email: 0, nothing: 0, stopped: null };
      for (const p of d.people) { const r = await save(q, c, p, d.group, 'Hunter'); if (!r) sum.nothing++; else { r.added ? sum.added++ : sum.already++; if (!r.mailable) sum.no_email++; } }
      return { ...sum, ...await audienceFor(q, c, d.group) };
    }));
  });

  /** One missing detail for someone already in Contacts. */
  co.post('/contacts/:id/find', async c => {
    const { what } = await read(c, z.object({ what: z.enum(['email', 'phone']) }));
    const { x, a, h, waiting } = await c.get('q')(async q => ({ x: one(await q('select * from contacts where id=$1', [idOf(c)]), 'That contact'), a: await connection(q, c.get('company'), 'apollo'), h: await connection(q, c.get('company'), 'hunter'),
      waiting: (await q(`select 1 from lookups where contact_id=$1 and status='waiting'`, [idOf(c)])).length }));
    if (x[what]) throw new Oops(`This contact already has ${what === 'email' ? 'an email' : 'a phone number'}.`);
    const named = x.first_name && x.last_name && (x.domain || x.organisation);
    const who = x.finder_id?.startsWith('apollo:') ? { id: x.finder_id.slice(7) } : x.linkedin_url ? { linkedin_url: x.linkedin_url } : named ? { first_name: x.first_name, last_name: x.last_name, ...(x.domain ? { domain: x.domain } : { organization_name: x.organisation }) } : x.email ? { email: x.email } : null;
    if (!who) throw new Oops('Add a first name, a last name and a company first, or a LinkedIn link.');
    if (what === 'phone') {
      if (!a) throw new Oops('Connect Apollo in Settings to look for phone numbers.');
      if (waiting) throw new Oops('Apollo is already looking for this number.');
      const { out, settle } = await spend(c, 'apollo', a, 9, 'phone', () => openPerson(a, who, { phone: true }));
      await settle({ credits: out.waiting ? 9 : out.person ? 1 : 0, contact_id: x.id, request_id: out.waiting });
      return c.json({ waiting: !!out.waiting, message: out.waiting ? 'Apollo is looking. The number appears here in a few minutes.' : 'Apollo has no phone number for this person.' });
    }
    if (!a && !h) throw new Oops('Connect Apollo or Hunter in Settings first.');
    let hint = '';
    const keep = async (source, email, extra = {}) => c.get('q')(async q => {
      if ((await q('select 1 from contacts where email=$1', [email.toLowerCase()])).length) throw new Oops('Another contact already has the email that was found.', 409);
      await q(`update contacts set email=$2, domain=case when domain='' then $3 else domain end where id=$1 and email is null`, [x.id, email.toLowerCase(), extra.domain || '']);
      await log(q, x.id, 'note', `Email found with ${source}`, c.get('user').id);
      return c.json({ message: `Found ${email.toLowerCase()}` });
    });
    if (a) {
      const { out, settle } = await spend(c, 'apollo', a, 1, 'email', () => openPerson(a, who));
      await settle({ credits: out.person ? 1 : 0, contact_id: x.id });
      if (out.person?.email && out.person.confirmed) return keep('Apollo', out.person.email, out.person);
      hint = out.person?.email || '';
    }
    if (h && named) {
      const { out, settle } = await spend(c, 'hunter', h, 1, 'email', () => guessEmail(h, x));
      await settle({ credits: out ? 1 : 0, contact_id: x.id });
      if (out?.confirmed) return keep('Hunter', out.email);
      hint ||= out?.email || '';
    }
    if (hint) await c.get('q')(q => log(q, x.id, 'note', `The likely email is ${hint}, but it could not be confirmed. Check it before you use it.`));
    return c.json({ message: hint ? 'Only an unconfirmed address was found. It is in the history, and will not be mailed.' : 'No email was found.' });
  });
}
const host = s => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');

/** Apollo needs a few minutes for phone numbers. The desktop copy has no public address, so we ask instead of waiting to be called. */
export async function finishPhones(company) {
  const jobs = await inCompany(company.id, q => q(`select l.*, extract(epoch from now()-l.created_at)::int age from lookups l where status='waiting' order by created_at limit 20`));
  if (!jobs.length) return;
  const conn = await inCompany(company.id, q => connection(q, company, 'apollo'));
  for (const j of jobs) {
    const n = conn ? await phoneResult(conn, j.request_id).catch(e => { console.error(`${company.slug}: phone lookup:`, e.message); }) : undefined;
    if (n === undefined && j.age < 86400) continue;
    const ok = /^\+\d{8,15}$/.test(n || '');
    await inCompany(company.id, async q => {
      if (!(await q(`update lookups set status='done', credits=$2 where id=$1 and status='waiting' returning id`, [j.id, ok ? 9 : 1])).length) return;
      if (ok) await q('update contacts set phone=$2 where id=$1 and phone is null', [j.contact_id, n]);
      await log(q, j.contact_id, 'note', ok ? `Phone found with Apollo: ${n}. For calls only, until they agree to WhatsApp.` : 'Apollo found no phone number.');
    });
  }
}
