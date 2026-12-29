import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import pg from 'pg';

const got = []; let reply = () => null;
const stub = http.createServer((q, r) => { got.push({ url: q.url, headers: q.headers }); const [code, out] = reply(q.url) || [404, {}]; r.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(out)); });
await new Promise(r => stub.listen(0, r));
const S = `http://localhost:${stub.address().port}`, base = process.env.TEST_DATABASE_URL || 'postgres://mkt:x@localhost:5433/mkt_test';
Object.assign(process.env, { DATABASE_URL: base, ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'practice-desk-2026', PUBLIC_URL: 'http://desk.test', APOLLO_URL: S, HUNTER_URL: S, EASYLEADZ_URL: S });
{ const c = new pg.Client(base); await c.connect(); await c.query('drop schema public cascade; create schema public'); await c.end(); }
const { migrate, pool, inCompany } = await import('../src/db.js');
const { seed } = await import('../src/seed/index.js');
const { app } = await import('../src/app.js');
const engine = await import('../src/engine.js');
const world = await import('../src/world.js');
let cookie = '', K;
const api = async (path, method = 'GET', body) => { const r = await app.request(path, { method, headers: { 'content-type': 'application/json', 'x-desk': '1', cookie }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json(), headers: r.headers }; };
const co = async (slug, path, ...a) => { const r = await api(`/api/c/${slug}${path}`, ...a); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
before(async () => { await migrate(); await seed(); cookie = (await api('/api/login', 'POST', { email: 'admin@example.com', password: 'practice-desk-2026' })).headers.get('set-cookie').split(';')[0]; K = Object.fromEntries((await engine.allCompanies()).map(c => [c.slug, c])); });
after(async () => { stub.close(); await pool.end(); });

const who = (id, country, link) => ({ id, first_name: 'Sam', last_name: `Lee${id}`, title: 'Fleet Manager', email: `sam${id}@fleet.example`, email_status: 'verified', linkedin_url: link || `http://www.linkedin.com/in/sam-${id}`, city: '', country, organization: { name: 'Fleet Co', primary_domain: 'fleet.example' } });

test('every country has a real time zone, and the reader\'s clock decides', () => {
  for (const c of Object.values(world.REGIONS).flat()) { const z = world.localWindow({ country: c }, { timezone: 'x' }).timezone; assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: z }), c); }
  const w = K.rfleet.settings.window, morningIndia = new Date('2027-01-04T05:00:00Z');
  assert.equal(engine.windowOpen(world.localWindow({ country: 'India' }, w), morningIndia), true); assert.equal(engine.windowOpen(world.localWindow({ country: 'United States' }, w), morningIndia), false);
  assert.equal(world.askFirst({ email: 'a@werk.de' }, {}), 'Germany'); assert.equal(world.askFirst({ country: 'usa' }, {}), null); assert.equal(world.askFirst({ country: 'Czechia' }, {}), 'Czech Republic'); assert.equal(world.askFirst({ country: 'Germany' }, { ask_first: [] }), null);
});

