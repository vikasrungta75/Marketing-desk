// Leads: score them, write them to the company's Microsoft mailbox, and pick up the answers that arrive there.
import { config } from './config.js';
import { inCompany } from './db.js';
import { connection, log } from './engine.js';
import { esc } from './render.js';
import { targets } from './seed/targets.js';
import { handleMail, isBounce } from './providers/mailbox.js';
import { graph, noteToSelf, address, firstPage, rawMail, inCategory } from './providers/microsoft.js';

/* ---------- score: how well they fit, and what they did ---------- */
export const SIGNALS = `exists(select 1 from events e where e.contact_id=c.id and e.kind='form') asked,
  exists(select 1 from messages m where m.contact_id=c.id and m.direction='in') wrote,
  exists(select 1 from messages m where m.contact_id=c.id and m.clicked_at is not null) clicked`;
export function score(c, slug) {
  const why = [], add = (n, t) => why.push([n, t]), has = (a, b) => a && b && a.toLowerCase().includes(b.toLowerCase());
  if (c.asked) add(35, 'asked for a demo');
  if (c.wrote) add(30, 'wrote to us');
  if (c.clicked) add(15, 'opened a link');
  const t = targets(slug);
  if (t.some(g => g.titles.some(x => has(c.job_title, x)))) add(20, 'has a role we look for');
  if (t.some(g => c.industry && g.industry === c.industry)) add(10, 'is in an industry we look for');
  if (slug === 'rfleet' && c.fleet_size >= 20) add(10, `runs ${c.fleet_size} vehicles`);
  if (/^referral/i.test(c.source || '')) add(20, 'was referred to us');
  if (c.phone) add(5, 'has a phone number');
  const n = Math.min(100, why.reduce((s, [p]) => s + p, 0));
  return { score: n, heat: n >= 50 ? 'hot' : n >= 25 ? 'warm' : 'cool', why: why.sort((a, b) => b[0] - a[0]).map(([, x]) => x) };
}
const sentence = s => s.why.length ? s.why.join(', ').replace(/^./, x => x.toUpperCase()) : 'Nothing known yet';

