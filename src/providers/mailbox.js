import { ImapFlow } from 'imapflow';
import { inCompany } from '../db.js';
import { connection, reply, messageEvent, stopFor } from '../engine.js';

const decodeQP = s => Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
/** Pull the readable part out of a raw email and drop the quoted history. */
export function readMail(raw) {
  const split = s => { const i = s.search(/\r?\n\r?\n/); return i < 0 ? [s, ''] : [s.slice(0, i).replace(/\r?\n[ \t]+/g, ' '), s.slice(i).replace(/^(\r?\n){2}/, '')]; };
  const head = (h, n) => h.match(new RegExp(`^${n}:[ \\t]*(.*)$`, 'im'))?.[1].trim() || '';
  const part = s => {
    const [h, b] = split(s), type = head(h, 'content-type') || 'text/plain', enc = head(h, 'content-transfer-encoding').toLowerCase();
    const bound = type.match(/boundary="?([^";]+)/i)?.[1];
    if (bound) { const parts = b.split(`--${bound}`).slice(1, -1).map(p => part(p.replace(/^\r?\n/, ''))); return parts.find(p => p.plain && p.text) || parts.find(p => p.text) || { text: '' }; }
    if (!/^text\//i.test(type)) return { text: '' };
    let t = enc === 'base64' ? Buffer.from(b, 'base64').toString('utf8') : enc === 'quoted-printable' ? decodeQP(b) : Buffer.from(b, 'latin1').toString('utf8');
    const plain = /plain/i.test(type);
    if (!plain) t = t.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
    return { text: t, plain };
  };
  const [h] = split(raw);
  const text = part(raw).text.split(/\r?\n(?:On .{5,200}wrote:|-{2,} ?Original Message|From: |_{10,})/)[0].split(/\r?\n/).filter(l => !l.startsWith('>')).join('\n').trim();
  return { text, auto: /auto-(replied|generated)/i.test(head(h, 'auto-submitted')) || !!head(h, 'x-autoreply') };
}

export const isBounce = from => /^(mailer-daemon|postmaster|microsoftexchange[0-9a-f]+)@/i.test(from);
export async function handleMail(q, { from, subject, id, raw, provider = 'imap', link = '' }) {
  const mail = readMail(raw);
  if (isBounce(from)) { // a bounce: find which of our people it was about
    const failed = raw.match(/^(?:Final-Recipient|Original-Recipient):.*?;\s*<?([^\s<>]+@[^\s<>]+)/im)?.[1].toLowerCase();
    if (!failed || !/^(?:Action:\s*failed|Status:\s*5)/im.test(raw)) return 'ignored';
    const [m] = await q(`select m.provider, m.provider_id, m.contact_id from messages m join contacts c on c.id=m.contact_id where c.email=$1 and m.provider in ('smtp','microsoft') order by m.created_at desc limit 1`, [failed]);
    if (!m) return 'ignored';
    await messageEvent(q, m.provider, m.provider_id, 'bounced', 'Address does not exist or refused the email');
    await stopFor(q, m.contact_id, 'bounced');
    return 'bounce';
  }
  const [c] = await q('select * from contacts where email=$1', [from.toLowerCase()]);
  if (!c) return 'ignored'; // not one of our people: never stored
  if (mail.auto) return 'auto-reply';
  return await reply(q, c, { channel: 'email', provider, providerId: id, link, subject, body: mail.text }) ? 'reply' : 'seen';
}

export async function checkMailbox(company) {
  const { conn, cursor } = await inCompany(company.id, async q => ({ conn: await connection(q, company, 'smtp'), cursor: (await q(`select cursor from integrations where kind='smtp'`))[0]?.cursor }));
  if (!conn?.imap_host) return;
  const [host, port] = conn.imap_host.split(':');
  const im = new ImapFlow({ host, port: Number(port || 993), secure: !port || port === '993', auth: { user: conn.user, pass: conn.password }, logger: false });
  im.on('error', () => {});
  try {
    await im.connect();
    const lock = await im.getMailboxLock('INBOX', { readOnly: true });
    try {
      const v = String(im.mailbox.uidValidity), next = im.mailbox.uidNext;
      // First connection: start from now, never read old mail.
      if (cursor?.v === v && next > cursor.uid) for await (const m of im.fetch(`${cursor.uid}:*`, { uid: true, envelope: true, source: { maxLength: 300000 } }, { uid: true })) {
        if (m.uid < cursor.uid) continue;
        const from = m.envelope.from?.[0]?.address;
        if (from) await inCompany(company.id, q => handleMail(q, { from, subject: m.envelope.subject || '', id: m.envelope.messageId || `uid:${m.uid}`, raw: m.source.toString('latin1') }));
      }
      await inCompany(company.id, q => q(`update integrations set cursor=$1, status='ok', last_error=null, checked_at=now() where kind='smtp'`, [{ v, uid: next }]));
    } finally { lock.release(); }
  } catch (e) {
    await inCompany(company.id, q => q(`update integrations set status='error', last_error=$1, checked_at=now() where kind='smtp'`, [`Reading replies: ${e.responseText || e.message}`]));
  } finally { await im.logout().catch(() => {}); }
}
