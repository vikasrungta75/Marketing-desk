// Saves the app and a set of real answers into one HTML file, for a look around without a server.
// Usage: BASE=http://localhost:8080 ADMIN_EMAIL=.. ADMIN_PASSWORD=.. node scripts/preview.js out.html
import fs from 'node:fs/promises';
import { build } from 'esbuild';
const B = process.env.BASE || 'http://localhost:8080', P = {};
const r = await fetch(`${B}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-desk': '1' }, body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }) });
const cookie = r.headers.get('set-cookie').split(';')[0];
const get = async p => { const x = await fetch(B + p, { headers: { cookie } }); if (!x.ok) throw new Error(`${p}: ${x.status}`); return P[p] = await x.json(); };
const me = await get('/api/me'); me.user.name = 'You'; me.user.email = 'you@example.com';
(await get('/api/team')).forEach(u => { u.name = 'You'; u.email = 'you@example.com'; });
for (const { slug } of me.companies) {
  const c = p => get(`/api/c/${slug}${p}`);
  for (const p of ['/home', '/tasks', '/inbox?show=waiting', '/inbox?show=mine', '/inbox?show=all', '/playbooks', '/templates', '/posts', '/settings', '/connections', '/find', ...[30, 90, 365].map(d => `/results?days=${d}`)]) await c(p);
  const ids = new Set(), list = async q => (await c(`/contacts${q}`)).rows.forEach(x => ids.add(x.id));
  await list(''); await list('?page=1');
  for (const a of (await c('/audiences')).rows) await list(`?audience=${a.id}`);
  for (const v of ['customer', 'prospect', 'partner']) await list(`?relationship=${v}`);
  for (const v of ['new', 'contacted', 'engaged', 'replied', 'meeting', 'won', 'lost']) await list(`?stage=${v}`);
  for (const id of ids) await c(`/contacts/${id}`);
  for (const x of P[`/api/c/${slug}/inbox?show=all`]) await c(`/inbox/${x.id}`);
  for (const k of await c('/campaigns')) await c(`/campaigns/${k.id}`);
}
const safe = JSON.stringify(P).replaceAll(B, 'https://your-address.example').replace(/</g, '\\u003c');
const js = (await build({ entryPoints: ['public/app.js'], bundle: true, minify: true, write: false, format: 'iife', charset: 'utf8' })).outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const logo = `data:image/png;base64,${(await fs.readFile('public/brand/ravity.png')).toString('base64')}`;
await fs.writeFile(process.argv[2], `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Marketing desk preview</title>
<meta name="claude:search" content="Clickable preview of a marketing desk for Ravity, RFleet and RLogistics. One switch changes company across contacts, campaigns, content, to do, results and settings. Sample people and numbers only; nothing is saved.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&display=swap"><style>${await fs.readFile('public/styles.css', 'utf8')}</style></head><body><div id="app"></div><script>window.PREVIEW=${safe};window.PREVIEW_LOGO=${JSON.stringify(logo)};</script><script>${js}</script></body></html>`);
console.log('Saved', process.argv[2]);
