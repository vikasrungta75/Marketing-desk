// Starts the desktop version the way a person does, signs in, closes it and opens it again.
import { spawn, execSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
const win = process.platform === 'win32', email = 'check@example.com', password = 'only-for-this-check';
const home = path.join(os.tmpdir(), 'marketing desk check');
const env = { ...process.env, MARKETING_DESK_HOME: home, NO_BROWSER: '1' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function start() {
  const p = win ? spawn('cmd.exe', ['/d', '/c', 'start-windows.bat'], { env }) : spawn('bash', ['start-mac-linux.command'], { env, detached: true });
  let out = '', ended; p.on('exit', c => { ended = `ended with ${c}`; });
  const wait = async (re, s) => { for (let i = 0; i < s * 5; i++) { const m = out.match(re); if (m) return m; if (ended) break; await sleep(200); } throw new Error(`Never saw ${re}. ${ended || ''}\n${out}\n${['log.txt', 'database-log.txt'].map(f => path.join(home, f)).filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8')).join('\n')}`); };
  for (const o of [p.stdout, p.stderr]) o.on('data', d => { out += d; process.stdout.write(d); });
  const stop = async () => { if (win) execSync(`taskkill /pid ${p.pid} /t /f`); else process.kill(-p.pid, 'SIGINT'); await sleep(4000); };
  return { p, wait, stop };
}
async function api(base, url, body, cookie = '') {
  const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-desk': '1', cookie }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
  return { data: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
let d = await start();
await d.wait(/Your email: /, 240); d.p.stdin.write(`${email}\n`);
await d.wait(/or more: /, 20); d.p.stdin.write(`${password}\n`);
let base = (await d.wait(/running at (http\S+)/, 90))[1];
let { cookie } = await api(base, '/api/login', { email, password });
await api(base, '/api/c/rfleet/contacts', { first_name: 'Kept', email: 'kept@example.com', relationship: 'prospect' }, cookie);
await d.stop();
d = await start();
base = (await d.wait(/running at (http\S+)/, 90))[1];
({ cookie } = await api(base, '/api/login', { email, password }));
const kept = (await api(base, '/api/c/rfleet/contacts?q=kept', null, cookie)).data.total, other = (await api(base, '/api/c/ravity/contacts?q=kept', null, cookie)).data.total;
await d.stop();
if (kept !== 1 || other !== 0) throw new Error(`Expected the contact in RFleet only, found ${kept} and ${other}.`);
console.log('\nThe desktop version installs, starts, keeps its data and starts again.');
process.exit(0);