test('worldwide: people outside India get their own audience and no Indian law in the message', async () => {
  await co('rfleet', '/connections/apollo', 'PUT', { api_key: 'k' });
  const people = { a: who('a', 'India'), b: who('b', 'United States'), c: who('c', 'Germany') };
  reply = u => u.includes('api_search') ? [200, { total_entries: 0, people: [] }] : [200, { person: people[new URL(u, S).searchParams.get('id')] }];
  await co('rfleet', '/find/people', 'POST', { titles: ['Owner'] }); assert.ok(!got.at(-1).url.includes('organization_locations'), 'no place means the whole world');
  const s = await co('rfleet', '/find/people/save', 'POST', { ids: ['a', 'b', 'c'], group: 'transporters' });
  assert.deepEqual(s.groups.map(g => [g.playbook, g.people]), [['mandate', 1], ['fuel', 2]]);
  const k = await co('rfleet', '/campaigns', 'POST', { playbook: 'fuel', audience_id: s.groups[1].audience_id }), r = (await co('rfleet', `/campaigns/${k.id}`)).ready;
  assert.deepEqual([r.counts.smtp, r.counts.ask], [1, 1]); assert.match(r.notes.join(), /1 person lives where a first email needs permission/);
  await co('rfleet', `/campaigns/${k.id}/start`, 'POST'); const sent = (await co('rfleet', `/campaigns/${k.id}`)).recent.filter(m => m.channel === 'email'); assert.ok(sent.length && sent.every(m => m.last_name === 'Leeb'), 'nobody in Germany is emailed');
  const st = await co('rfleet', '/settings'); assert.ok(st.settings.ask_first.includes('Canada')); await co('rfleet', '/settings', 'PUT', { settings: { ...st.settings, ask_first: ['Canada'] } });
  assert.equal((await co('rfleet', `/campaigns/${(await co('rfleet', `/campaigns/${k.id}/copy`, 'POST')).id}`)).ready.counts.ask, 0);
});

test('LinkedIn links become contacts, with and without Apollo', async () => {
  reply = u => [200, { person: who('d', 'France', 'http://www.linkedin.com/in/sam-d') }];
  let s = await co('rfleet', '/find/linkedin', 'POST', { links: ['https://fr.linkedin.com/in/sam-d/?x=1', 'linkedin.com/in/sam-d'], group: 'heavy' });
  assert.deepEqual([s.added, s.groups[0].playbook], [1, 'fuel']); assert.equal(new URL(got.at(-1).url, S).searchParams.get('linkedin_url'), 'https://www.linkedin.com/in/sam-d');
  const n = got.length; s = await co('rfleet', '/find/linkedin', 'POST', { links: ['https://www.linkedin.com/in/SAM-d'] }); assert.deepEqual([s.already, got.length], [1, n], 'not paid for twice');
  s = await co('ravity', '/find/linkedin', 'POST', { links: ['https://www.linkedin.com/in/maria-de-souza-9a8b7'], group: 'quality' }); assert.equal(s.no_email, 1);
  const [c] = (await co('ravity', '/contacts?search=maria')).rows; assert.deepEqual([c.first_name, c.last_name, c.source, c.email], ['Maria', 'De Souza', 'LinkedIn', null]);
  assert.match((await api('/api/c/ravity/find/linkedin', 'POST', { links: ['https://www.linkedin.com/sales/lead/ABC'] })).body.error, /Copy LinkedIn\.com URL/);
});

test('EasyLeadz numbers: by file on any plan, by connection on the larger one', async () => {
  const need = await co('ravity', '/find/phones'); assert.equal(need.length, 1);
  await co('ravity', '/contacts/import', 'POST', { rows: [{ linkedin_url: 'http://linkedin.com/in/maria-de-souza-9a8b7/', phone: '9876500001', email: 'maria@oem.example' }], relationship: 'prospect', email_consent: 'none', source: 'EasyLeadz' });
  const rows = (await co('ravity', '/contacts?search=maria')).rows; assert.equal(rows.length, 1); assert.deepEqual([rows[0].phone, rows[0].email, rows[0].whatsapp_consent, rows[0].source], ['+919876500001', 'maria@oem.example', false, 'LinkedIn']);
  await co('ravity', '/contacts/import', 'POST', { rows: [{ linkedin_url: 'http://linkedin.com/in/maria-de-souza-9a8b7/', email: 'other@oem.example' }], relationship: 'prospect', email_consent: 'none', source: 'EasyLeadz' });
  assert.equal((await co('ravity', '/contacts?search=maria')).rows[0].email, 'maria@oem.example', 'a second address does not make a second person');

  assert.match((await api('/api/c/ravity/connections/easyleadz', 'PUT', { api_key: 'e', endpoint: 'https://evil.example/?u={linkedin}' })).body.error, /easyleadz\.com/);
  await co('ravity', '/connections/easyleadz', 'PUT', { api_key: 'e', endpoint: `${S}/fetch?url={linkedin}` });
  const { id } = await co('ravity', '/contacts', 'POST', { first_name: 'Ravi', linkedin_url: 'http://www.linkedin.com/in/ravi' });
  reply = () => [200, { status: 0, message: 'Invalid API key' }]; assert.match((await api(`/api/c/ravity/contacts/${id}/find`, 'POST', { what: 'phone' })).body.error, /Invalid API key/); assert.equal((await co('ravity', '/find')).sources.easyleadz.used, 0);
  assert.equal((await co('ravity', '/connections/easyleadz/check', 'POST')).ok, false);
  reply = () => [200, { status: 1, message: 'Done', phone1: '9876543210', phone2: '', email: [] }];
  assert.match((await co('ravity', `/contacts/${id}/find`, 'POST', { what: 'phone' })).message, /\+919876543210/); assert.equal(got.at(-1).headers['user-token'], 'e'); assert.equal(new URL(got.at(-1).url, S).searchParams.get('url'), 'https://www.linkedin.com/in/ravi'); assert.equal((await co('ravity', '/find')).sources.easyleadz.used, 1);
});

