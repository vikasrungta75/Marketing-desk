// Fills an EMPTY database with invented people, so you can look around. Never run it on real data.
import { migrate, inCompany, shared, pool } from '../src/db.js';
import { seed, playbooks } from '../src/seed/index.js';
import { allCompanies } from '../src/engine.js';
import { fill } from '../src/render.js';
await migrate(); await seed();
const F = 'Ananya Rohit Meera Karan Farah Sanjay Divya Imran Lakshmi Joseph Neha Arvind Pooja Tariq Swati Manoj Ritu Deepak Claire Henrik'.split(' ');
const L = 'Iyer Menon Kapoor Shah Qureshi Rao Nair Bhat Pillai Mathew Joshi Kulkarni Sethi Anwar Desai Reddy Bose Chauhan Martin Larsen'.split(' ');
const WHO = {
  ravity: { n: 46, orgs: ['Northwind Motors', 'Solace Auto', 'Meridian Vehicles', 'Kestrel EV', 'Tarang Two Wheelers', 'Alpine Trucks', 'Orbit Components'], titles: ['Head of Quality', 'Warranty Manager', 'VP After Sales', 'Service Operations Lead', 'Director, Connected Car', 'Chief Engineer, SDV', 'Head of Engineering', 'Data Platform Lead'], ind: ['Automotive OEM', 'Auto components'], city: ['Pune', 'Chennai', 'Gurugram', 'Bengaluru', 'Munich', 'Coventry'] },
  rfleet: { n: 64, orgs: ['Safar Roadlines', 'Bluebird Staff Transport', 'Vindhya Carriers', 'Greenfield School', 'Metro Coldline', 'Shakti Earthmovers', 'Coastal Freight', 'Rapid Leasing', 'Sunrise Travels'], titles: ['Owner', 'Fleet Manager', 'Operations Head', 'Transport Manager', 'Safety Officer', 'Admin Head'], ind: ['Logistics', 'Transport', 'Cold chain', 'Employee transport', 'School', 'Construction', 'Leasing'], city: ['Mumbai', 'Nagpur', 'Bengaluru', 'Indore', 'Kochi', 'Jaipur', 'Hosur'] },
  rlogistics: { n: 14, orgs: ['Haldi Foods', 'Kiran Textiles', 'Pearl Pharma', 'Loom Home', 'Zest Retail'], titles: ['Supply Chain Head', 'Logistics Manager', 'Procurement Lead'], ind: ['Manufacturing', 'FMCG', 'Pharma', 'E-commerce'], city: ['Bengaluru', 'Hosur', 'Ahmedabad'] },
};
let r = 7; const rnd = n => (r = (r * 48271) % 2147483647) % n, pick = a => a[rnd(a.length)];
for (const c of await allCompanies()) {
  const w = WHO[c.slug], plan = c.stage === 'planned';
  if ((await inCompany(c.id, q => q('select 1 from contacts limit 1'))).length) { console.log(`${c.name} already has contacts. Left alone.`); continue; }
  await inCompany(c.id, async q => {
    const ids = [];
    for (let i = 0; i < w.n; i++) {
      const cust = !plan && i % 6 === 0, first = F[(i * 7 + w.n) % 20], last = L[(i * 3 + w.n) % 20];
      const [x] = await q(`insert into contacts(first_name,last_name,email,phone,organisation,job_title,industry,fleet_size,city,country,relationship,email_consent,whatsapp_consent,source,created_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now()-make_interval(days=>$15)) returning *`,
        [first, last, `${first}.${last}.${i}@example.com`.toLowerCase(), `+9190000${String(10000 + i)}`, w.orgs[i % w.orgs.length], w.titles[(i * 5) % w.titles.length], pick(w.ind), c.slug === 'rfleet' ? 8 + rnd(140) : null, pick(w.city), 'India',
          cust ? 'customer' : 'prospect', cust ? 'customer' : i % 4 === 1 ? 'opted_in' : 'none', i % 3 === 0, pick(['HubSpot', 'linkedin', 'website form', 'Trade fair list', 'google']), rnd(85)]);
      ids.push(x);
    }
    if (plan) return;
    // Two campaigns with an invented past, one paused, plus this week's work.
    for (const [n, key] of (c.slug === 'ravity' ? ['customer-expand', 'warranty'] : ['customer-grow', 'mandate']).entries()) {
      const p = playbooks(c.slug).find(p => p.key === key), [a] = await q('select id from audiences where key=$1', [p.audience]);
      const [k] = await q(`insert into campaigns(name,goal,playbook,audience_id,status,mode,launched_at,created_at) values ($1,$2,$3,$4,'running','live',now()-interval '${30 - n * 9} days',now()-interval '40 days') returning id`, [p.name, p.goal, key, a.id]);
      const st = []; for (const [i, s] of p.steps.entries()) st.push((await q(`insert into campaign_steps(campaign_id,position,channel,delay_days,subject,body,wa_template) values ($1,$2,$3,$4,$5,$6,$7) returning *`, [k.id, i + 1, s.channel, s.delay_days, s.subject || '', s.body, s.wa_template || '']))[0]);
      const people = ids.filter(x => n ? x.relationship === 'prospect' : x.relationship === 'customer').slice(0, n ? 34 : 12);
      for (const [i, x] of people.entries()) {
        const replied = i % (n ? 9 : 4) === 2, [e] = await q(`insert into enrollments(campaign_id,contact_id,status,stop_reason,next_position,next_at) values ($1,$2,$3,$4,3,now()+interval '2 days') returning id`, [k.id, x.id, replied ? 'stopped' : 'active', replied ? 'replied' : null]);
        const mails = st.filter(s => s.channel === 'email').slice(0, replied || i % 3 === 0 ? 1 : 2);
        for (const [j, s] of mails.entries()) { const d = 27 - n * 9 - j * 6 - (i % 7), click = replied || i % 4 === 0;
          await q(`insert into messages(contact_id,campaign_id,enrollment_id,step_id,channel,provider,provider_id,subject,body,status,created_at,sent_at,delivered_at,clicked_at) values ($1,$2,$3,$4,'email','demo',$5,$6,$7,'delivered',now()-make_interval(days=>$8),now(),now(),case when $9 then now() end)`,
            [x.id, k.id, e.id, s.id, `${e.id}${j}`, fill(s.subject, x, c), fill(s.body, x, c), Math.max(0, d), click]); }
        let stage = i % 4 === 0 ? 'engaged' : 'contacted';
        if (replied) { stage = i % 2 ? 'meeting' : 'replied'; const say = pick(['Yes, next Tuesday works. Can you include my colleague from operations?', 'Interested. Please send two time options for a call.', 'We are reviewing this for the new financial year. Call me on Thursday.']);
          await q(`insert into messages(contact_id,campaign_id,direction,channel,provider,provider_id,body,status,created_at) values ($1,$2,'in','email','demo',$3,$4,'received',now()-make_interval(days=>$5))`, [x.id, k.id, `in${e.id}`, say, rnd(9)]);
          if (stage === 'replied') await q(`insert into tasks(contact_id,campaign_id,kind,title,body) values ($1,$2,'reply',$3,$4)`, [x.id, k.id, `Answer ${x.first_name} ${x.last_name}`, say]); }
        await q('update contacts set stage=$2,last_activity_at=now()-make_interval(days=>$3) where id=$1', [x.id, stage, rnd(9)]);
        const cs = st.find(s => s.channel === 'call' || s.channel === 'linkedin');
        if (!replied && cs && i % 8 === 5) await q(`insert into tasks(contact_id,campaign_id,kind,title,body) values ($1,$2,$3,$4,$5)`, [x.id, k.id, cs.channel, `${cs.channel === 'call' ? 'Call' : 'Message on LinkedIn'}: ${x.first_name} ${x.last_name}`, fill(cs.body, x, c)]);
      }
    }
    await q(`insert into spend values (default,date_trunc('month',now()),'linkedin',42000),(default,date_trunc('month',now()),'google',28000)`);
    await q(`update posts set status='approved', scheduled_at=date_trunc('day',now())+make_interval(days=>1+(rn*2)::int,hours=>5) from (select id i,row_number() over (order by created_at,id) rn from posts) z where id=i and rn<3`);
  });
  if (!plan) await inCompany(c.id, async q => { const p = playbooks(c.slug).find(p => p.key === (c.slug === 'ravity' ? 'launches' : 'fuel')), [a] = await q('select id from audiences where key=$1', [p.audience]);
    const [k] = await q(`insert into campaigns(name,goal,playbook,audience_id) values ($1,$2,$3,$4) returning id`, [p.name, p.goal, p.key, a.id]);
    for (const [i, s] of p.steps.entries()) await q(`insert into campaign_steps(campaign_id,position,channel,delay_days,subject,body,wa_template) values ($1,$2,$3,$4,$5,$6,$7)`, [k.id, i + 1, s.channel, s.delay_days, s.subject || '', s.body, s.wa_template || '']); });
}
console.log('Sample data is in. Sign in and look around.');
await pool.end();
