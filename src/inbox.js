// The inbox: everyone who wrote to us, best and longest waiting first. Claim, answer, follow up.
import { z } from 'zod';
import { connection, log, stopFor } from './engine.js';
import { score, SIGNALS } from './leads.js';
import { esc } from './render.js';
import { sendMicrosoft, answerMicrosoft } from './providers/microsoft.js';

const PERSON = `c.id,c.first_name,c.last_name,c.email,c.phone,c.organisation,c.job_title,c.industry,c.fleet_size,c.city,c.country,c.source,c.stage,c.linkedin_url,c.owner_id,o.name owner,
  exists(select 1 from suppressions s where s.channel='email' and s.address=c.email) opted_out, ${SIGNALS}`;
const finish = (q, id, user, outcome) => q(`update tasks set done_at=now(), done_by=$2, outcome=$3 where contact_id=$1 and done_at is null and kind in ('reply','lead')`, [id, user.id, outcome]);

export function inboxRoutes(co, { read, Oops, idOf, one, text, slowDown }) {
  co.get('/inbox', async c => c.json(await c.get('q')(async q => {
    const show = ['waiting', 'mine', 'all'].includes(c.req.query('show')) ? c.req.query('show') : 'waiting', slug = c.get('company').slug;
    const rows = await q(`with w as (select contact_id, min(created_at) since from tasks where done_at is null and kind in ('reply','lead') and contact_id is not null group by 1)
      select ${PERSON}, w.since, l.body last, l.at last_at, l.channel from contacts c left join w on w.contact_id=c.id left join users o on o.id=c.owner_id
      left join lateral (select * from (select m.created_at at, m.body, m.channel from messages m where m.contact_id=c.id and m.direction='in'
        union all select e.at, e.detail, 'form' from events e where e.contact_id=c.id and e.kind='form') x order by at desc limit 1) l on true
      where ${{ waiting: 'w.contact_id is not null and $1::uuid is not null', mine: 'c.owner_id=$1 and (w.contact_id is not null or l.at is not null)', all: '(w.contact_id is not null or l.at is not null) and $1::uuid is not null' }[show]}
      order by l.at desc nulls last limit 200`, [c.get('user').id]);
    const out = rows.map(r => ({ ...r, ...score(r, slug), last: (r.last || '').slice(0, 160) }));
    if (show === 'waiting') out.sort((a, b) => b.score - a.score || new Date(a.since) - new Date(b.since));
    return out;
  })));

  co.get('/inbox/:id', async c => c.json(await c.get('q')(async q => {
    const id = idOf(c), k = c.get('company'), p = one(await q(`select ${PERSON} from contacts c left join users o on o.id=c.owner_id where c.id=$1`, [id]), 'That contact');
    const conn = await connection(q, k, 'microsoft');
    const items = (await q(`select * from (select m.created_at at, m.direction kind, m.channel, m.subject, m.body, m.status, m.error, m.link from messages m where contact_id=$1 and status<>'practice'
      union all select e.at, 'form', 'form', '', e.detail, '', null, '' from events e where contact_id=$1 and kind='form') x order by at desc limit 100`, [id])).reverse();
    return { person: { ...p, ...score(p, k.slug) }, items, waiting: (await q(`select 1 from tasks where contact_id=$1 and done_at is null and kind in ('reply','lead') limit 1`, [id])).length > 0,
      blocked: !p.email ? 'There is no email address for this person.' : p.opted_out ? 'They asked not to be emailed.' : !conn?.refresh_token ? 'Connect the Microsoft mailbox in Settings to answer from here.' : k.mode !== 'live' ? 'Practice mode sends nothing from here. Answer in Outlook instead, or go live in Settings.' : null };
  })));

  co.post('/inbox/:id/owner', async c => {
    const d = await read(c, z.object({ mine: z.boolean(), take_over: z.boolean().default(false) })), u = c.get('user');
    return c.json(await c.get('q')(async q => {
      const p = one(await q('select c.owner_id, o.name from contacts c left join users o on o.id=c.owner_id where c.id=$1 for update of c', [idOf(c)]), 'That contact');
      if (d.mine && p.owner_id && p.owner_id !== u.id && !d.take_over) throw new Oops(`${p.name} is already looking after this person.`, 409);
      if (d.mine || p.owner_id === u.id) await q('update contacts set owner_id=$2 where id=$1', [idOf(c), d.mine ? u.id : null]);
      return { ok: true };
    }));
  });

  co.post('/inbox/:id/handled', async c => {
    const d = await read(c, z.object({ outcome: z.enum(['done', 'meeting', 'lost', 'later']), days: z.number().int().min(1).max(90).optional(), note: text(1000).default('') })), u = c.get('user');
    return c.json(await c.get('q')(async q => {
      const id = idOf(c), p = one(await q('select * from contacts where id=$1 for update', [id]), 'That contact');
      if (d.outcome === 'later' && !d.days) throw new Oops('Choose when to follow up.');
      await finish(q, id, u, d.outcome);
      if (d.note) await log(q, id, 'note', d.note, u.id);
      if (['meeting', 'lost'].includes(d.outcome)) { await q('update contacts set stage=$2, last_activity_at=now() where id=$1', [id, d.outcome]); await log(q, id, 'stage', `${p.stage} to ${d.outcome}`, u.id); await stopFor(q, id, d.outcome); }
      if (d.outcome === 'later') await q(`insert into tasks(contact_id,kind,title,body,due_at) values ($1,'other',$2,$3,now()+make_interval(days=>$4::int))`, [id, `Follow up with ${[p.first_name, p.last_name].join(' ').trim() || p.organisation || p.email || p.phone}`, d.note, d.days]);
      return { ok: true };
    }));
  });

  co.post('/inbox/:id/answer', async c => {
    const d = await read(c, z.object({ subject: text(300).default(''), body: z.string().trim().min(1, 'Write something first').max(20000) })), k = c.get('company'), u = c.get('user'), id = idOf(c);
    if (k.mode !== 'live') throw new Oops('Practice mode sends nothing. Answer in Outlook, or go live in Settings.');
    slowDown(`answer:${u.id}`, 100, 36e5);
    const job = await c.get('q')(async q => {
      const p = one(await q('select * from contacts where id=$1', [id]), 'That contact'), conn = await connection(q, k, 'microsoft');
      if (!conn?.refresh_token) throw new Oops('Connect the Microsoft mailbox in Settings first.');
      if (!p.email) throw new Oops('There is no email address for this person.');
      if ((await q(`select 1 from suppressions where channel='email' and address=$1`, [p.email])).length) throw new Oops('They asked not to be emailed.');
      const [last] = await q(`select provider_id, subject from messages where contact_id=$1 and direction='in' and provider='microsoft' order by created_at desc limit 1`, [id]);
      const subject = last ? last.subject.replace(/^(re:\s*)?/i, 'Re: ') : d.subject;
      if (!subject) throw new Oops('Add a subject.');
      const [m] = await q(`insert into messages(contact_id,channel,provider,subject,body,status) values ($1,'email','microsoft',$2,$3,'sending') returning id`, [id, subject, d.body]);
      return { p, conn, last, subject, m };
    });
    const html = `<div style="font:11pt Calibri,Arial,sans-serif">${esc(d.body).replace(/\r?\n/g, '<br>')}</div><br>`;
    let pid;
    try {
      pid = job.last ? await answerMicrosoft(k, job.conn, job.last.provider_id, job.p.email, html)
        : await sendMicrosoft(k, job.conn, { fromName: k.settings.sender_name || k.name, to: job.p.email, subject: job.subject, text: d.body });
    } catch (e) {
      await c.get('q')(q => q('update messages set status=$2, error=$3 where id=$1', [job.m.id, e.notSent ? 'failed' : 'unknown', e.message]));
      throw new Oops(e.notSent ? `Not sent. ${e.message}` : 'Microsoft did not confirm this email. Check Sent Items in Outlook before you send it again.', 502);
    }
    await c.get('q')(async q => {
      await q(`update messages set status='sent', provider_id=$2, sent_at=now() where id=$1`, [job.m.id, pid]);
      await finish(q, id, u, 'done'); await stopFor(q, id, 'answered by a person');
      await q(`update contacts set last_activity_at=now(), owner_id=coalesce(owner_id,$2), stage=case when stage='new' then 'contacted' else stage end where id=$1`, [id, u.id]);
    });
    return c.json({ ok: true });
  });
}
