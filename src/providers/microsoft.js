// One Microsoft 365 mailbox per company, through Microsoft Graph. A person signs in once, and we keep only the renewal token, locked.
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { inCompany } from '../db.js';
import { seal, open } from '../crypto.js';
import { ProviderError } from './index.js';

export const redirectUri = () => `${config.publicUrl}/oauth/microsoft`;
/** What to register in Microsoft Entra. On a computer the port may change, and Microsoft ignores it for localhost. */
export const redirectToRegister = () => config.local ? 'http://localhost/oauth/microsoft' : redirectUri();
const scopes = c => ['offline_access', 'User.Read', 'Mail.ReadWrite', 'Mail.Send', ...(c.mailbox ? ['Mail.ReadWrite.Shared', 'Mail.Send.Shared'] : [])].join(' ');
export const address = c => (c.mailbox || c.account || '').toLowerCase();

async function tokenCall(c, body) {
  let r, d = {};
  try {
    r = await fetch(`${config.urls.microsoftLogin}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, { method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.client_id, ...(c.client_secret ? { client_secret: c.client_secret } : {}), scope: scopes(c), ...body }) });
    d = await r.json().catch(() => ({}));
  } catch (e) { throw new ProviderError(`Microsoft sign-in did not answer (${e.cause?.code || e.name})`, { notSent: true, connection: true }); }
  if (!r.ok || !d.access_token) throw new ProviderError(signInProblem(d.error, d.error_description), { notSent: true, connection: true, status: r.status });
  return d;
}
/** Microsoft's answers are long. Say what to do about the common ones. */
export function signInProblem(code = '', text = '') {
  if (/AADSTS(65001|90094|90095|900941)/.test(text) || code === 'consent_required') return 'Microsoft needs an administrator to approve this app first. In Microsoft Entra open the app, API permissions, and press Grant admin consent.';
  if (/AADSTS7000218/.test(text)) return 'Microsoft asks for a client secret. Register the address under "Mobile and desktop applications", or add a client secret here.';
  if (/AADSTS70002(15|22)/.test(text)) return 'The client secret is wrong or has expired. Make a new one in Microsoft Entra and save it here.';
  if (code === 'invalid_grant' || code === 'interaction_required') return 'Microsoft has ended this sign-in. Press Sign in with Microsoft again.';
  if (code === 'access_denied') return 'The sign-in was cancelled or refused.';
  return `Microsoft: ${(text || code || 'no reason given').split(/\s+Trace ID/)[0].slice(0, 300)}`;
}

/* ---------- signing in ---------- */
const pending = new Map(); // a sign-in must come back to the same person within ten minutes
export function startSignIn(c, company, userId) {
  for (const [k, v] of pending) if (v.until < Date.now()) pending.delete(k);
  const state = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url');
  pending.set(state, { company, userId, verifier, until: Date.now() + 6e5 });
  return `${config.urls.microsoftLogin}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/authorize?${new URLSearchParams({ client_id: c.client_id, response_type: 'code', response_mode: 'query', redirect_uri: redirectUri(), scope: scopes(c),
    state, prompt: 'select_account', code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url') })}`;
}
export function takeSignIn(state, userId) {
  const p = pending.get(state);
  if (!p || p.userId !== userId) return null;
  pending.delete(state);
  return p.until > Date.now() ? p : null;
}
export async function finishSignIn(p, code) {
  const id = p.company.id, c = await load(id);
  if (!c) throw new ProviderError('Save the Microsoft details first.');
  const t = await tokenCall(c, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: p.verifier });
  if (!t.refresh_token) throw new ProviderError('Microsoft did not allow the tool to stay signed in. Try again.');
  tokens.set(id, { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000 });
  try {
    const me = await graph(id, c, '/me?$select=mail,userPrincipalName');
    const account = (me.mail || me.userPrincipalName).toLowerCase();
    await graph(id, c, `${box(c)}/mailFolders/inbox?$select=id`).catch(e => { throw new ProviderError(c.mailbox ? `${account} cannot open ${c.mailbox}. Give this person full access and "send as" for it in Microsoft 365.` : `This account has no mailbox we can open. ${e.message}`); });
    await inCompany(id, async q => {
      const [r] = await q(`select secrets,config from integrations where kind='microsoft' for update`);
      const same = r.config.account === account;
      await q(`update integrations set secrets=$1, config=$2, status='ok', last_error=null, checked_at=now(), cursor=case when $3 then cursor else $4 end where kind='microsoft'`,
        [seal({ ...open(r.secrets, id), refresh_token: t.refresh_token }, id), { ...r.config, account }, same, { since: new Date().toISOString() }]);
    });
    return account;
  } catch (e) { tokens.delete(id); throw e; }
}

/* ---------- talking to Graph ---------- */
const load = id => inCompany(id, async q => { const [r] = await q(`select secrets,config from integrations where kind='microsoft'`); return r && { ...r.config, ...open(r.secrets, id) }; });
const tokens = new Map(), renewing = new Map();
export const forget = id => { tokens.delete(id); };
async function token(id) {
  const t = tokens.get(id);
  if (t && t.until > Date.now()) return t.token;
  if (!renewing.has(id)) renewing.set(id, (async () => {
    const c = await load(id); // always the newest renewal token: Microsoft replaces it each time
    if (!c?.refresh_token) throw new ProviderError('Sign in with Microsoft first, in Settings, Connections.', { notSent: true, connection: true });
    const n = await tokenCall(c, { grant_type: 'refresh_token', refresh_token: c.refresh_token });
    if (n.refresh_token) await inCompany(id, async q => {
      const [r] = await q(`select secrets from integrations where kind='microsoft' for update`), s = r && open(r.secrets, id);
      if (s?.refresh_token === c.refresh_token) await q(`update integrations set secrets=$1 where kind='microsoft'`, [seal({ ...s, refresh_token: n.refresh_token }, id)]);
    });
    tokens.set(id, { token: n.access_token, until: Date.now() + (n.expires_in - 120) * 1000 });
    return n.access_token;
  })().finally(() => renewing.delete(id)));
  return renewing.get(id);
}
const box = c => c.mailbox ? `/users/${encodeURIComponent(c.mailbox)}` : '/me';
export async function graph(id, c, path, { method = 'GET', body, mime, raw } = {}) {
  const url = path.startsWith('/') ? config.urls.graph + path : path;
  if (!url.startsWith(`${config.urls.graph}/`)) throw new ProviderError('Microsoft sent an address we do not trust.', { notSent: true });
  const t = await token(id);
  let r;
  try {
    r = await fetch(url, { method, signal: AbortSignal.timeout(30000), body: mime ?? (body && JSON.stringify(body)),
      headers: { authorization: `Bearer ${t}`, prefer: 'IdType="ImmutableId"', ...(mime ? { 'content-type': 'text/plain' } : body ? { 'content-type': 'application/json' } : {}) } });
  } catch (e) { throw new ProviderError(`Microsoft did not answer (${e.cause?.code || e.name})`, { notSent: ['ECONNREFUSED', 'ENOTFOUND'].includes(e.cause?.code) }); }
  if (r.ok) return raw ? Buffer.from(await r.arrayBuffer()).toString('latin1') : r.status === 202 || r.status === 204 ? {} : r.json().catch(() => ({}));
  if (r.status === 401) tokens.delete(id);
  const d = await r.json().catch(() => ({}));
  throw Object.assign(new ProviderError(`Microsoft: ${d.error?.message || r.statusText}`, { notSent: r.status < 500, connection: [401, 403, 429].includes(r.status), status: r.status }), { code: d.error?.code });
}

export async function check(company) {
  const c = await load(company.id);
  if (!c?.refresh_token) throw new Error('Saved. Now press Sign in with Microsoft.');
  await graph(company.id, c, `${box(c)}/mailFolders/inbox?$select=id`);
}

/* ---------- sending ---------- */
const mimeOf = async m => (await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' }).sendMail(m)).message.toString('base64');
/** A draft first, then send. If the draft fails, nothing has left, so trying again is safe. */
async function sendDraft(company, c, make) {
  let draft;
  try { draft = await make(); if (!draft.id) throw new ProviderError('Microsoft did not save the draft.'); }
  catch (e) { if (e instanceof ProviderError) e.notSent = true; throw e; }
  try { await graph(company.id, c, `${box(c)}/messages/${encodeURIComponent(draft.id)}/send`, { method: 'POST' }); }
  catch (e) { if (e.notSent) await graph(company.id, c, `${box(c)}/messages/${encodeURIComponent(draft.id)}`, { method: 'DELETE' }).catch(() => {}); throw e; }
  return draft.id; // the same id finds it in Sent Items
}
export async function sendMicrosoft(company, c, m) {
  const mime = await mimeOf({ from: { name: m.fromName, address: address(c) }, to: m.to, subject: m.subject, text: m.text,
    ...(m.unsub ? { headers: { 'List-Unsubscribe': `<${m.unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}) });
  return sendDraft(company, c, () => graph(company.id, c, `${box(c)}/messages`, { method: 'POST', mime }));
}
/** Answers inside the same conversation, with the earlier emails below. */
export async function answerMicrosoft(company, c, messageId, to, html) {
  return sendDraft(company, c, async () => {
    const d = await graph(company.id, c, `${box(c)}/messages/${encodeURIComponent(messageId)}/createReply`, { method: 'POST', body: {} });
    const old = d.body?.content || '', at = old.search(/<body[^>]*>/i), end = at < 0 ? 0 : at + old.slice(at).indexOf('>') + 1;
    return graph(company.id, c, `${box(c)}/messages/${encodeURIComponent(d.id)}`, { method: 'PATCH', body: { toRecipients: [{ emailAddress: { address: to } }], body: { contentType: 'html', content: old.slice(0, end) + html + old.slice(end) } } });
  });
}
/** A note to ourselves: a new lead. It is not kept in Sent Items. */
export const noteToSelf = (company, c, { to, replyTo, subject, html, important, files = [] }) => graph(company.id, c, `${box(c)}/sendMail`, { method: 'POST', body: { saveToSentItems: false, message: {
  subject, importance: important ? 'high' : 'normal', body: { contentType: 'HTML', content: html }, toRecipients: to.map(address => ({ emailAddress: { address } })),
  ...(replyTo ? { replyTo: [{ emailAddress: replyTo }] } : {}), ...(files.length ? { attachments: files.map(f => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentType: f.type, contentBytes: Buffer.from(f.text).toString('base64') })) } : {}) } } });

/* ---------- reading ---------- */
const FIELDS = '$select=id,subject,from,receivedDateTime,webLink,isDraft';
export const firstPage = (c, since) => `${box(c)}/mailFolders/inbox/messages/delta?changeType=created&${FIELDS}&$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}`;
export const rawMail = (company, c, id) => graph(company.id, c, `${box(c)}/messages/${encodeURIComponent(id)}/$value`, { raw: true });
export const inCategory = (company, c, name, since) => graph(company.id, c, `${box(c)}/messages?$top=50&${FIELDS}&$filter=${encodeURIComponent(`receivedDateTime ge ${since} and categories/any(a:a eq '${name.replace(/'/g, "''")}')`)}`);
