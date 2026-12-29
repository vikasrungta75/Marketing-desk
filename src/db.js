import fs from 'node:fs/promises';
import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({
  connectionString: config.databaseUrl, max: 10,
  ssl: config.databaseSsl ? { rejectUnauthorized: true } : undefined,
});
pool.on('error', e => console.error('database connection lost:', e.message));
const q = c => async (text, params) => (await c.query(text, params)).rows;

/** Shared tables only: users, sessions, companies, memberships. */
export const shared = (text, params) => pool.query(text, params).then(r => r.rows);

let useRole = false;
/** The only door to company data. Everything inside sees one company, enforced by Postgres. */
export async function inCompany(companyId, fn) {
  const c = await pool.connect();
  let broken;
  try {
    await c.query('begin');
    if (useRole) await c.query('set local role marketing_tenant');
    await c.query("select set_config('app.company_id', $1, true)", [companyId]);
    const out = await fn(q(c));
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(x => { broken = x; });
    throw e;
  } finally { c.release(broken); }
}

export async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('select pg_advisory_lock(724001)');
    await c.query('create table if not exists schema_migrations (name text primary key, at timestamptz default now())');
    const dir = new URL('../db/', import.meta.url);
    for (const f of (await fs.readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
      if ((await c.query('select 1 from schema_migrations where name=$1', [f])).rowCount) continue;
      await c.query('begin');
      try {
        await c.query(await fs.readFile(new URL(f, dir), 'utf8'));
        await c.query('insert into schema_migrations(name) values ($1)', [f]);
        await c.query('commit');
      } catch (e) { await c.query('rollback'); throw e; }
    }
  } finally {
    await c.query('select pg_advisory_unlock(724001)').catch(() => {});
    c.release();
  }
  await checkSeparation();
}

/** Refuse to start if the database would let one company see another. */
export async function checkSeparation() {
  const [r] = await shared(`select exists(select 1 from pg_roles where rolname='marketing_tenant'
      and pg_has_role(current_user, oid, 'member')) ok,
    (select rolsuper or rolbypassrls from pg_roles where rolname=current_user) bypass`);
  useRole = r.ok;
  if (!useRole && r.bypass) throw new Error('This database user ignores row security. Use a normal user, or allow it to create the marketing_tenant role.');
  const open = await shared(`select c.relname from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attname='company_id'
    where c.relkind='r' and c.relnamespace='public'::regnamespace and c.relname<>'memberships'
      and not (c.relrowsecurity and c.relforcerowsecurity)`);
  if (open.length) throw new Error(`These tables are not locked per company: ${open.map(o => o.relname).join(', ')}`);
}
