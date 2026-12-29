import { config } from './config.js';
import { signContact } from './crypto.js';
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** {{first_name|there}} style fields; the part after | is used when the field is empty. */
export function fill(text, contact, company) {
  const v = {
    first_name: contact.first_name, last_name: contact.last_name, organisation: contact.organisation,
    job_title: contact.job_title, industry: contact.industry, city: contact.city, fleet_size: contact.fleet_size, referrer: contact.referrer,
    company: company.name, sender: company.settings.sender_name, demo_link: company.profile.demo_url, website: company.profile.website,
  };
  return text.replace(/\{\{\s*(\w+)\s*(?:\|([^}]*))?\}\}/g, (_, k, d) => String(v[k] || (d ?? '')).trim());
}
export const FIELDS = ['first_name','last_name','organisation','job_title','industry','city','fleet_size','referrer','company','sender','demo_link','website'];
export const badFields = t => [...t.matchAll(/\{\{\s*([^}|]*?)\s*(?:\|[^}]*)?\}\}/g)].map(m => m[1]).filter(k => !FIELDS.includes(k));

export function addUtm(text, company, campaign) {
  const hosts = [company.profile.website, config.publicUrl].filter(Boolean).map(u => new URL(u).host);
  return text.replace(/https?:\/\/[^\s<>"')]+/g, raw => {
    const end = raw.match(/[.,;:!?]+$/)?.[0] ?? '';
    const u = new URL(raw.slice(0, raw.length - end.length));
    if (!hosts.includes(u.host) || u.searchParams.has('utm_source')) return raw;
    u.searchParams.set('utm_source', 'email'); u.searchParams.set('utm_medium', 'campaign');
    u.searchParams.set('utm_campaign', campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
    return u.toString() + end;
  });
}
export const unsubscribeUrl = (company, contactId) => `${config.publicUrl}/u/${company.slug}/${signContact(company.id, contactId)}`;

/** One message body becomes a plain-text and a simple HTML email with the legal footer. */
export function buildEmail({ company, contact, campaign, subject, body }) {
  const unsub = unsubscribeUrl(company, contact.id);
  const main = addUtm(fill(body, contact, company), company, campaign);
  const foot = [company.profile.legal_name || company.name, company.settings.postal_address].filter(Boolean).join(', ');
  const link = s => esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" style="color:${esc(company.brand.accent)}">${u.replace(/^https?:\/\//, '').replace(/\?.*$/, '')}</a>`);
  return {
    subject: fill(subject, contact, company),
    text: `${main}\n\n--\n${foot}\nStop these emails: ${unsub}`,
    html: `<div style="font:16px/1.55 Arial,sans-serif;color:#1b1f2a;max-width:600px">${main.split(/\n{2,}/).map(p => `<p style="margin:0 0 16px">${link(p).replace(/\n/g, '<br>')}</p>`).join('')}<p style="margin:28px 0 0;padding-top:12px;border-top:1px solid #ddd;font-size:13px;color:#5b6170">${esc(foot)}<br><a href="${esc(unsub)}" style="color:#5b6170">Stop these emails</a></p></div>`,
    unsub, main,
  };
}
