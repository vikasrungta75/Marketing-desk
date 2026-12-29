// Apollo finds people by role and company. Hunter finds companies, and the people behind a web address.
import { call, ProviderError } from './index.js';
import { config } from '../config.js';

export const LIMITS = { apollo: 200, hunter: 40, easyleadz: 100 }; // credits a month, when nobody has set a limit
const apollo = (c, path, method, query) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) if (Array.isArray(v)) v.forEach(x => p.append(`${k}[]`, x)); else if (v !== undefined && v !== '') p.set(k, v);
  return call('Apollo', `${config.urls.apollo}/api/v1/${path}${p.size ? `?${p}` : ''}`, { method, headers: { 'x-api-key': c.api_key, 'cache-control': 'no-cache' } }).catch(e => {
    if (e.status === 403) throw new ProviderError('Apollo refused this. Use a master API key, and check that your Apollo plan includes API access.', { ...e, connection: true });
    throw e;
  });
};
const hunter = (c, path, body) => call('Hunter', `${config.urls.hunter}/v2/${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-api-key': c.api_key }, body }).catch(e => {
  if (e.data?.errors?.[0]?.id === 'no_discover_access') throw new ProviderError('Your Hunter plan does not include the company search. You can still enter a web address.', { ...e });
  throw e;
});

/** Free: Apollo charges only when an email or a phone number is opened. Surnames are partly hidden here. */
export async function searchPeople(c, f) {
  const r = await apollo(c, 'mixed_people/api_search', 'POST', {
    person_titles: f.titles, organization_industries: f.industries, organization_locations: f.locations, organization_num_employees_ranges: f.sizes,
    q_organization_domains_list: f.domains, contact_email_status: f.verified ? ['verified'] : [], page: f.page, per_page: 25 });
  return { total: r.total_entries ?? r.pagination?.total_entries ?? 0,
    people: (r.people || []).map(p => ({ id: p.id, first_name: p.first_name || '', last_name: p.last_name_obfuscated || p.last_name || '', title: p.title || '', organisation: p.organization?.name || '',
      has_email: !!p.has_email, has_phone: p.has_direct_phone === true || p.has_direct_phone === 'Yes' })) };
}
const domainOf = o => o?.primary_domain || '';
/** 1 credit when Apollo finds the person. With phone: up to 9, and the number arrives a few minutes later. */
export async function openPerson(c, who, { phone = false } = {}) {
  const r = await apollo(c, 'people/match', 'POST', { ...who, ...(phone && { reveal_phone_number: true, poll_only: true }) }), p = r.person;
  return { waiting: phone && r.phone_enrichment?.status === 'pending' ? r.request_id_str : null,
    person: p && { finder_id: `apollo:${p.id}`, first_name: p.first_name || '', last_name: p.last_name || '', job_title: p.title || '', organisation: p.organization?.name || '', industry: p.organization?.industry || '',
      domain: domainOf(p.organization), city: p.city || '', country: p.country || '', linkedin_url: p.linkedin_url || '', email: p.email || '', confirmed: p.email_status === 'verified' } };
}
/** undefined = not ready yet, null = no number. */
export async function phoneResult(c, id) {
  let r;
  try { r = await apollo(c, `webhook_result/${encodeURIComponent(id)}`, 'GET'); }
  catch (e) { const code = JSON.stringify(e.data || ''); if (code.includes('RESULT_PENDING')) return undefined; if (e.status === 404 || e.status === 410 || e.status === 400) return null; throw e; }
  const all = [], walk = x => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { if (x.sanitized_number) all.push(x); Object.values(x).forEach(walk); } };
  walk(r.webhook_result);
  const kind = x => String(x.type || x.type_cd || ''), usable = all.filter(x => !/invalid/i.test(`${x.status || x.status_cd || ''}`));
  return (usable.find(x => /mobile/i.test(kind(x))) || usable[0])?.sanitized_number || null;
}

/** Free. */
export const findCompanies = (c, query) => hunter(c, 'discover', { query }).then(r => (r.data || []).slice(0, 50).map(x => ({ domain: x.domain, name: x.organization || x.domain, people: x.emails_count?.personal ?? x.emails_count?.total ?? 0 })));
/** 1 credit for each page of 10. */
export async function peopleAt(c, domain, page = 0) {
  const { data: d, meta } = await hunter(c, `domain-search?${new URLSearchParams({ domain, type: 'personal', limit: 10, offset: page * 10 })}`);
  return { name: d.organization || domain, total: meta?.results ?? d.emails.length, people: d.emails.map(e => ({ email: e.value, confirmed: e.verification?.status === 'valid', first_name: e.first_name || '', last_name: e.last_name || '', job_title: e.position || '',
    linkedin_url: e.linkedin || '', phone: e.phone_number || '', organisation: d.organization || domain, domain })) };
}
/** 1 credit, only when an address is found. */
export async function guessEmail(c, { first_name, last_name, domain, organisation }) {
  const r = await hunter(c, `email-finder?${new URLSearchParams({ first_name, last_name, ...(domain ? { domain } : { company: organisation }) })}`)
    .catch(e => { if (e.status === 404) return {}; throw e; });
  return r.data?.email ? { email: r.data.email, confirmed: r.data.verification?.status === 'valid' } : null;
}
const easyleadz = (c, linkedin) => call('EasyLeadz', c.endpoint.replaceAll('{linkedin}', encodeURIComponent(linkedin.replace(/^http:/, 'https:'))), { method: 'GET', headers: { 'user-token': c.api_key, accept: 'application/json' } });
/** 1 credit, only when a number is found. Their help page names phone1 and phone2 but not where they sit, so look one level down too. */
export async function easyPhone(c, linkedin) {
  const r = await easyleadz(c, linkedin), d = [r, r.data, r.contact, r.result].find(x => x && typeof x === 'object' && 'phone1' in x);
  const bad = !d?.phone1 && JSON.stringify(r).match(/[^"]*(api.?key|credit|invalid json)[^"]*/i);
  if (bad) throw new ProviderError(`EasyLeadz: ${bad[0].slice(0, 200)}`, { notSent: true });
  return d?.phone1 ? String(d.phone1) : null;
}
export const finderChecks = {
  easyleadz: c => easyPhone(c, 'https://www.linkedin.com/in/no-such-person-marketing-desk-check'), // finds nobody, so it costs nothing
  apollo: async c => {
    const r = await apollo(c, 'auth/health', 'GET');
    if (!r.is_logged_in) throw new Error('Apollo does not recognise this key. Check for a stray space at the end.');
    await apollo(c, 'mixed_people/api_search', 'POST', { person_titles: ['owner'], page: 1, per_page: 1 }); // free, and proves the plan allows it
  },
  hunter: c => hunter(c, 'account'),
};
