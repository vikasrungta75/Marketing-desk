import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import pg from 'pg';

/* A stand-in for Resend, WhatsApp, HubSpot and Buffer, so no test touches a real service. */
const got = []; let reply = () => null;
const stub = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d).on('end', () => {
  const x = { url: q.url, headers: q.headers, body: b && JSON.parse(b) }; got.push(x);
  const [code, out] = reply(x) || [200, { id: `re_${got.length}`, messages: [{ id: `wamid.${got.length}` }] }];
  r.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(out)); }); });
await new Promise(r => stub.listen(0, r));
const S = `http://localhost:${stub.address().port}`;
const base = process.env.TEST_DATABASE_URL || 'postgres://mkt:x@localhost:5433/mkt_test';
Object.assign(process.env, { DATABASE_URL: base, ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'practice-desk-2026', PUBLIC_URL: 'http://desk.test', RESEND_URL: S, WHATSAPP_URL: S, HUBSPOT_URL: S, BUFFER_URL: S, APOLLO_URL: S, HUNTER_URL: S });
delete process.env.ANTHROPIC_API_KEY;
{ const c = new pg.Client(base); await c.connect(); await c.query('drop schema public cascade; create schema public'); await c.end(); }

const { migrate, pool, inCompany, shared } = await import('../src/db.js');
const { seed } = await import('../src/seed/index.js');
const { app, phone } = await import('../src/app.js');
const engine = await import('../src/engine.js');
const { handleMail, readMail } = await import('../src/providers/mailbox.js');
const { seal, open, signContact } = await import('../src/crypto.js');
const { buildEmail } = await import('../src/render.js');
let cookie = '', K = {};
const api = async (path, method = 'GET', body, ck = cookie) => { const r = await app.request(path, { method, headers: { 'content-type': 'application/json', 'x-desk': '1', cookie: ck }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json(), headers: r.headers }; };
const ok = async (...a) => { const r = await api(...a); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const co = (slug, path, ...a) => ok(`/api/c/${slug}${path}`, ...a);
const fresh = async () => { K = Object.fromEntries((await engine.allCompanies()).map(c => [c.slug, c])); return K; };
const run = async slug => { await fresh(); return engine.runCompany(K[slug], { ignoreWindow: true }); };
const soon = (slug, id) => inCompany(K[slug].id, q => q('update enrollments set next_at=now() where campaign_id=$1', [id]));

before(async () => {
  await migrate(); await seed(); await seed(); await fresh();
  const r = await api('/api/login', 'POST', { email: 'admin@example.com', password: 'practice-desk-2026' });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(async () => { stub.close(); await pool.end(); });

test('every playbook is complete, and its fields and audience exist', async () => {
  const { COMPANIES } = await import('../src/seed/companies.js'); const { badFields } = await import('../src/render.js');
  for (const c of COMPANIES) for (const p of c.playbooks) {
    assert.ok(p.trigger === 'form' || c.audiences.some(a => a.key === p.audience), p.key);
    for (const s of p.steps) { assert.deepEqual(badFields((s.subject || '') + s.body), [], p.key); if (s.channel === 'email') assert.ok(s.subject); if (s.channel === 'whatsapp') assert.ok(s.wa_template); }
  }
});

test('one company can never see, change or link to another company', async () => {
  const { id } = await co('ravity', '/contacts', 'POST', { email: 'only@ravity.example', first_name: 'Only' });
  assert.equal((await co('rfleet', '/contacts')).total, 0);
  for (const [m, p] of [['GET', ''], ['PATCH', ''], ['DELETE', ''], ['POST', '/note']]) assert.equal((await api(`/api/c/rfleet/contacts/${id}${p}`, m, m === 'GET' ? undefined : { note: 'x' })).status, m === 'PATCH' ? 404 : 404);
  // Straight at the database, with no company filter in the query at all.
  const tables = (await shared(`select table_name t from information_schema.columns where column_name='company_id' and table_schema='public' and table_name<>'memberships'`)).map(r => r.t);
  assert.equal(tables.length, 14);
  for (const t of tables) for (const slug of ['ravity', 'rfleet']) {
    const rows = await inCompany(K[slug].id, q => q(`select distinct company_id from ${t}`));
    assert.ok(rows.every(r => r.company_id === K[slug].id), `${t} leaks`);
  }
  assert.equal((await inCompany(K.rfleet.id, q => q(`update contacts set notes='x' returning id`))).length, 0);
  await assert.rejects(inCompany(K.rfleet.id, q => q(`insert into contacts(company_id,email) values ($1,'a@b.example')`, [K.ravity.id])), /row-level security/);
  await assert.rejects(inCompany(K.rfleet.id, q => q(`insert into tasks(contact_id,kind,title) values ($1,'other','x')`, [id])), /foreign key/);
  await assert.rejects(inCompany(K.rfleet.id, q => q('select password_hash from users')), /permission denied/);
  assert.equal((await shared('select count(*)::int n from contacts'))[0].n, 0, 'no company chosen means no rows');
  // Two companies may know the same person, separately.
  await co('rfleet', '/contacts', 'POST', { email: 'only@ravity.example' }); assert.equal((await co('rfleet', '/contacts')).total, 1);
});

test('one company cannot open another company\'s keys', () => {
  const s = seal({ a: 1 }, K.ravity.id); assert.deepEqual(open(s, K.ravity.id), { a: 1 }); assert.throws(() => open(s, K.rfleet.id));
});

test('many companies at once on shared connections stay apart', async () => {
  await Promise.all(Array.from({ length: 120 }, async (_, i) => { const k = K[['ravity', 'rfleet', 'rlogistics'][i % 3]]; const r = await inCompany(k.id, q => q('select distinct company_id from audiences')); assert.deepEqual(r, [{ company_id: k.id }]); }));
});

test('sign-in, roles and company access', async () => {
  assert.equal((await api('/api/me', 'GET', undefined, '')).status, 401);
  assert.equal((await api('/api/login', 'POST', { email: 'admin@example.com', password: 'wrong' }, '')).status, 401);
  assert.equal((await app.request('/api/logout', { method: 'POST', headers: { cookie } })).status, 403);
  await ok('/api/team', 'POST', { name: 'Asha', email: 'asha@example.com', password: 'long-enough-pass', role: 'member', companies: ['rfleet'] });
  const ck = (await api('/api/login', 'POST', { email: 'asha@example.com', password: 'long-enough-pass' }, '')).headers.get('set-cookie').split(';')[0];
  assert.deepEqual((await ok('/api/me', 'GET', undefined, ck)).companies.map(c => c.slug), ['rfleet']);
  assert.equal((await api('/api/c/ravity/home', 'GET', undefined, ck)).status, 404);
  assert.equal((await api('/api/c/rfleet/home', 'GET', undefined, ck)).status, 200);
  for (const [p, m] of [['/api/team', 'GET'], ['/api/c/rfleet/mode', 'POST'], ['/api/c/rfleet/connections/resend', 'PUT']]) assert.equal((await api(p, m, m === 'GET' ? undefined : {}, ck)).status, 403);
  const u = (await ok('/api/team')).find(x => x.name === 'Asha'); await ok(`/api/team/${u.id}`, 'PATCH', { active: false });
  assert.equal((await api('/api/me', 'GET', undefined, ck)).status, 401);
});

test('phone numbers and imports', async () => {
  for (const [a, b] of [['98765 43210', '+919876543210'], ['098765-43210', '+919876543210'], ['+44 7776 244931', '+447776244931'], ['', null]]) assert.equal(phone.parse(a), b);
  const rows = [{ email: 'Fleet@One.example', organisation: 'One', industry: 'Logistics', fleet_size: '60', phone: '9876543210' }, { email: 'not-an-email' }, { first_name: 'No address' }, { email: 'fleet@one.example', city: 'Pune', organisation: 'Changed' }];
  const r = await co('rfleet', '/contacts/import', 'POST', { rows, relationship: 'prospect', email_consent: 'none', source: 'Fair' });
  assert.deepEqual([r.added, r.updated, r.bad_total], [1, 1, 2]);
  const [c] = (await co('rfleet', '/contacts?search=one.example')).rows; assert.equal(c.organisation, 'One'); assert.equal(c.city, 'Pune');
  assert.equal((await co('rfleet', '/audiences')).rows.find(a => a.key === 'transporters').count, 1);
});

test('practice mode plays every step and sends nothing', async () => {
  got.length = 0;
  const { id } = await co('rfleet', '/campaigns', 'POST', { playbook: 'mandate' });
  assert.deepEqual(await co('rfleet', `/campaigns/${id}/start`, 'POST'), { mode: 'practice', people: 1 });
  const k = await co('rfleet', `/campaigns/${id}`); assert.equal(k.status, 'finished'); assert.equal(k.sent, 2); // two emails; WhatsApp skipped, no permission
  assert.equal(got.length, 0); assert.equal((await co('rfleet', '/tasks')).length, 0);
  assert.equal((await co('rfleet', '/results?days=90')).funnel.reached, 0);
  assert.equal((await co('rfleet', '/contacts?search=one.example')).rows[0].stage, 'new');
});

test('going live needs the basics', async () => {
  assert.match((await api('/api/c/rfleet/mode', 'POST', { mode: 'live' })).body.error, /Connect a way/);
  assert.match((await api('/api/c/rlogistics/mode', 'POST', { mode: 'live' })).body.error, /launched/);
  await co('rfleet', '/connections/resend', 'PUT', { api_key: 're_secret_key', webhook_secret: `whsec_${Buffer.from('hook').toString('base64')}`, from: 'hello@rfleet.example' });
  const list = await co('rfleet', '/connections'); assert.ok(!JSON.stringify(list).includes('re_secret_key')); assert.equal(list.find(k => k.kind === 'resend').connected, true);
  assert.ok((await co('ravity', '/connections')).every(k => !k.connected));
  assert.ok(!JSON.stringify(await inCompany(K.rfleet.id, q => q('select * from integrations'))).includes('re_secret_key'));
  await co('rfleet', '/mode', 'POST', { mode: 'live' });
});

const live = async (emails, steps) => {
  const rule = { source: [`src-${emails[0]}`] };
  await co('rfleet', '/contacts/import', 'POST', { rows: emails.map(e => ({ email: e, first_name: 'Ravi' })), relationship: 'customer', email_consent: 'customer', source: rule.source[0] });
  const a = await co('rfleet', '/audiences', 'POST', { name: emails[0], rules: rule }), k = await co('rfleet', '/campaigns', 'POST', { name: `Live ${emails[0]}` });
  await co('rfleet', `/campaigns/${k.id}`, 'PUT', { name: `Live ${emails[0]}`, goal: '', trigger: 'audience', audience_id: a.id, steps });
  return k.id;
};
const two = [{ channel: 'email', delay_days: 0, subject: 'Hi {{first_name}}', body: 'See https://rfleet.ai/demo now.\n\n{{sender}}' }, { channel: 'email', delay_days: 3, subject: 'Again', body: 'Second' }];
const hook = async (type, email_id, extra = {}, good = true) => { const raw = JSON.stringify({ type, data: { email_id, ...extra } }), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', good ? 'hook' : 'nope').update(`m1.${t}.${raw}`).digest('base64');
  return (await app.request('/hooks/rfleet/resend', { method: 'POST', headers: { 'svix-id': 'm1', 'svix-timestamp': String(t), 'svix-signature': `v1,${sig}` }, body: raw })).status; };

test('a live email is sent once, tracked, and stops on a reply', async () => {
  got.length = 0;
  const id = await live(['cust@fleet.example'], two); await co('rfleet', `/campaigns/${id}/start`, 'POST');
  await Promise.all([run('rfleet'), run('rfleet'), run('rfleet')]);
  assert.equal(got.length, 1); const m = got[0];
  assert.equal(m.headers.authorization, 'Bearer re_secret_key'); assert.ok(m.headers['idempotency-key']); assert.equal(m.body.subject, 'Hi Ravi');
  assert.match(m.body.text, /https:\/\/rfleet\.ai\/demo\?utm_source=email&utm_medium=campaign&utm_campaign=live-cust-fleet-example now\./);
  assert.match(m.body.text, /HSR Layout[\s\S]*Stop these emails: http:\/\/desk\.test\/u\/rfleet\//); assert.equal(m.body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.equal(await hook('email.clicked', 're_1', {}, false), 401); assert.equal(await hook('email.delivered', 're_1'), 200); assert.equal(await hook('email.clicked', 're_1'), 200);
  let k = await co('rfleet', `/campaigns/${id}`); assert.deepEqual([k.delivered, k.clicked, k.active], [1, 1, 1]);
  // The same person writes back: nothing more goes out, and a task appears.
  const raw = 'From: Ravi <cust@fleet.example>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nYes, call me \u20b9.\r\n\r\nOn Mon, 1 Jan 2027 RFleet wrote:\r\n> See the demo';
  const mail = { from: 'Cust@fleet.example', subject: 'Re: Hi', id: '<r1@x>', raw: Buffer.from(raw).toString('latin1') };
  assert.equal(await inCompany(K.rfleet.id, q => handleMail(q, mail)), 'reply'); assert.equal(await inCompany(K.rfleet.id, q => handleMail(q, mail)), 'seen');
  assert.equal(await inCompany(K.ravity.id, q => handleMail(q, mail)), 'ignored');
  await soon('rfleet', id); await run('rfleet'); assert.equal(got.length, 1);
  k = await co('rfleet', `/campaigns/${id}`); assert.deepEqual([k.replied, k.active], [1, 0]);
  const t = (await co('rfleet', '/tasks')).filter(t => t.kind === 'reply'); assert.equal(t.length, 1); assert.equal(t[0].body, 'Yes, call me ₹.');
  await co('rfleet', `/tasks/${t[0].id}/done`, 'POST', { outcome: 'meeting' }); assert.equal((await co('rfleet', '/results?days=30')).funnel.meetings, 1);
});

test('opting out works from the email, and only a click on the button counts', async () => {
  got.length = 0;
  const id = await live(['stop@fleet.example'], two); await co('rfleet', `/campaigns/${id}/start`, 'POST'); await run('rfleet');
  const path = new URL(got[0].body.text.match(/http:\/\/desk\.test\/u\/\S+/)[0]).pathname;
  assert.equal((await app.request(path)).status, 200); assert.equal((await co('rfleet', '/opt-outs')).length, 0);
  assert.equal((await app.request(path.replace('/rfleet/', '/ravity/'), { method: 'POST' })).status, 404);
  assert.equal((await app.request(path, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 200);
  assert.equal((await co('rfleet', '/opt-outs')).length, 1);
  await soon('rfleet', id); await run('rfleet'); assert.equal(got.length, 1);
  await co('rfleet', '/contacts/import', 'POST', { rows: [{ email: 'stop@fleet.example' }], relationship: 'customer', email_consent: 'opted_in', source: 'again' });
  assert.equal((await co('rfleet', '/opt-outs')).length, 1, 'an import never re-subscribes');
});

test('a bad key waits, a bad address fails, an unclear answer is never repeated', async () => {
  got.length = 0; reply = () => [401, { message: 'API key is invalid' }];
  let id = await live(['k@fleet.example'], two); await co('rfleet', `/campaigns/${id}/start`, 'POST'); await run('rfleet');
  let k = await co('rfleet', `/campaigns/${id}`); assert.deepEqual([k.sent, k.active], [0, 1]); assert.equal((await co('rfleet', '/home')).problems[0].last_error, 'Resend: API key is invalid');
  reply = () => null; await soon('rfleet', id); await run('rfleet'); assert.equal((await co('rfleet', `/campaigns/${id}`)).sent, 1);
  reply = () => [422, { message: 'Invalid to' }]; id = await live(['f@fleet.example'], two); await co('rfleet', `/campaigns/${id}/start`, 'POST'); await run('rfleet');
  assert.equal((await co('rfleet', `/campaigns/${id}`)).recent[0].status, 'failed');
  reply = () => [500, { message: 'oops' }]; id = await live(['u@fleet.example'], two); await co('rfleet', `/campaigns/${id}/start`, 'POST'); got.length = 0; await run('rfleet'); await run('rfleet');
  assert.equal((await co('rfleet', `/campaigns/${id}`)).recent[0].status, 'unknown'); assert.equal(got.length, 1); reply = () => null;
});

test('new prospects never go through Resend, and daily limits hold', async () => {
  got.length = 0;
  await co('rfleet', '/contacts/import', 'POST', { rows: [{ email: 'cold@new.example' }], relationship: 'prospect', email_consent: 'none', source: 'cold' });
  const a = await co('rfleet', '/audiences', 'POST', { name: 'cold', rules: { source: ['cold'] } }), k = await co('rfleet', '/campaigns', 'POST', {});
  await co('rfleet', `/campaigns/${k.id}`, 'PUT', { name: 'Cold', goal: '', trigger: 'audience', audience_id: a.id, steps: two });
  assert.match((await api(`/api/c/rfleet/campaigns/${k.id}/start`, 'POST')).body.error, /outreach mailbox/); assert.equal(got.length, 0);
  const s = (await co('rfleet', '/settings')).settings; await co('rfleet', '/settings', 'PUT', { settings: { ...s, caps: { ...s.caps, resend: 1 } } });
  const id = await live(['cap@fleet.example'], two); await co('rfleet', `/campaigns/${id}/start`, 'POST'); await run('rfleet'); assert.equal(got.length, 0);
  await co('rfleet', '/settings', 'PUT', { settings: s }); await fresh();
});

test('new prospects are emailed from the mailbox, spaced out', async () => {
  const mails = []; const { default: net } = await import('node:net');
  const srv = net.createServer(s => { let data = false, buf = ''; s.write('220 x\r\n'); s.on('error', () => {}); s.on('data', d => { buf += d; let i;
    while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) { if (l === '.') { data = false; s.write('250 ok\r\n'); } else mails[mails.length - 1] += l + '\n'; continue; }
      if (/^EHLO/.test(l)) s.write('250-x\r\n250 AUTH PLAIN\r\n'); else if (/^AUTH/.test(l)) s.write('235 ok\r\n'); else if (l === 'DATA') { data = true; mails.push(''); s.write('354 go\r\n'); } else if (l === 'QUIT') s.end('221 bye\r\n'); else s.write('250 ok\r\n'); } }); });
  await new Promise(r => srv.listen(0, r));
  await co('rfleet', '/connections/smtp', 'PUT', { host: 'localhost', port: String(srv.address().port), user: 'vikas@rfleet.example', password: 'pw' });
  await co('rfleet', '/contacts', 'POST', { email: 'cold2@new.example', source: 'cold' }); await fresh(); got.length = 0;
  const k = (await co('rfleet', '/campaigns')).find(k => k.name === 'Cold'); await co('rfleet', `/campaigns/${k.id}/start`, 'POST'); await run('rfleet');
  assert.equal(mails.length, 1, 'the second waits its turn'); assert.equal(got.length, 0); assert.match(mails[0], /From: .*vikas@rfleet\.example/); assert.match(mails[0], /List-Unsubscribe-Post/); assert.doesNotMatch(mails[0], /text\/html/);
  srv.close();
});

test('nothing is sent outside working hours', () => {
  const w = K.rfleet.settings.window; assert.equal(engine.windowOpen(w, new Date('2027-01-04T05:00:00Z')), true); // Monday 10:30 in India
  assert.equal(engine.windowOpen(w, new Date('2027-01-04T13:00:00Z')), false); assert.equal(engine.windowOpen(w, new Date('2027-01-03T06:00:00Z')), false);
});

test('WhatsApp: permission, template blanks, replies and STOP', async () => {
  await co('rfleet', '/connections/whatsapp', 'PUT', { phone_number_id: '111', token: 'tok', app_secret: 'app', verify_token: 'hello' });
  assert.equal(await (await app.request('/hooks/rfleet/whatsapp?hub.verify_token=hello&hub.challenge=42')).text(), '42');
  await co('rfleet', '/contacts', 'POST', { phone: '9000000001', first_name: 'Meena', whatsapp_consent: true, source: 'wa' }); await co('rfleet', '/contacts', 'POST', { phone: '9000000002', source: 'wa' });
  const a = await co('rfleet', '/audiences', 'POST', { name: 'wa', rules: { source: ['wa'] } }), k = await co('rfleet', '/campaigns', 'POST', {});
  await co('rfleet', `/campaigns/${k.id}`, 'PUT', { name: 'WA', goal: '', trigger: 'audience', audience_id: a.id, steps: [{ channel: 'whatsapp', delay_days: 0, body: 'Hi {{first_name|there}} from {{company}}', wa_template: 'hello_fleet' }] });
  got.length = 0; await co('rfleet', `/campaigns/${k.id}/start`, 'POST'); await run('rfleet');
  assert.equal(got.length, 1); assert.equal(got[0].url, '/111/messages'); assert.deepEqual(got[0].body.template.components[0].parameters.map(p => p.text), ['Meena', 'RFleet']); assert.equal(got[0].body.to, '919000000001');
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '111' }, messages: [{ id: 'w1', from: '919000000001', type: 'text', text: { body: 'STOP' } }] } }] }] });
  const send = s => app.request('/hooks/rfleet/whatsapp', { method: 'POST', headers: { 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', s).update(raw).digest('hex')}` }, body: raw });
  assert.equal((await send('bad')).status, 401); assert.equal((await send('app')).status, 200);
  assert.ok((await co('rfleet', '/opt-outs')).some(x => x.channel === 'whatsapp' && x.address === '+919000000001'));
});

test('HubSpot: only the chosen list comes in, opt-outs are kept', async () => {
  await co('ravity', '/connections/hubspot', 'PUT', { token: 'pat', list_id: '7' }); got.length = 0;
  reply = x => x.url.includes('memberships') ? [200, { results: [{ recordId: 1 }, { recordId: 2 }] }] : [200, { results: [
    { id: '1', properties: { email: 'Head@OEM.example', firstname: 'Dev', jobtitle: 'Head of Quality', lifecyclestage: 'lead' } }, { id: '2', properties: { email: 'c@oem.example', lifecyclestage: 'customer', hs_email_optout: 'true' } }] }];
  const r = await co('ravity', '/hubspot/sync', 'POST'); assert.deepEqual([r.added, r.more], [2, false]); assert.match(got[0].url, /lists\/7\/memberships/);
  assert.equal((await co('ravity', '/hubspot/sync', 'POST')).updated, 2); reply = () => null;
  assert.equal((await co('ravity', '/audiences')).rows.find(a => a.key === 'quality').count, 1); assert.equal((await co('ravity', '/opt-outs'))[0].address, 'c@oem.example'); assert.equal((await co('rfleet', '/contacts?search=oem.example')).total, 0);
});

/* ---------- find new people: answers shaped like the examples in the Apollo and Hunter documentation ---------- */
const apolloPerson = (id, x = {}) => ({ id, first_name: 'Asha', last_name: `Rao${id}`, title: 'Fleet Manager', email: `asha${id}@roadlines.example`, email_status: 'verified', linkedin_url: `http://www.linkedin.com/in/asha-${id}`, city: 'Pune', country: 'India', organization: { name: 'Roadlines', primary_domain: 'roadlines.example', industry: 'transportation/trucking/railroad' }, ...x });
const apollo = people => x => { const u = new URL(x.url, S);
  if (u.pathname.endsWith('/auth/health')) return [200, { healthy: true, is_logged_in: true }];
  if (u.pathname.endsWith('/api_search')) return [200, { total_entries: 60, people: Object.keys(people).map(id => ({ id, first_name: 'Asha', last_name_obfuscated: 'R***o', title: 'Fleet Manager', has_email: true, has_direct_phone: 'Yes', organization: { name: 'Roadlines' } })) }];
  if (u.pathname.endsWith('/people/match')) return [200, { person: people[u.searchParams.get('id')] ?? null }]; };

test('finding people: searching is free, adding uses credits, and only confirmed emails can be mailed', async () => {
  assert.match((await api('/api/c/rfleet/find/people', 'POST', { titles: ['Owner'] })).body.error, /Connect Apollo/);
  await co('rfleet', '/connections/apollo', 'PUT', { api_key: 'apollo-secret', monthly_limit: '4' });
  reply = apollo({ p1: apolloPerson('p1'), p2: apolloPerson('p2', { email_status: 'unavailable' }), p3: null, p4: apolloPerson('p4'), p5: apolloPerson('p5') });
  assert.equal((await co('rfleet', '/connections/apollo/check', 'POST')).ok, true);
  const g = await co('rfleet', '/find'), t = g.targets.find(t => t.key === 'transporters'); got.length = 0;
  const r = await co('rfleet', '/find/people', 'POST', { titles: t.titles, industries: t.industries, locations: t.locations, sizes: t.sizes, domains: ['https://www.Roadlines.example/about'] });
  assert.equal(r.total, 60); assert.equal(r.people[0].last_name, 'R***o');
  const u = new URL(got[0].url, S); assert.equal(got[0].headers['x-api-key'], 'apollo-secret'); assert.deepEqual(u.searchParams.getAll('person_titles[]'), t.titles); assert.deepEqual(u.searchParams.getAll('q_organization_domains_list[]'), ['roadlines.example']); assert.deepEqual(u.searchParams.getAll('contact_email_status[]'), ['verified']);
  assert.equal((await co('rfleet', '/find')).sources.apollo.used, 0);

  let s = await co('rfleet', '/find/people/save', 'POST', { ids: ['p1', 'p2', 'p3'], group: 'transporters' });
  assert.deepEqual([s.added, s.no_email, s.nothing, s.groups[0].playbook], [2, 1, 1, 'mandate']); assert.equal((await co('rfleet', '/find')).sources.apollo.used, 2);
  const [c] = (await co('rfleet', '/contacts?search=ashap1')).rows; assert.deepEqual([c.industry, c.relationship, c.email_consent, c.source], ['Logistics', 'prospect', 'none', 'Apollo']);
  const p2 = (await co('rfleet', '/contacts?search=Raop2')).rows[0]; assert.equal(p2.email, null); assert.match((await co('rfleet', `/contacts/${p2.id}`)).history.map(h => h.detail).join(), /could not confirm/);
  assert.equal((await co('ravity', '/contacts?search=Roadlines')).total, 0); assert.equal((await co('ravity', '/find')).sources.apollo.used, 0);

  got.length = 0; s = await co('rfleet', '/find/people/save', 'POST', { ids: ['p1'], group: 'transporters' }); assert.deepEqual([s.already, got.length], [1, 0], 'nobody is paid for twice');
  await co('rfleet', '/contacts', 'POST', { linkedin_url: 'https://linkedin.com/in/asha-p4/', first_name: 'Asha' }); // the same person, typed in by hand
  s = await co('rfleet', '/find/people/save', 'POST', { ids: ['p4'], group: 'transporters' }); assert.deepEqual([s.added, s.already], [0, 1]); assert.equal((await co('rfleet', '/contacts?search=ashap4')).total, 1);
  const k = await co('rfleet', '/campaigns', 'POST', { playbook: s.groups[0].playbook, audience_id: s.groups[0].audience_id }); assert.equal((await co('rfleet', `/campaigns/${k.id}`)).ready.counts.people, 3);
});

test('the monthly credit limit holds, also when several people press at once', async () => {
  const many = Object.fromEntries(['q1', 'q2', 'q3', 'q4'].map(id => [id, apolloPerson(id)])); reply = apollo(many);
  const all = await Promise.all(Object.keys(many).map(id => co('rfleet', '/find/people/save', 'POST', { ids: [id] })));
  assert.equal(all.reduce((n, r) => n + r.added, 0), 1); assert.match(all.find(r => r.stopped).stopped, /limit of 4 Apollo credits/); assert.equal((await co('rfleet', '/find')).sources.apollo.used, 4);
  await co('rfleet', '/connections/apollo', 'PUT', { monthly_limit: '100' });
  reply = () => [429, { error: 'The maximum number of api calls allowed is 600 times per hour.' }]; const r = await co('rfleet', '/find/people/save', 'POST', { ids: ['z1'] }); assert.match(r.stopped, /600 times per hour/); assert.equal((await co('rfleet', '/find')).sources.apollo.used, 4);
  reply = () => [403, { error: 'no', error_code: 'API_INACCESSIBLE' }]; assert.match((await api('/api/c/rfleet/find/people', 'POST', { titles: ['Owner'] })).body.error, /master API key/); reply = () => null;
});

test('phone numbers arrive later without a public address, and never count as WhatsApp permission', async () => {
  const { finishPhones } = await import('../src/find.js'), [c] = (await co('rfleet', '/contacts?search=ashap1')).rows; let ready = false; got.length = 0;
  reply = x => x.url.includes('/people/match') ? [200, { person: apolloPerson('p1'), request_id: 1, request_id_str: '-812345678901234567', phone_enrichment: { status: 'pending', request_id: 'no' } }]
    : ready ? [200, { request_type: 'phone', webhook_result: { status: 'success', people: [{ id: 'p1', phone_numbers: [{ sanitized_number: '+912040000000', type_cd: 'work_hq' }, { sanitized_number: '+919812345678', type_cd: 'mobile', status_cd: 'valid_number' }] }] } }] : [404, { error_code: 'WEBHOOK_RESULT.NOT_FOUND.RESULT_PENDING', retry_after_seconds: 30 }];
  assert.equal((await co('rfleet', `/contacts/${c.id}/find`, 'POST', { what: 'phone' })).waiting, true); assert.match(got[0].url, /poll_only=true/); assert.doesNotMatch(got[0].url, /webhook_url/);
  await finishPhones(K.rfleet); let p = await co('rfleet', `/contacts/${c.id}`); assert.deepEqual([p.phone_waiting, p.contact.phone], [true, null]);
  ready = true; await finishPhones(K.rfleet); await finishPhones(K.rfleet); p = await co('rfleet', `/contacts/${c.id}`); reply = () => null;
  assert.equal(got.at(-1).url, '/api/v1/webhook_result/-812345678901234567'); assert.deepEqual([p.phone_waiting, p.contact.phone, p.contact.whatsapp_consent], [false, '+919812345678', false]);
});

test('Hunter: companies from a sentence, people from a web address, one missing email', async () => {
  await co('ravity', '/connections/hunter', 'PUT', { api_key: 'h' }); got.length = 0;
  reply = x => x.url.startsWith('/v2/discover') ? [200, { data: [{ domain: 'northwind.example', organization: 'Northwind Motors', emails_count: { personal: 23, generic: 5, total: 28 } }] }]
    : x.url.startsWith('/v2/domain-search') ? [200, { data: { organization: 'Northwind Motors', emails: [{ value: 'Dev@northwind.example', first_name: 'Dev', last_name: 'Shah', position: 'Head of Quality', linkedin: null, phone_number: null, verification: { status: 'valid' } }, { value: 'x@northwind.example', first_name: 'X', last_name: 'Y', position: null, linkedin: null, phone_number: null, verification: { status: 'accept_all' } }] }, meta: { results: 23 } }]
    : [200, { data: { email: 'mira@northwind.example', score: 97, verification: { status: 'valid' } } }];
  assert.deepEqual(await co('ravity', '/find/companies', 'POST', { query: 'Car makers in India' }), [{ domain: 'northwind.example', name: 'Northwind Motors', people: 23 }]); assert.deepEqual(got[0].body, { query: 'Car makers in India' });
  const r = await co('ravity', '/find/company', 'POST', { domain: 'https://www.northwind.example/en' }); assert.equal((await co('ravity', '/find')).sources.hunter.used, 1); assert.deepEqual(r.people.map(p => p.confirmed), [true, false]);
  const s = await co('ravity', '/find/company/save', 'POST', { people: r.people, group: 'quality' }); assert.deepEqual([s.added, s.nothing], [1, 1]); assert.ok((await co('ravity', '/contacts?search=dev@northwind')).total);
  const { id } = await co('ravity', '/contacts', 'POST', { first_name: 'Mira', last_name: 'Sen', organisation: 'Northwind Motors', linkedin_url: 'https://www.linkedin.com/in/mira' });
  assert.match((await co('ravity', `/contacts/${id}/find`, 'POST', { what: 'email' })).message, /Found mira@/); assert.match(got.at(-1).url, /company=Northwind\+Motors/);
  assert.equal((await api(`/api/c/rfleet/contacts/${id}/find`, 'POST', { what: 'email' })).status, 404); reply = () => null;
});

test('every group to look for has a real playbook, and its people land in its audience', async () => {
  const { TARGETS } = await import('../src/seed/targets.js'), { playbooks } = await import('../src/seed/index.js');
  for (const [slug, list] of Object.entries(TARGETS)) for (const t of list) { assert.ok(playbooks(slug).some(p => p.key === t.playbook), t.key); assert.ok(t.titles.length && t.sizes.every(s => /^\d+,\d+$/.test(s))); }
});

test('the lead form makes a contact, a task and starts the welcome campaign', async () => {
  const w = await co('rfleet', '/campaigns', 'POST', { playbook: 'welcome' }), k = await co('rfleet', `/campaigns/${w.id}`);
  await co('rfleet', `/campaigns/${w.id}`, 'PUT', { name: k.name, goal: '', trigger: 'form', audience_id: null, steps: [two[0]] }); await co('rfleet', `/campaigns/${w.id}/start`, 'POST');
  const post = b => app.request('/f/rfleet', { method: 'POST', body: new URLSearchParams(b), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  got.length = 0; const good = { email: 'lead@new.example', first_name: '<b>Lee', organisation: 'Lee Co', fleet_size: '12', email_ok: 'yes', utm_source: 'linkedin' };
  const page = await (await post(good)).text(); assert.match(page, /&lt;b&gt;Lee/); assert.equal((await post({ email: 'x' })).status, 400); await post({ ...good, email: 'bot@new.example', website_url: 'spam' });
  await run('rfleet'); assert.equal(got.length, 1); assert.equal((await co('rfleet', '/tasks')).filter(t => t.kind === 'lead').length, 1);
  const l = (await co('rfleet', '/contacts?search=new.example')).rows; assert.ok(l.some(c => c.email === 'lead@new.example' && c.source === 'linkedin')); assert.ok(!l.some(c => c.email === 'bot@new.example'));
});

test('approved posts go to the right Buffer channel once', async () => {
  await co('rfleet', '/connections/buffer', 'PUT', { token: 'b', linkedin: 'ch1' }); const at = new Date(Date.now() + 864e5).toISOString();
  assert.equal((await api('/api/c/rfleet/posts', 'POST', { network: 'linkedin', body: 'x', scheduled_at: null, status: 'approved' })).status, 400);
  await co('rfleet', '/posts', 'POST', { network: 'linkedin', body: 'Hello', scheduled_at: at, status: 'approved' });
  got.length = 0; reply = () => [200, { data: { createPost: { post: { id: 'p1' } } } }]; await fresh(); await engine.publishDue(K.rfleet); await engine.publishDue(K.rfleet); reply = () => null;
  assert.equal(got.length, 1); assert.equal(got[0].body.variables.input.channelId, 'ch1'); assert.equal((await co('rfleet', '/posts')).find(p => p.body === 'Hello').status, 'handed_over');
});

test('reading email: replies, out-of-office and bounces', async () => {
  const multi = 'Content-Type: multipart/alternative; boundary="b1"\r\n\r\n--b1\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nCaf=C3=A9 at 5=\r\n pm\r\n--b1\r\nContent-Type: text/html\r\n\r\n<p>x</p>\r\n--b1--';
  assert.equal(readMail(multi).text, 'Café at 5 pm'); assert.equal(readMail('Auto-Submitted: auto-replied\r\n\r\nAway').auto, true);
  await inCompany(K.rfleet.id, async q => {
    const [c] = await q(`select id from contacts where email='cold@new.example'`); await q(`insert into messages(contact_id,channel,provider,provider_id,status) values ($1,'email','smtp','<s1>','sent')`, [c.id]);
    const b = 'Content-Type: text/plain\r\n\r\nFinal-Recipient: rfc822; cold@new.example\r\nAction: failed\r\nStatus: 5.1.1';
    assert.equal(await handleMail(q, { from: 'mailer-daemon@google.example', subject: '', id: 'b', raw: b.replace('failed', 'delayed').replace('5.1.1', '4.4.1') }), 'ignored');
    assert.equal(await handleMail(q, { from: 'mailer-daemon@google.example', subject: '', id: 'b', raw: b }), 'bounce');
    assert.equal((await q(`select reason from suppressions where address='cold@new.example'`))[0].reason, 'bounced');
  });
});

test('email html is escaped', () => {
  const m = buildEmail({ company: K.rfleet, contact: { id: 'x', first_name: '<script>' }, campaign: { name: 'a' }, subject: 's', body: 'Hi {{first_name}} https://rfleet.ai/?a=1&b=2' });
  assert.ok(!m.html.includes('<script>')); assert.match(m.html, /href="https:\/\/rfleet\.ai\/\?a=1&amp;b=2&amp;utm/); assert.ok(signContact(K.rfleet.id, 'x'));
});

test('deleting a contact keeps the address blocked', async () => {
  const [c] = (await co('rfleet', '/contacts?search=lead@new')).rows; await co('rfleet', `/contacts/${c.id}`, 'DELETE');
  assert.equal((await co('rfleet', '/contacts?search=lead@new')).total, 0); assert.ok((await co('rfleet', '/opt-outs')).some(o => o.address === 'lead@new.example'));
});

test('a copy on a desktop cannot go live, because opt-out links would not work', async () => {
  const { config } = await import('../src/config.js');
  assert.equal(config.local, false);
  config.local = true;
  try { const r = await api('/api/c/ravity/mode', 'POST', { mode: 'live' }); assert.equal(r.status, 400); assert.match(r.body.error, /online/); }
  finally { config.local = false; }
});