/* ---------- every new lead becomes an email ---------- */
const name = c => [c.first_name, c.last_name].filter(Boolean).join(' ') || c.organisation || c.email || c.phone || 'Someone';
const link = (k, c) => `${config.publicUrl}/#/${k.slug}/contacts/person/${c.id}`;
const flat = s => String(s).replace(/\s+/g, ' ').trim();
const cell = v => { let s = String(v ?? ''); if (/^[=@\t\r]|^[+-](?!\d+$)/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; // a spreadsheet must not run what a stranger typed
const wrap = (k, inner) => `<div style="font:15px/1.5 Arial,sans-serif;color:#1b1f2a;max-width:680px">${inner}<p style="margin-top:24px;font-size:12px;color:#5b6170">Sent by your marketing desk for ${esc(k.name)}.${config.local ? ' Its links open only on the computer that runs it.' : ''}</p></div>`;

export function leadMail(k, c) {
  const s = score(c, k.slug), hot = c.lead_why !== 'new';
  const what = { form: 'asked for a demo', whatsapp: 'wrote on WhatsApp', new: `came from ${c.source}` }[c.lead_why];
  const rows = [['Company', c.organisation], ['Role', c.job_title], ['Email', c.email], ['Phone', c.phone], ['LinkedIn', c.linkedin_url], ['Place', [c.city, c.country].filter(Boolean).join(', ')], ['Industry', c.industry], ['Vehicles', c.fleet_size], ['Source', c.source], ['Score', `${s.score} of 100. ${sentence(s)}`]].filter(([, v]) => v);
  return { important: hot, subject: flat(`[${k.name} lead] ${name(c)}${c.organisation && name(c) !== c.organisation ? `, ${c.organisation}` : ''} ${what}`).slice(0, 200),
    replyTo: c.email && !c.opted_out ? { address: c.email, name: name(c) } : null,
    html: wrap(k, `<p><b>${esc(name(c))}</b> ${esc(what)}.</p>${c.said ? `<p style="white-space:pre-wrap;border-left:3px solid #c5c9d3;padding-left:12px">${esc(c.said)}</p>` : ''}<table style="border-collapse:collapse">${rows.map(([l, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#5b6170;vertical-align:top">${l}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join('')}</table>
      <p>${c.opted_out ? '<b>They asked not to be emailed.</b> ' : c.email ? 'Reply to this email to write to them. ' : ''}<a href="${esc(link(k, c))}">Open in the marketing desk</a></p>`) };
}
export function listMail(k, source, people) {
  const list = people.map(c => ({ c, s: score(c, k.slug) })).sort((a, b) => b.s.score - a.s.score), top = list.slice(0, 25);
  const cols = ['score', 'first_name', 'last_name', 'job_title', 'organisation', 'email', 'phone', 'city', 'country', 'industry', 'fleet_size', 'linkedin_url', 'source'];
  return { subject: flat(`[${k.name} leads] ${people.length} new from ${source}`).slice(0, 200),
    html: wrap(k, `<p><b>${people.length} new leads from ${esc(source)}</b>, best fit first.${list.length > top.length ? ` Here are the first ${top.length}. All of them are in the attached file.` : ' The attached file has every detail.'}</p><table style="border-collapse:collapse;width:100%">${top.map(({ c, s }) => `<tr><td style="padding:6px 12px 6px 0;border-bottom:1px solid #dcdfe5"><a href="${esc(link(k, c))}">${esc(name(c))}</a><br><span style="color:#5b6170">${esc([c.job_title, c.organisation, c.country].filter(Boolean).join(', '))}</span></td><td style="padding:6px 12px 6px 0;border-bottom:1px solid #dcdfe5">${esc(c.email || c.phone || '')}</td><td style="padding:6px 0;border-bottom:1px solid #dcdfe5;text-align:right">${s.score}</td></tr>`).join('')}</table>`),
    files: [{ name: `${k.slug}-leads.csv`, type: 'text/csv', text: '\ufeff' + [cols, ...list.map(({ c, s }) => cols.map(x => cell(x === 'score' ? s.score : c[x])))].map(r => r.join(',')).join('\r\n') }] };
}
const addresses = c => (c.leads_to ? c.leads_to.split(/[,;\s]+/).filter(Boolean) : [address(c)]);
const fail = (company, e) => inCompany(company.id, q => q(`update integrations set status='error', last_error=$1, checked_at=now() where kind='microsoft'`, [e.message]));

/** People who wrote to us get an email each. A few found or imported people also do; a long list becomes one email with a file. */
export async function mailLeads(company, { settle = 20 } = {}) {
  const c = await inCompany(company.id, q => connection(q, company, 'microsoft'));
  if (!c?.refresh_token || c.leads === 'off') return 0;
  const due = await inCompany(company.id, q => q(`select c.*, c.lead_due_at::text due, ${SIGNALS}, exists(select 1 from suppressions s where s.channel='email' and s.address=c.email) opted_out,
    case c.lead_why when 'form' then (select detail from events e where e.contact_id=c.id and e.kind='form' order by e.at desc, e.id desc limit 1)
      when 'whatsapp' then (select body from messages m where m.contact_id=c.id and m.direction='in' and m.channel='whatsapp' order by m.created_at desc limit 1) end said
    from contacts c where lead_due_at is not null and (lead_why<>'new' or (relationship='prospect' and lead_due_at <= now()-make_interval(secs=>$1)))
    order by (lead_why<>'new') desc, lead_due_at, id limit 1000`, [settle]));
  const groups = Map.groupBy(due.filter(x => x.lead_why === 'new'), x => x.source || 'an unnamed source');
  const jobs = due.filter(x => x.lead_why !== 'new').map(x => [leadMail(company, x), [x]]);
  for (const [source, people] of groups) if (people.length <= 3) jobs.push(...people.map(x => [leadMail(company, x), [x]])); else jobs.push([listMail(company, source, people), people]);
  let sent = 0;
  try {
    for (const [mail, people] of jobs) {
      await noteToSelf(company, c, { ...mail, to: addresses(c) });
      // Someone who writes again while this goes out keeps their new, later due time.
      await inCompany(company.id, q => q(`update contacts c set lead_due_at=null, lead_why='new', lead_mailed_at=now() from unnest($1::uuid[],$2::text[]) x(id,due) where c.id=x.id and c.lead_due_at=x.due::timestamptz`, [people.map(p => p.id), people.map(p => p.due)]));
      sent += people.length;
    }
  } catch (e) { await fail(company, e); } // a lead is never dropped: it stays due and is tried again
  return sent;
}

/* ---------- what arrives in the mailbox ---------- */
export const categoryOf = company => `${company.name} lead`;
/** Reads new mail. Only people in Contacts, bounces, and mail someone marked as a lead are looked at; the rest is never stored. */
export async function readMicrosoft(company) {
  const { c, cur } = await inCompany(company.id, async q => ({ c: await connection(q, company, 'microsoft'), cur: (await q(`select cursor from integrations where kind='microsoft'`))[0]?.cursor }));
  if (!c?.refresh_token) return;
  const started = new Date().toISOString(), mine = address(c), since = cur.at || cur.since || started;
  const save = x => inCompany(company.id, q => q(`update integrations set cursor=$1 where kind='microsoft'`, [x]));
  const take = async m => {
    const from = m.from?.emailAddress?.address?.toLowerCase();
    if (m['@removed'] || m.isDraft || !from || from === mine) return;
    const known = isBounce(from) || (await inCompany(company.id, q => q('select 1 from contacts where email=$1', [from]))).length;
    if (!known) return;
    const raw = await rawMail(company, c, m.id).catch(e => { if (e.status === 404) return null; throw e; }); // deleted meanwhile
    if (raw != null) await inCompany(company.id, q => handleMail(q, { from, subject: m.subject || '', id: m.id, raw, provider: 'microsoft', link: m.webLink || '' }));
  };
  try {
    let url = cur.link || firstPage(c, since);
    for (let i = 0; url && i < 50; i++) {
      let page;
      try { page = await graph(company.id, c, url); }
      catch (e) { // Microsoft forgets old bookmarks. Start again from the last good read; nothing is saved twice.
        if (!(e.status === 410 || /sync ?state|resync/i.test(e.code || '')) || i) throw e;
        url = firstPage(c, since); continue;
      }
      for (const m of page.value || []) await take(m);
      url = page['@odata.nextLink'];
      const link = url || page['@odata.deltaLink'];
      if (link) await save({ link, at: url ? since : started });
    }
    await takeMarked(company, c, mine);
    await inCompany(company.id, q => q(`update integrations set status='ok', last_error=null, checked_at=now() where kind='microsoft'`));
  } catch (e) { await fail(company, e); }
}
/** Mark any email in Outlook with the category "Ravity lead" and the sender becomes a lead here. */
async function takeMarked(company, c, mine) {
  const r = await inCategory(company, c, categoryOf(company), new Date(Date.now() - 30 * 864e5).toISOString());
  for (const m of r.value || []) {
    const e = m.from?.emailAddress, from = e?.address?.toLowerCase();
    if (!from || from === mine || m.isDraft) continue;
    const skip = await inCompany(company.id, async q => (await q(`select 1 from messages where provider='microsoft' and provider_id=$1
      union all select 1 from suppressions where channel='email' and address=$2 and not exists (select 1 from contacts where email=$2)`, [m.id, from])).length);
    if (skip) continue;
    const raw = await rawMail(company, c, m.id).catch(e => { if (e.status === 404) return null; throw e; });
    if (raw == null) continue;
    await inCompany(company.id, async q => {
      const [first = '', ...rest] = e.name && !e.name.includes('@') ? e.name.replace(/^(.+),\s*(.+)$/, '$2 $1').split(/\s+/) : [];
      // Already in the mailbox, so it is not written there a second time.
      const [n] = await q(`insert into contacts(email,first_name,last_name,source,lead_due_at) values ($1,$2,$3,'Email',null) on conflict (company_id,email) do nothing returning id`, [from, first.slice(0, 200), rest.join(' ').slice(0, 200)]);
      if (n) await log(q, n.id, 'added', 'Marked as a lead in Outlook');
      await handleMail(q, { from, subject: m.subject || '', id: m.id, raw, provider: 'microsoft', link: m.webLink || '' });
    });
  }
}
