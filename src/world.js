// Countries: how to search a region, when people there are at work, and where an email needs permission first.
// A country with several time zones uses the one where most business is.
// true = our cautious default is no first email without permission. It is a sending rule, not legal advice, and can be changed in Settings.
const ROWS = {
  'South Asia': [['India', 'Asia/Kolkata', 'in'], ['Bangladesh', 'Asia/Dhaka', 'bd'], ['Sri Lanka', 'Asia/Colombo', 'lk'], ['Nepal', 'Asia/Kathmandu', 'np'], ['Pakistan', 'Asia/Karachi', 'pk']],
  'Middle East': [['United Arab Emirates', 'Asia/Dubai', 'ae', true], ['Saudi Arabia', 'Asia/Riyadh', 'sa'], ['Qatar', 'Asia/Qatar', 'qa'], ['Kuwait', 'Asia/Kuwait', 'kw'], ['Oman', 'Asia/Muscat', 'om'], ['Bahrain', 'Asia/Bahrain', 'bh'], ['Jordan', 'Asia/Amman', 'jo'], ['Israel', 'Asia/Jerusalem', 'il', true], ['Turkey', 'Europe/Istanbul', 'tr', false, ['Türkiye']]],
  'South East Asia': [['Singapore', 'Asia/Singapore', 'sg'], ['Malaysia', 'Asia/Kuala_Lumpur', 'my'], ['Indonesia', 'Asia/Jakarta', 'id'], ['Thailand', 'Asia/Bangkok', 'th'], ['Vietnam', 'Asia/Ho_Chi_Minh', 'vn'], ['Philippines', 'Asia/Manila', 'ph']],
  'East Asia': [['Japan', 'Asia/Tokyo', 'jp', true], ['South Korea', 'Asia/Seoul', 'kr', true, ['Korea', 'Republic of Korea']], ['China', 'Asia/Shanghai', 'cn', true], ['Hong Kong', 'Asia/Hong_Kong', 'hk'], ['Taiwan', 'Asia/Taipei', 'tw']],
  'Europe': [['United Kingdom', 'Europe/London', 'uk', false, ['UK', 'England', 'Scotland', 'Wales']], ['Ireland', 'Europe/Dublin', 'ie'], ['France', 'Europe/Paris', 'fr'], ['Germany', 'Europe/Berlin', 'de', true], ['Austria', 'Europe/Vienna', 'at', true], ['Switzerland', 'Europe/Zurich', 'ch', true], ['Italy', 'Europe/Rome', 'it', true], ['Spain', 'Europe/Madrid', 'es', true], ['Portugal', 'Europe/Lisbon', 'pt'],
    ['Netherlands', 'Europe/Amsterdam', 'nl', false, ['The Netherlands']], ['Belgium', 'Europe/Brussels', 'be', true], ['Luxembourg', 'Europe/Luxembourg', 'lu'], ['Denmark', 'Europe/Copenhagen', 'dk', true], ['Sweden', 'Europe/Stockholm', 'se'], ['Norway', 'Europe/Oslo', 'no'], ['Finland', 'Europe/Helsinki', 'fi'], ['Iceland', 'Atlantic/Reykjavik', 'is', true],
    ['Poland', 'Europe/Warsaw', 'pl', true], ['Czech Republic', 'Europe/Prague', 'cz', true, ['Czechia']], ['Slovakia', 'Europe/Bratislava', 'sk'], ['Hungary', 'Europe/Budapest', 'hu'], ['Romania', 'Europe/Bucharest', 'ro', true], ['Bulgaria', 'Europe/Sofia', 'bg', true], ['Greece', 'Europe/Athens', 'gr', true], ['Croatia', 'Europe/Zagreb', 'hr', true], ['Slovenia', 'Europe/Ljubljana', 'si'], ['Cyprus', 'Asia/Nicosia', 'cy', true], ['Malta', 'Europe/Malta', 'mt', true],
    ['Lithuania', 'Europe/Vilnius', 'lt', true], ['Latvia', 'Europe/Riga', 'lv'], ['Estonia', 'Europe/Tallinn', 'ee']],
  'North America': [['United States', 'America/Chicago', 'us', false, ['USA', 'US', 'United States of America']], ['Canada', 'America/Toronto', 'ca', true], ['Mexico', 'America/Mexico_City', 'mx']],
  'South America': [['Brazil', 'America/Sao_Paulo', 'br'], ['Argentina', 'America/Argentina/Buenos_Aires', 'ar'], ['Chile', 'America/Santiago', 'cl'], ['Colombia', 'America/Bogota', null], ['Peru', 'America/Lima', 'pe']],
  'Africa': [['South Africa', 'Africa/Johannesburg', 'za', true], ['Nigeria', 'Africa/Lagos', 'ng'], ['Kenya', 'Africa/Nairobi', 'ke'], ['Egypt', 'Africa/Cairo', 'eg'], ['Morocco', 'Africa/Casablanca', 'ma'], ['Ghana', 'Africa/Accra', 'gh'], ['Tanzania', 'Africa/Dar_es_Salaam', 'tz'], ['Ethiopia', 'Africa/Addis_Ababa', 'et']],
  'Australia and New Zealand': [['Australia', 'Australia/Sydney', 'au', true], ['New Zealand', 'Pacific/Auckland', 'nz']],
};
export const REGIONS = Object.fromEntries(Object.entries(ROWS).map(([r, l]) => [r, l.map(c => c[0])]));
const all = Object.values(ROWS).flat().map(([name, zone, tld, ask = false, also = []]) => ({ name, zone, tld, ask, also }));
export const ASK_FIRST = all.filter(c => c.ask).map(c => c.name);
const byName = new Map(all.flatMap(c => [c.name, ...c.also].map(n => [n.toLowerCase(), c])));
const byTld = new Map(all.filter(c => c.tld).map(c => [c.tld, c]));

/** The country typed on the contact, or a guess from a national web address. null when nobody can tell. */
export function countryOf(contact) {
  const typed = (contact.country || '').trim();
  if (typed) return byName.get(typed.toLowerCase()) || { name: typed };
  return byTld.get((contact.email?.split('@')[1] || contact.domain || '').split('.').at(-1)) || null;
}
/** The country's name if a first email there needs permission, else null. */
export function askFirst(contact, settings) {
  const c = countryOf(contact), list = (settings.ask_first || ASK_FIRST).map(x => (byName.get(x.trim().toLowerCase())?.name || x.trim()).toLowerCase());
  return c && list.includes(c.name.toLowerCase()) ? c.name : null;
}
/** Working hours, on the reader's own clock. */
export const localWindow = (contact, window) => ({ ...window, timezone: countryOf(contact)?.zone || window.timezone });
