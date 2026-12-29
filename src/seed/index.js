import { inCompany, shared } from '../db.js';
import { hashPassword } from '../crypto.js';
import { config } from '../config.js';
import { COMPANIES } from './companies.js';

export const playbooks = slug => COMPANIES.find(c => c.slug === slug)?.playbooks || [];

/** First start only. A company that already exists is left exactly as people edited it. */
export async function seed() {
  for (const c of COMPANIES) {
    const [row] = await shared(`insert into companies(slug,name,stage,brand,profile,settings,position) values ($1,$2,$3,$4,$5,$6,$7) on conflict (slug) do nothing returning id`,
      [c.slug, c.name, c.stage, c.brand, c.profile, c.settings, c.position]);
    if (!row) continue;
    await inCompany(row.id, async q => {
      for (const a of c.audiences) await q('insert into audiences(key,name,description,rules) values ($1,$2,$3,$4)', [a.key, a.name, a.description, a.rules]);
      for (const p of c.playbooks) for (const [i, s] of p.steps.entries())
        await q('insert into templates(key,name,channel,subject,body) values ($1,$2,$3,$4,$5)', [`${p.key}-${i + 1}`, `${p.name}, step ${i + 1}`, s.channel, s.subject || '', s.body]);
      for (const [i, b] of c.posts.entries()) {
        await q(`insert into posts(network,body) values ('linkedin',$1)`, [b]);
        await q(`insert into templates(key,name,channel,body) values ($1,$2,'social',$3)`, [`post-${i + 1}`, b.split('\n')[0].slice(0, 70), b]);
      }
    });
  }
  if (!(await shared('select 1 from users limit 1')).length) {
    if (!config.adminEmail || !config.adminPassword) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD for the first start, to create the first person.');
    if (config.adminPassword.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
    const [u] = await shared(`insert into users(email,name,password_hash,role) values ($1,$2,$3,'admin') returning id`, [config.adminEmail, config.adminEmail.split('@')[0], await hashPassword(config.adminPassword)]);
    await shared('insert into memberships select $1, id from companies', [u.id]);
  }
}
