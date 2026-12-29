import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import pg from 'pg';

/* A stand-in for Microsoft sign-in and Microsoft Graph, shaped like the examples in their documentation. */
const got = []; let reply = () => null, n = 0, refresh = 0;
const box = { page: [], marked: [], raw: {} };
const stub = http.createServer((q, r) => { let b = ''; q.on('data', d => b += d).on('end', () => {
  const type = q.headers['content-type'] || '', url = decodeURIComponent(q.url);
  const x = { method: q.method, url, headers: q.headers, body: !b ? null : type.includes('json') ? JSON.parse(b) : type.includes('form') ? Object.fromEntries(new URLSearchParams(b)) : Buffer.from(b, 'base64').toString() }; got.push(x);
  const send = (code, out) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(typeof out === 'string' ? out : JSON.stringify(out)); };
  const odd = reply(x); if (odd) return send(...odd);
  if (url.endsWith('/token')) return send(200, { access_token: `at${++refresh}`, refresh_token: `rt${refresh}`, expires_in: 3600 });
  if (url.startsWith('/me?')) return send(200, { mail: 'Vikas@rfleet.example', userPrincipalName: 'v@x' });
  if (url.includes('/$value')) return send(200, box.raw[url.match(/messages\/([^/]+)/)[1]]);
  if (url.includes('delta')) { const p = box.page; box.page = []; return send(200, { value: p, '@odata.deltaLink': `${S}/me/mailFolders/inbox/messages/delta?$deltatoken=${++n}` }); }
  if (url.includes('categories/any')) return send(200, { value: box.marked });
  if (/\/createReply$/.test(url)) return send(201, { id: `draft${++n}`, body: { contentType: 'html', content: '<html><body lang="en">OLD</body></html>' } });
  if (/\/send$|sendMail$/.test(url)) return send(202, '');
  if (q.method === 'PATCH') return send(200, { id: url.split('/').at(-1) });
  if (/\/messages$/.test(url)) return send(201, { id: `draft${++n}` });
  send(200, { id: 'inbox' }); }); });