test('referrals: linked to the customer, who is named only if they agreed', async () => {
  const { id } = await co('rfleet', '/contacts', 'POST', { email: 'happy@cust.example', first_name: 'Happy', last_name: 'Customer', relationship: 'customer', email_consent: 'customer' });
  const a = await co('rfleet', `/contacts/${id}/referral`, 'POST', { first_name: 'Nina', email: 'nina@new.example', use_name: true }); await co('rfleet', `/contacts/${id}/referral`, 'POST', { first_name: 'Omar', email: 'omar@new.example' });
  assert.equal(a.groups[0].playbook, 'referred'); assert.equal((await api(`/api/c/ravity/contacts/${id}/referral`, 'POST', { first_name: 'X', email: 'x@y.example' })).status, 404);
  const k = await co('rfleet', '/campaigns', 'POST', { playbook: 'referred' }); assert.equal((await co('rfleet', `/campaigns/${k.id}`)).ready.counts.people, 2); await co('rfleet', `/campaigns/${k.id}/start`, 'POST');
  const m = Object.fromEntries((await co('rfleet', `/campaigns/${k.id}`)).recent.map(m => [m.first_name, m.body])); assert.match(m.Nina, /Happy Customer suggested/); assert.match(m.Omar, /Someone who knows your work suggested/); assert.doesNotMatch(m.Omar, /Happy/);
  await co('rfleet', `/contacts/${id}`, 'DELETE'); assert.equal((await inCompany(K.rfleet.id, q => q(`select referred_by from contacts where email='nina@new.example'`)))[0].referred_by, null);
});

test('a live campaign waits for the reader\'s working hours', async () => {
  await inCompany(K.ravity.id, async q => {
    await q(`insert into integrations(kind,config) values ('smtp','{}')`);
    const [c] = await q(`insert into contacts(email,country) values ('w@world.example','New Zealand') returning id`), [k] = await q(`insert into campaigns(name,status,mode) values ('w','running','live') returning id`);
    await q(`insert into campaign_steps(campaign_id,position,channel,body) values ($1,1,'call','x')`, [k.id]); await q('insert into enrollments(campaign_id,contact_id) values ($1,$2)', [k.id, c.id]);
  });
  const shut = { ...K.ravity, mode: 'live', settings: { ...K.ravity.settings, window: { ...K.ravity.settings.window, from: '00:00', to: '00:00' } } };
  await engine.runCompany(shut); assert.equal((await co('ravity', '/tasks')).length, 0);
  await inCompany(K.ravity.id, q => q('update enrollments set next_at=now()')); await engine.runCompany(shut, { ignoreWindow: true }); assert.equal((await co('ravity', '/tasks')).length, 1);
});
