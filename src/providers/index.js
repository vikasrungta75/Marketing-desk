import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { finderChecks } from './finder.js';

/** sent=false means the provider definitely did not send, so trying again later is safe. */
export class ProviderError extends Error {
  constructor(message, { notSent = false, connection = false, status, data } = {}) { super(message); Object.assign(this, { notSent, connection, status, data }); }
}
export async function call(name, url, { method = 'POST', headers = {}, body } = {}) {
  let r;
  try {
    r = await fetch(url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  } catch (e) { throw new ProviderError(`${name} did not answer (${e.cause?.code || e.name})`, { notSent: e.cause?.code === 'ECONNREFUSED' || e.cause?.code === 'ENOTFOUND' }); }
  const text = await r.text();
  let data = {}; try { data = JSON.parse(text); } catch {}
  if (r.ok) return data;
  const why = data.error?.message || (typeof data.error === 'string' && data.error) || data.errors?.[0]?.details || data.message || text.slice(0, 200) || r.statusText;
  throw new ProviderError(`${name}: ${why}`, { notSent: r.status < 500, connection: [401, 403, 429].includes(r.status), status: r.status, data });
}
const bearer = t => ({ authorization: `Bearer ${t}` });

/* What each connection needs. The Settings page is drawn from this list. */
export const KINDS = {
  microsoft: { name: 'Microsoft 365 mailbox', job: 'Every new lead arrives here. Outreach goes out from it, and replies come back to the Inbox', url: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
    fields: [['tenant', 'Directory (tenant) ID', 'text'], ['client_id', 'Application (client) ID', 'text'], ['client_secret', 'Client secret, only when the tool runs online', 'secret', true],
      ['mailbox', 'Shared mailbox address, if leads should not go to your own', 'text', true], ['leads_to', 'Send new leads to other addresses instead, with commas between them', 'text', true],
      ['leads', 'New leads', 'choice', true, { on: 'Email every new lead', off: 'Do not email new leads' }]] },
  resend: { name: 'Resend', job: 'Email to customers and people who opted in', url: 'https://resend.com/api-keys',
    fields: [['api_key', 'API key', 'secret'], ['webhook_secret', 'Webhook signing secret', 'secret', true], ['from', 'From address', 'text']] },
  smtp: { name: 'Outreach mailbox', job: 'First emails to new prospects, from a real mailbox', url: 'https://support.google.com/a/answer/176600',
    fields: [['host', 'Outgoing (SMTP) host', 'text'], ['port', 'SMTP port', 'text'], ['user', 'Mailbox address', 'text'], ['password', 'App password', 'secret'], ['imap_host', 'Incoming (IMAP) host, to catch replies', 'text', true]] },
  whatsapp: { name: 'WhatsApp Business', job: 'WhatsApp messages to people who agreed to them', url: 'https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform',
    fields: [['phone_number_id', 'Phone number ID', 'text'], ['token', 'Permanent access token', 'secret'], ['app_secret', 'App secret', 'secret', true], ['verify_token', 'Webhook verify token (choose any phrase)', 'secret', true]] },
  hubspot: { name: 'HubSpot', job: 'Bring contacts in, send new leads back', url: 'https://app.hubspot.com/private-apps',
    fields: [['token', 'Private app token', 'secret'], ['list_id', 'HubSpot list ID for this company only', 'text', true]] },
  apollo: { name: 'Apollo', job: 'Find new people by role, industry and place', url: 'https://docs.apollo.io/docs/create-api-key',
    fields: [['api_key', 'Master API key', 'secret'], ['monthly_limit', 'Most credits to use in a month for this company. Empty means 200', 'text', true]] },
  hunter: { name: 'Hunter', job: 'Find companies, and the emails behind a web address', url: 'https://hunter.io/api-keys',
    fields: [['api_key', 'API key', 'secret'], ['monthly_limit', 'Most credits to use in a month for this company. Empty means 40', 'text', true]] },
  easyleadz: { name: 'EasyLeadz', job: 'Mobile numbers from a LinkedIn link, best for India. Needs their API access; without it, use the file route in Find new people', url: 'http://help.easyleadz.com/en/articles/4536417-how-to-use-api-to-fetch-contacts-automatically',
    fields: [['api_key', 'API key', 'secret'], ['endpoint', 'Request address EasyLeadz gave you, with {linkedin} where the profile link goes', 'text'], ['monthly_limit', 'Most numbers to buy in a month for this company. Empty means 100', 'text', true]] },
  buffer: { name: 'Buffer', job: 'Publish approved social posts', url: 'https://publish.buffer.com/settings/api',
    fields: [['token', 'API key', 'secret'], ['linkedin', 'LinkedIn channel ID', 'text', true], ['x', 'X channel ID', 'text', true], ['instagram', 'Instagram channel ID', 'text', true], ['facebook', 'Facebook channel ID', 'text', true], ['youtube', 'YouTube channel ID', 'text', true]] },
  claude: { name: 'Claude', job: 'Drafts emails, posts and call notes in your voice', url: 'https://platform.claude.com/settings/keys',
    fields: [['api_key', 'API key', 'secret']] },
};

const transport = c => nodemailer.createTransport({ host: c.host, port: Number(c.port || 587), secure: Number(c.port) === 465,
  requireTLS: config.prod && Number(c.port) !== 465, auth: { user: c.user, pass: c.password }, connectionTimeout: 15000, socketTimeout: 20000 });

export async function sendResend(c, m) {
  const r = await call('Resend', `${config.urls.resend}/emails`, {
    headers: { ...bearer(c.api_key), 'idempotency-key': m.key },
    body: { from: `${m.fromName} <${c.from}>`, to: [m.to], reply_to: m.replyTo || undefined, subject: m.subject, html: m.html, text: m.text,
      headers: { 'List-Unsubscribe': `<${m.unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } });
  return r.id;
}
export async function sendSmtp(c, m) {
  try {
    // Plain text on purpose: a first note to a prospect should look like a note.
    const r = await transport(c).sendMail({ from: { name: m.fromName, address: c.user }, to: m.to, subject: m.subject, text: m.text,
      headers: { 'List-Unsubscribe': `<${m.unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
    return r.messageId;
  } catch (e) {
    const connection = ['EAUTH', 'ECONNECTION', 'EDNS', 'ETLS'].includes(e.code);
    throw new ProviderError(`Mailbox: ${e.message}`, { connection, notSent: connection || e.code === 'EENVELOPE' });
  }
}
export async function sendWhatsapp(c, m) {
  const r = await call('WhatsApp', `${config.urls.whatsapp}/${c.phone_number_id}/messages`, { headers: bearer(c.token),
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: m.to.replace('+', ''), type: 'template',
      template: { name: m.template, language: { code: m.language || 'en' },
        components: m.params.length ? [{ type: 'body', parameters: m.params.map(text => ({ type: 'text', text })) }] : [] } } });
  return r.messages?.[0]?.id;
}

const HS_PROPS = ['email', 'firstname', 'lastname', 'phone', 'mobilephone', 'jobtitle', 'company', 'industry', 'city', 'country', 'lifecyclestage', 'hs_email_optout', 'hs_linkedin_url'];
/** One page of HubSpot contacts: either everyone, or the members of one list. */
export async function hubspotPage(c, after) {
  const h = { headers: bearer(c.token) }, u = config.urls.hubspot;
  if (!c.list_id) {
    const r = await call('HubSpot', `${u}/crm/v3/objects/contacts?limit=100&properties=${HS_PROPS}${after ? `&after=${encodeURIComponent(after)}` : ''}`, { ...h, method: 'GET' });
    return { rows: r.results, after: r.paging?.next?.after };
  }
  const l = await call('HubSpot', `${u}/crm/v3/lists/${encodeURIComponent(c.list_id)}/memberships?limit=100${after ? `&after=${encodeURIComponent(after)}` : ''}`, { ...h, method: 'GET' });
  if (!l.results.length) return { rows: [] };
  const r = await call('HubSpot', `${u}/crm/v3/objects/contacts/batch/read`, { ...h, body: { properties: HS_PROPS, inputs: l.results.map(x => ({ id: String(x.recordId) })) } });
  return { rows: r.results, after: l.paging?.next?.after };
}
export const hubspotUpsert = (c, contact) => call('HubSpot', `${config.urls.hubspot}/crm/v3/objects/contacts/batch/upsert`, { headers: bearer(c.token),
  body: { inputs: [{ id: contact.email, idProperty: 'email', properties: Object.fromEntries(Object.entries({
    email: contact.email, firstname: contact.first_name, lastname: contact.last_name, phone: contact.phone, jobtitle: contact.job_title, company: contact.organisation }).filter(([, v]) => v)) }] } });

const gql = (c, query, variables) => call('Buffer', config.urls.buffer, { headers: bearer(c.token), body: { query, variables } }).then(r => {
  if (r.errors?.length) throw new ProviderError(`Buffer: ${r.errors[0].message}`, { notSent: true });
  return r.data;
});
export async function publishBuffer(c, post) {
  if (!c[post.network]) throw new ProviderError(`Add the ${post.network} channel ID to the Buffer connection first.`, { notSent: true });
  const d = await gql(c, `mutation Create($input: CreatePostInput!) { createPost(input: $input) {
    ... on PostActionSuccess { post { id } } ... on MutationError { message } } }`,
    { input: { text: post.body, channelId: c[post.network], schedulingType: 'automatic', mode: 'customScheduled', dueAt: new Date(post.scheduled_at).toISOString() } });
  if (!d.createPost.post) throw new ProviderError(`Buffer: ${d.createPost.message}`, { notSent: true });
  return d.createPost.post.id;
}

/** "Check connection" button: a harmless read that proves the key works. */
export const checks = {
  apollo: c => finderChecks.apollo(c), hunter: c => finderChecks.hunter(c), easyleadz: c => finderChecks.easyleadz(c),
  resend: c => call('Resend', `${config.urls.resend}/domains`, { method: 'GET', headers: bearer(c.api_key) }).then(r => {
    const d = c.from.split('@')[1], x = (r.data || []).find(x => d === x.name || d.endsWith(`.${x.name}`));
    if (x?.status !== 'verified') throw new Error(`The key works, but ${d} is not verified in Resend yet.`);
  }),
  smtp: async c => { try { await transport(c).verify(); } catch (e) { throw new Error(`Mailbox: ${e.message}`); } },
  microsoft: async (c, company) => (await import('./microsoft.js')).check(company),
  whatsapp: c => call('WhatsApp', `${config.urls.whatsapp}/${c.phone_number_id}?fields=display_phone_number,quality_rating`, { method: 'GET', headers: bearer(c.token) }),
  hubspot: c => call('HubSpot', `${config.urls.hubspot}/crm/v3/objects/contacts?limit=1`, { method: 'GET', headers: bearer(c.token) }),
  buffer: c => gql(c, 'query { account { organizations { id } } }'),
  claude: async c => { const { default: A } = await import('@anthropic-ai/sdk'); await new A({ apiKey: c.api_key }).models.retrieve(config.claudeModel); },
};

const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export function resendSigned(secret, h, raw) {
  const id = h('svix-id'), ts = h('svix-timestamp'), sig = h('svix-signature');
  if (!secret || !id || !sig || !(Math.abs(Date.now() / 1000 - Number(ts)) < 300)) return false;
  const good = crypto.createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${raw}`).digest('base64');
  return sig.split(' ').some(s => same(s.replace(/^v1,/, ''), good));
}
export const whatsappSigned = (secret, sig, raw) => !!secret && !!sig && same(sig, `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`);