await new Promise(r => stub.listen(0, r));
const S = `http://localhost:${stub.address().port}`, base = process.env.TEST_DATABASE_URL || 'postgres://mkt:x@localhost:5433/mkt_test';
Object.assign(process.env, { DATABASE_URL: base, ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'practice-desk-2026', PUBLIC_URL: 'http://desk.test', MICROSOFT_LOGIN_URL: S, GRAPH_URL: S, RESEND_URL: S });
{ const c = new pg.Client(base); await c.connect(); await c.query('drop schema public cascade; create schema public'); await c.end(); }
const { migrate, pool, inCompany } = await import('../src/db.js');
const { seed } = await import('../src/seed/index.js');
const { app } = await import('../src/app.js');
const engine = await import('../src/engine.js');
const { mailLeads, readMicrosoft } = await import('../src/leads.js');
let cookie = '', K = {};
const api = async (path, method = 'GET', body, ck = cookie) => { const r = await app.request(path, { method, headers: { 'content-type': 'application/json', 'x-desk': '1', cookie: ck }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const co = async (slug, path, ...a) => { const r = await api(`/api/c/${slug}${path}`, ...a); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const fresh = async () => { K = Object.fromEntries((await engine.allCompanies()).map(c => [c.slug, c])); };
const login = async (email, password) => (await app.request('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-desk': '1' }, body: JSON.stringify({ email, password }) })).headers.get('set-cookie').split(';')[0];
const notes = () => got.filter(x => x.url.endsWith('/sendMail')).map(x => x.body.message);
const mail = (id, from, text, extra = '') => { box.raw[id] = `From: ${from}\r\n${extra}Content-Type: text/plain\r\n\r\n${text}`; return { id, subject: 'Hello', from: { emailAddress: { address: from, name: 'Rao, Asha' } }, isDraft: false, webLink: `https://outlook.office365.com/owa/?ItemID=${id}` }; };
const APP = { tenant: 'contoso-tenant', client_id: 'app-1' };
before(async () => { await migrate(); await seed(); await fresh(); cookie = await login('admin@example.com', 'practice-desk-2026'); });
after(async () => { stub.close(); await pool.end(); });

test('signing in: protected, tied to one person and one company, and the keys stay hidden', async () => {
  assert.match((await api('/api/c/rfleet/connections/microsoft', 'PUT', { tenant: 'a/../b', client_id: 'x-1' })).body.error, /letters, numbers/);
  await co('rfleet', '/connections/microsoft', 'PUT', APP);
  assert.match((await co('rfleet', '/connections/microsoft/check', 'POST')).error, /Sign in with Microsoft/);
  assert.equal((await engine.connected((t, p) => inCompany(K.rfleet.id, q => q(t, p)))).has('microsoft'), false, 'saved is not yet connected');
  const url = new URL((await co('rfleet', '/connections/microsoft/sign-in', 'POST')).url), state = url.searchParams.get('state');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://desk.test/oauth/microsoft'); assert.doesNotMatch(url.searchParams.get('scope'), /Shared/);
  const back = (q, ck = cookie) => app.request(`/oauth/microsoft?${q}`, { headers: { cookie: ck } });
  await api('/api/team', 'POST', { name: 'Two', email: 'two@example.com', password: 'practice-desk-2026', role: 'admin', companies: ['rfleet'] });
  const other = await login('two@example.com', 'practice-desk-2026');
  assert.equal((await back(`code=c&state=${state}`, other)).status, 400); assert.equal((await back(`code=c&state=${state}`, '')).status, 400); assert.equal((await back('code=c&state=guess')).status, 400);
  got.length = 0; const r = await back(`code=c1&state=${state}`); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/#/rfleet/settings/connections');
  const t = got[0].body; assert.equal(crypto.createHash('sha256').update(t.code_verifier).digest('base64url'), url.searchParams.get('code_challenge')); assert.equal(t.client_secret, undefined);
  assert.equal((await back(`code=c1&state=${state}`)).status, 400, 'works once');
  const list = await co('rfleet', '/connections'), m = list.find(k => k.kind === 'microsoft'); assert.deepEqual([m.status, m.config.account], ['ok', 'vikas@rfleet.example']); assert.doesNotMatch(JSON.stringify(list), /rt1|at1/);
  assert.equal((await co('ravity', '/connections')).find(k => k.kind === 'microsoft').connected, false);
  const u2 = new URL((await co('ravity', '/connections/microsoft/sign-in', 'POST').catch(() => ({ url: 'http://none' }))).url); assert.equal(u2.host, 'none');
  await co('rfleet', '/connections/microsoft', 'PUT', { ...APP, leads: 'on' }); assert.equal((await co('rfleet', '/connections/microsoft/check', 'POST')).ok, true, 'editing keeps the sign-in');
});

test('an administrator still has to approve: the page says so', async () => {
  const s = new URL((await co('rfleet', '/connections/microsoft/sign-in', 'POST')).url).searchParams.get('state');
  const r = await app.request(`/oauth/microsoft?error=access_denied&error_description=${encodeURIComponent('AADSTS90094: Admin consent is required')}&state=${s}`, { headers: { cookie } });
  assert.equal(r.status, 400); assert.match(await r.text(), /Grant admin consent/);
});

test('every new lead reaches the mailbox once, in practice mode too, and only its own company', async () => {
  await co('rfleet', '/contacts', 'POST', { email: 'one@fleet.example', first_name: 'One', source: 'Apollo' });
  await co('rfleet', '/contacts/import', 'POST', { rows: Array.from({ length: 5 }, (_, i) => ({ email: `l${i}@fair.example`, first_name: i ? 'Lee' : '=HYPERLINK("x")', phone: `+9198765432${10 + i}`, job_title: i === 4 ? 'Fleet Manager' : '' })), relationship: 'prospect', email_consent: 'none', source: 'Fair' });
  await co('rfleet', '/contacts', 'POST', { email: 'old@customer.example', relationship: 'customer' }); await co('ravity', '/contacts', 'POST', { email: 'secret@oem.example' });
  got.length = 0; assert.equal(await mailLeads(K.rfleet), 0, 'waits a moment so one import is one email');
  assert.equal(await mailLeads(K.rfleet, { settle: 0 }), 6); assert.equal(await mailLeads(K.rfleet, { settle: 0 }), 0); assert.equal(await mailLeads(K.ravity, { settle: 0 }), 0);
  const m = notes(); assert.equal(m.length, 2); assert.equal(m[0].subject, '[RFleet lead] One came from Apollo'); assert.equal(m[0].toRecipients[0].emailAddress.address, 'vikas@rfleet.example'); assert.equal(m[0].replyTo[0].emailAddress.address, 'one@fleet.example');
  assert.match(m[1].subject, /5 new from Fair/); const csv = Buffer.from(m[1].attachments[0].contentBytes, 'base64').toString(); assert.match(csv, /"'=HYPERLINK/); assert.match(csv, /,\+919876543214,/); assert.match(csv.split('\r\n')[1], /Fleet Manager/, 'best fit first');
  assert.doesNotMatch(JSON.stringify(m), /customer\.example|oem\.example/);
});

test('a form request goes out at once, again for a known customer, and is never lost', async () => {
  const post = b => app.request('/f/rfleet', { method: 'POST', body: new URLSearchParams(b), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  await post({ email: 'old@customer.example', first_name: '<img src=x>', organisation: 'Old Co', message: 'Need 40 cameras <b>' }); got.length = 0;
  reply = x => x.url.endsWith('/sendMail') ? [503, { error: { message: 'busy' } }] : null; assert.equal(await mailLeads(K.rfleet), 0); reply = () => null;
  assert.match((await co('rfleet', '/home')).problems[0].last_error, /busy/); got.length = 0;
  assert.equal(await mailLeads(K.rfleet), 1); const [m] = notes(); assert.equal(m.importance, 'high'); assert.match(m.html ?? m.body.content, /Need 40 cameras &lt;b&gt;/); assert.doesNotMatch(m.body.content, /<img/);
});

test('reading: only people we know, bounces and marked emails; nothing twice', async () => {
  await readMicrosoft(K.rfleet); got.length = 0;
  box.page = [mail('m1', 'one@fleet.example', 'Yes, call me'), mail('m2', 'bank@private.example', 'Your statement'), mail('m3', 'vikas@rfleet.example', 'note'), { id: 'gone', '@removed': { reason: 'deleted' } }];
  await readMicrosoft(K.rfleet); assert.ok(!got.some(x => x.url.includes('m2')), 'a stranger\'s email is not even opened');
  assert.match(got[0].url, /deltatoken/); assert.equal(got[0].headers.prefer, 'IdType="ImmutableId"');
  box.page = [mail('m1', 'one@fleet.example', 'Yes, call me')]; await readMicrosoft(K.rfleet);
  box.marked = [mail('m4', 'asha@new.example', 'Do you cover Pune?')]; await readMicrosoft(K.rfleet); await readMicrosoft(K.rfleet);
  const rows = await co('rfleet', '/inbox'); assert.deepEqual(rows.map(r => r.email).sort(), ['asha@new.example', 'old@customer.example', 'one@fleet.example']);
  const a = rows.find(r => r.email === 'asha@new.example'); assert.deepEqual([a.first_name, a.last_name, a.source, a.last], ['Asha', 'Rao', 'Email', 'Do you cover Pune?']);
  assert.equal((await co('rfleet', `/inbox/${a.id}`)).items.length, 1); got.length = 0; await mailLeads(K.rfleet, { settle: 0 }); assert.equal(notes().length, 0, 'already in the mailbox');
  assert.equal((await co('ravity', '/inbox?show=all')).length, 0); assert.equal((await api(`/api/c/ravity/inbox/${a.id}`)).status, 404);
  await co('rfleet', `/contacts/${a.id}`, 'DELETE'); await readMicrosoft(K.rfleet); assert.equal((await co('rfleet', '/contacts?search=asha@new')).total, 0, 'a deleted person does not come back'); box.marked = [];
});

test('an old bookmark starts again, and a refused sign-in is shown', async () => {
  let once = true; reply = x => x.url.includes('deltatoken') && once ? (once = false, [410, { error: { code: 'syncStateNotFound', message: 'gone' } }]) : null;
  got.length = 0; await readMicrosoft(K.rfleet); reply = () => null; assert.match(got[1].url, /receivedDateTime ge 20/); assert.equal((await co('rfleet', '/home')).problems.length, 0);
  reply = x => x.url.endsWith('/token') ? [400, { error: 'invalid_grant', error_description: 'AADSTS700082: expired' }] : x.headers.authorization ? [401, { error: { message: 'expired' } }] : null;
  await readMicrosoft(K.rfleet); await readMicrosoft(K.rfleet); assert.match((await co('rfleet', '/home')).problems[0].last_error, /Press Sign in with Microsoft again/);
  reply = () => null; await readMicrosoft(K.rfleet); assert.equal((await co('rfleet', '/home')).problems.length, 0);
});

test('claiming, following up, and answering', async () => {
  const id = (await co('rfleet', '/inbox')).find(r => r.email === 'one@fleet.example').id, two = await login('two@example.com', 'practice-desk-2026');
  await co('rfleet', `/inbox/${id}/owner`, 'POST', { mine: true }); const no = await api(`/api/c/rfleet/inbox/${id}/owner`, 'POST', { mine: true }, two); assert.equal(no.status, 409); assert.match(no.body.error, /admin is already/);
  assert.equal((await co('rfleet', '/inbox?show=mine')).length, 1); assert.equal((await co('rfleet', '/inbox?show=mine', 'GET', undefined, two)).length, 0);
  got.length = 0; assert.match((await api(`/api/c/rfleet/inbox/${id}/answer`, 'POST', { body: 'Hi' })).body.error, /Practice mode/); assert.equal(got.length, 0);
  await co('rfleet', '/mode', 'POST', { mode: 'live' }); await fresh();
  await co('rfleet', `/inbox/${id}/answer`, 'POST', { body: 'Tuesday?\n<b>' });
  const patch = got.find(x => x.method === 'PATCH'); assert.ok(got.some(x => x.url === '/me/messages/m1/createReply')); assert.match(patch.body.body.content, /^<html><body lang="en"><div.*Tuesday\?<br>&lt;b&gt;.*OLD/s); assert.equal(patch.body.toRecipients[0].emailAddress.address, 'one@fleet.example'); assert.ok(got.at(-1).url.endsWith('/send'));
  const t = await co('rfleet', `/inbox/${id}`); assert.deepEqual([t.waiting, t.items.at(-1).status], [false, 'sent']);
  const old = (await co('rfleet', '/inbox')).find(r => r.email === 'old@customer.example');
  reply = x => x.url.endsWith('/send') ? [500, { error: { message: 'x' } }] : null; assert.match((await api(`/api/c/rfleet/inbox/${old.id}/answer`, 'POST', { subject: 'Hello', body: 'Hi' })).body.error, /Check Sent Items/); reply = () => null;
  assert.equal((await co('rfleet', `/inbox/${old.id}`)).waiting, true);
  await co('rfleet', `/inbox/${old.id}/handled`, 'POST', { outcome: 'later', days: 3 }); assert.ok((await co('rfleet', '/tasks')).some(t => /^Follow up with/.test(t.title))); assert.equal((await co('rfleet', '/inbox')).length, 0);
});

test('campaigns: prospects and customers go from the Microsoft mailbox, inside the mailbox limit', async () => {
  const s = (await co('rfleet', '/settings')).settings; await co('rfleet', '/settings', 'PUT', { settings: { ...s, mailbox_gap_minutes: 0, caps: { ...s.caps, smtp: 2 } } }); await fresh();
  const a = await co('rfleet', '/audiences', 'POST', { name: 'fair', rules: { source: ['Fair'] } }), k = await co('rfleet', '/campaigns', 'POST', {});
  await co('rfleet', `/campaigns/${k.id}`, 'PUT', { name: 'Fair', goal: '', trigger: 'audience', audience_id: a.id, steps: [{ channel: 'email', delay_days: 0, subject: 'Hi {{first_name}}', body: 'Text' }] });
  assert.deepEqual((await co('rfleet', `/campaigns/${k.id}`)).ready.stops, []); await co('rfleet', `/campaigns/${k.id}/start`, 'POST'); got.length = 0;
  await engine.runCompany(K.rfleet, { ignoreWindow: true });
  const drafts = got.filter(x => x.url === '/me/messages'); assert.equal(drafts.length, 2, 'answers by hand do not use up the limit'); assert.match(drafts[0].body, /From: .*vikas@rfleet\.example/); assert.match(drafts[0].body, /List-Unsubscribe-Post/); assert.equal(got.filter(x => x.url.endsWith('/send')).length, 2);
  const [m] = await inCompany(K.rfleet.id, q => q(`select c.email from messages m join contacts c on c.id=m.contact_id where campaign_id=$1 limit 1`, [k.id]));
  box.page = [mail('b1', 'MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@rfleet.example', `x\r\nFinal-Recipient: rfc822;${m.email}\r\nAction: failed\r\nStatus: 5.1.10`)]; await readMicrosoft(K.rfleet);
  assert.ok((await co('rfleet', '/opt-outs')).some(o => o.address === m.email && o.reason === 'bounced'));
});

test('turning lead emails off stops them, and disconnecting forgets the sign-in', async () => {
  await co('rfleet', '/connections/microsoft', 'PUT', { ...APP, leads: 'off' }); await co('rfleet', '/contacts', 'POST', { email: 'late@fleet.example' }); got.length = 0;
  assert.equal(await mailLeads(K.rfleet, { settle: 0 }), 0); await co('rfleet', '/connections/microsoft', 'PUT', { ...APP, leads: 'on', leads_to: 'sales@rfleet.example, me@rfleet.example' });
  assert.equal(await mailLeads(K.rfleet, { settle: 0 }), 1); assert.equal(notes()[0].toRecipients.length, 2);
  await co('rfleet', '/connections/microsoft', 'PUT', { ...APP, mailbox: 'sales@rfleet.example' }); got.length = 0; await readMicrosoft(K.rfleet); assert.equal(got.length, 0, 'another mailbox needs a new sign-in');
  const u = new URL((await co('rfleet', '/connections/microsoft/sign-in', 'POST')).url); assert.match(u.searchParams.get('scope'), /Mail\.Send\.Shared/);
  await app.request(`/oauth/microsoft?code=c&state=${u.searchParams.get('state')}`, { headers: { cookie } }); await readMicrosoft(K.rfleet); assert.ok(got.some(x => x.url.startsWith('/users/sales@rfleet.example/mailFolders/inbox/messages/delta')));
  await co('rfleet', '/connections/microsoft', 'DELETE'); got.length = 0; await readMicrosoft(K.rfleet); await mailLeads(K.rfleet, { settle: 0 }); assert.equal(got.length, 0);
});
