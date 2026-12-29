// Turns an audience's saved rules into one WHERE clause. Values are always parameters.
const LISTS = ['relationship', 'stage', 'industry', 'country', 'source', 'email_consent'];
export function audienceWhere(rules = {}, start = 1) {
  const w = [], p = [];
  const add = (sql, v) => { p.push(v); w.push(sql.replace('?', `$${start + p.length - 1}`)); };
  for (const k of LISTS) if (rules[k]?.length) add(`c.${k} = any(?::text[])`, rules[k]);
  if (rules.title_has?.length) add(`c.job_title ilike any(?::text[])`, rules.title_has.map(t => `%${t.replace(/[\\%_]/g, '\\$&')}%`));
  if (rules.tags?.length) add('c.tags && ?::text[]', rules.tags);
  if (Number.isFinite(rules.fleet_min)) add('c.fleet_size >= ?::int', rules.fleet_min);
  if (Number.isFinite(rules.fleet_max)) add('c.fleet_size <= ?::int', rules.fleet_max);
  if (Number.isFinite(rules.quiet_days)) add(`(c.last_activity_at is null or c.last_activity_at < now() - make_interval(days => ?::int))`, rules.quiet_days);
  return { where: w.length ? w.join(' and ') : 'true', params: p };
}
