// Find new people: search, spend credits within a limit, save as prospects.
import { z } from 'zod';
import { inCompany } from './db.js';
import { connection, log } from './engine.js';
import { targets } from './seed/targets.js';
import { REGIONS, countryOf } from './world.js';
import { LIMITS, searchPeople, openPerson, phoneResult, findCompanies, peopleAt, guessEmail, easyPhone } from './providers/finder.js';

const NAME = { apollo: 'Apollo', hunter: 'Hunter', easyleadz: 'EasyLeadz' };
const NO_PHONE = `phone is null and linkedin_url<>'' and relationship<>'partner' and stage not in ('lost')`;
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
    const { confirmed, ...d } = p, g = targets(c.get('company').slug).find(t => t.key === group), away = !!g?.abroad && countryOf(p)?.name !== 'India', tag = group === 'referral' ? 'found-referral' : `found-${g ? g.key : 'search'}${away ? '-world' : ''}`;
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
    return { id, added, tag, mailable: !!d.email };
  };
  /** One audience for each group, so a campaign can go straight to the people just added. */
  const groupsFor = async (q, c, tags) => {
    const out = [], slug = c.get('company').slug;
    for (const [key, people] of Object.entries(tags)) {
      const world = key.endsWith('-world'), g = targets(slug).find(t => `found-${t.key}` === key.replace(/-world$/, '')), referral = key === 'found-referral';
      const name = referral ? 'Referred by a customer' : `Found: ${g ? g.name : 'my own search'}${world ? ', outside India' : ''}`;
      await q(`insert into audiences(key,name,description,rules) values ($1,$2,$3,$4) on conflict (company_id,key) do nothing`, [key, name, 'New prospects from Find new people.', { relationship: ['prospect'], tags: [key] }]);
      out.push({ ...(await q('select id audience_id, name from audiences where key=$1', [key]))[0], people, playbook: referral ? (slug === 'rlogistics' ? null : 'referred') : (world ? g?.abroad : g?.playbook) || null });
    }
    return out;
  };
  const start = () => ({ added: 0, already: 0, no_email: 0, nothing: 0, stopped: null, tags: {} });
  const count = (sum, r) => { if (!r) return sum.nothing++; r.added ? sum.added++ : sum.already++; if (!r.mailable) sum.no_email++; sum.tags[r.tag] = (sum.tags[r.tag] || 0) + 1; };
  const finish = async (c, { tags, ...sum }) => ({ ...sum, groups: await c.get('q')(q => groupsFor(q, c, tags)) });

  co.get('/find', async c => c.json(await c.get('q')(async q => {
    const sources = {};
    for (const p of ['apollo', 'hunter', 'easyleadz']) { const conn = await connection(q, c.get('company'), p); sources[p] = { connected: !!conn, used: await used(q, p, c.get('company').settings.window.timezone), limit: limitOf(conn, p) }; }
    const [{ n }] = await q(`select count(*)::int n from contacts where ${NO_PHONE}`);
    return { targets: targets(c.get('company').slug), sources, regions: REGIONS, need_phone: n };
  })));

  const list = (n = 30) => z.array(text(120).min(1)).max(n).default([]);
  co.post('/find/people', async c => {
    const d = await read(c, z.object({ titles: list(), industries: list(), locations: list(200), sizes: z.array(z.string().regex(/^\d+,\d+$/)).max(12).default([]), domains: list(200), verified: z.boolean().default(true), page: z.number().int().min(1).max(500).default(1) }));
    if (!d.titles.length && !d.domains.length) throw new Oops('Enter at least one role, or one company web address.');
    d.domains = d.domains.map(host);
    const conn = await need(c, 'apollo'), r = await ask(c, 'apollo', () => searchPeople(conn, d));
    const have = new Set((await c.get('q')(q => q('select finder_id from contacts where finder_id=any($1::text[])', [r.people.map(p => `apollo:${p.id}`)]))).map(x => x.finder_id));
    return c.json({ ...r, people: r.people.map(p => ({ ...p, saved: have.has(`apollo:${p.id}`) })) });
  });
  co.post('/find/people/save', async c => {
    const d = await read(c, z.object({ ids: z.array(z.string().regex(/^[\w-]{1,64}$/)).min(1).max(10), group: text(40).default('') }));
    const conn = await need(c, 'apollo'), sum = start();
    for (const id of new Set(d.ids)) {
      if ((await c.get('q')(q => q('select 1 from contacts where finder_id=$1', [`apollo:${id}`]))).length) { sum.already++; continue; }
      try {
        const { out, settle } = await spend(c, 'apollo', conn, 1, 'person', () => openPerson(conn, { id }));
        const r = out.person && await c.get('q')(q => save(q, c, { ...out.person, finder_id: `apollo:${id}` }, d.group, 'Apollo'));
        await settle({ credits: out.person ? 1 : 0, contact_id: r?.id });
        count(sum, r);
      } catch (e) { if (!(e instanceof Oops)) throw e; sum.stopped = e.message; break; } // keep what was already paid for
    }
    return c.json(await finish(c, sum));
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
    const sum = start();
    await c.get('q')(async q => { for (const p of d.people) count(sum, await save(q, c, p, d.group, 'Hunter')); });
    return c.json(await finish(c, sum));
  });

  /** LinkedIn has no connection for tools like this one, so a person copies the profile links. Apollo fills in the rest when it is connected. */
  co.post('/find/linkedin', async c => {
    const d = await read(c, z.object({ links: z.array(text(400).min(1)).min(1).max(10), group: text(40).default('') })), sum = start();
    const links = [...new Set(d.links.map(profile))];
    const conn = await c.get('q')(q => connection(q, c.get('company'), 'apollo'));
    for (const link of links) {
      let p = { linkedin_url: link, ...nameFrom(link), email: '', confirmed: false }, settle;
      const [old] = await c.get('q')(q => q(`select email, finder_id from contacts where rtrim(lower(regexp_replace(linkedin_url,'^https?://([a-z]{2,3}\\.)?','')),'/')=$1`, [link.toLowerCase().replace('https://www.', '')]));
      try {
        if (conn && !old?.email && !old?.finder_id) { const r = await spend(c, 'apollo', conn, 1, 'person', () => openPerson(conn, { linkedin_url: link })); settle = r.settle; if (r.out.person) p = { ...r.out.person, linkedin_url: link }; }
        const r = await c.get('q')(q => save(q, c, p, d.group, 'LinkedIn'));
        await settle?.({ credits: p.finder_id ? 1 : 0, contact_id: r?.id }); count(sum, r);
      } catch (e) { if (!(e instanceof Oops)) throw e; sum.stopped = e.message; break; }
    }
    return c.json(await finish(c, sum));
  });
  const profile = raw => {
    const m = raw.trim().match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#\s]+)/i);
    if (!m) throw new Oops(/\/sales\//.test(raw) ? 'That is a Sales Navigator link. Open the person’s menu there, choose Copy LinkedIn.com URL, and paste that.' : `"${raw.slice(0, 60)}" is not a LinkedIn profile link. It should look like linkedin.com/in/name.`);
    return `https://www.linkedin.com/in/${m[1]}`;
  };
  const nameFrom = link => { let s = link.split('/in/')[1]; try { s = decodeURIComponent(s); } catch {} const w = s.split('-').filter(x => x && !/\d/.test(x)).map(x => x[0].toUpperCase() + x.slice(1)); return { first_name: w[0] || '', last_name: w.slice(1).join(' ') }; };

  /** The people to look up in EasyLeadz by hand. The filled file comes back through Import, matched on the LinkedIn link. */
  co.get('/find/phones', async c => c.json(await c.get('q')(q => q(`select first_name,last_name,job_title,organisation,email,linkedin_url from contacts where ${NO_PHONE} order by created_at desc limit 5000`))));

  co.post('/contacts/:id/referral', async c => {
    const d = await read(c, z.object({ first_name: text(80).min(1, 'Enter a first name'), last_name: text(80).default(''), email: z.union([z.literal(''), z.email()]).default(''), phone: text(40).default(''), organisation: text().default(''), job_title: text().default(''), country: text(80).default(''), linkedin_url: text(300).default(''), use_name: z.boolean().default(false) }));
    const { use_name, ...p } = d; if (p.linkedin_url) p.linkedin_url = profile(p.linkedin_url);
    if (p.phone && !phone.safeParse(p.phone).success) throw new Oops('Phone needs a country code, like +91 98765 43210.');
    if (!p.email && !p.phone && !p.linkedin_url) throw new Oops('Add an email, a phone number or a LinkedIn link.');
    const sum = start();
    const id = await c.get('q')(async q => {
      const from = one(await q('select * from contacts where id=$1', [idOf(c)]), 'That contact'), r = await save(q, c, { ...p, confirmed: true }, 'referral', 'Referral');
      if (r.id === from.id) throw new Oops('That is the same person.');
      await q(`update contacts set referred_by=$2, referrer=$3 where id=$1 and referred_by is null`, [r.id, from.id, use_name ? [from.first_name, from.last_name].join(' ').trim() : '']);
      const name = [from.first_name, from.last_name].join(' ').trim() || from.organisation;
      await log(q, r.id, 'note', `Referred by ${name}${use_name ? '' : '. Do not mention their name'}.`, c.get('user').id);
      await log(q, from.id, 'note', `Referred us to ${p.first_name} ${p.last_name}`.trim(), c.get('user').id);
      count(sum, r); return r.id;
    });
    return c.json({ id, ...await finish(c, sum) });
  });

  /** One missing detail for someone already in Contacts. */
  co.post('/contacts/:id/find', async c => {
    const { what } = await read(c, z.object({ what: z.enum(['email', 'phone']) }));
    const { x, a, h, ez, waiting } = await c.get('q')(async q => ({ x: one(await q('select * from contacts where id=$1', [idOf(c)]), 'That contact'), a: await connection(q, c.get('company'), 'apollo'), h: await connection(q, c.get('company'), 'hunter'), ez: await connection(q, c.get('company'), 'easyleadz'),
      waiting: (await q(`select 1 from lookups where contact_id=$1 and status='waiting'`, [idOf(c)])).length }));
    if (x[what]) throw new Oops(`This contact already has ${what === 'email' ? 'an email' : 'a phone number'}.`);
    const named = x.first_name && x.last_name && (x.domain || x.organisation);
    const who = x.finder_id?.startsWith('apollo:') ? { id: x.finder_id.slice(7) } : x.linkedin_url ? { linkedin_url: x.linkedin_url } : named ? { first_name: x.first_name, last_name: x.last_name, ...(x.domain ? { domain: x.domain } : { organization_name: x.organisation }) } : x.email ? { email: x.email } : null;
    if (!who) throw new Oops('Add a first name, a last name and a company first, or a LinkedIn link.');
    if (what === 'phone') {
      if (ez && x.linkedin_url) {
        const { out, settle } = await spend(c, 'easyleadz', ez, 1, 'phone', () => easyPhone(ez, x.linkedin_url)), n = phone.safeParse(out);
        await settle({ credits: out ? 1 : 0, contact_id: x.id });
        if (n.success && n.data) { await c.get('q')(async q => { await q('update contacts set phone=$2 where id=$1 and phone is null', [x.id, n.data]); await log(q, x.id, 'note', `Phone found with EasyLeadz: ${n.data}. For calls only, until they agree to WhatsApp.`); }); return c.json({ waiting: false, message: `Found ${n.data}` }); }
        if (!a) return c.json({ waiting: false, message: 'EasyLeadz has no phone number for this person.' });
      }
      if (!a) throw new Oops(ez ? 'EasyLeadz needs a LinkedIn link. Add one to this contact first.' : 'Connect Apollo or EasyLeadz in Settings to look for phone numbers.');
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
