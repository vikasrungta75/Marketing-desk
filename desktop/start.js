// Runs the whole tool on one computer: its own Postgres, the app, and a browser window.
// Data lives in the MarketingDesk folder in your home folder, so a new version of the tool keeps it.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = process.env.MARKETING_DESK_HOME || path.join(os.homedir(), 'MarketingDesk');
const file = path.join(home, 'settings.json'), databaseDir = path.join(home, 'database'), log = path.join(home, 'log.txt');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = t => console.log(t);

const free = port => new Promise(r => { const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true))); s.listen(port, '127.0.0.1'); });
const pick = async from => { for (let p = from; p < from + 50; p++) if (await free(p)) return p; throw new Error('No free port was found. Restart the computer and try again.'); };
const isDesk = port => fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(3000) }).then(async r => r.ok && (await r.text()) === 'ok', () => false);
function show(url) {
  if (process.env.NO_BROWSER) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

fs.mkdirSync(home, { recursive: true, mode: 0o700 });
const s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const save = () => { fs.writeFileSync(`${file}.new`, JSON.stringify(s, null, 2), { mode: 0o600 }); fs.renameSync(`${file}.new`, file); };
if (!s.secret && fs.existsSync(path.join(databaseDir, 'PG_VERSION'))) throw new Error(`${file} is missing, but a database exists. Put settings.json back from a copy: without it the database cannot be opened.`);

if (s.port && await isDesk(s.port)) {
  say('The tool is already running. Opening it in your browser.');
  show(`http://localhost:${s.port}`); await sleep(1500); process.reallyExit(0);
}

s.secret ||= crypto.randomBytes(32).toString('hex');
s.dbPassword ||= crypto.randomBytes(18).toString('hex');
save();

let first = {};
if (!s.ready) {
  first = { ADMIN_EMAIL: process.env.ADMIN_EMAIL, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD };
  if (!first.ADMIN_EMAIL || !first.ADMIN_PASSWORD) {
    say('\nWelcome. Choose how you will sign in. This stays on your computer.\n');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    do first.ADMIN_EMAIL = (await rl.question('Your email: ')).trim(); while (!/^\S+@\S+\.\S+$/.test(first.ADMIN_EMAIL));
    do first.ADMIN_PASSWORD = (await rl.question('Choose a password, 12 characters or more: ')).trim(); while (first.ADMIN_PASSWORD.length < 12);
    rl.close();
  }
}

/* ---------- database ---------- */
const url = db => `postgres://desk:${s.dbPassword}@127.0.0.1:${s.dbPort}/${db}`;
const reach = async () => { const c = new pg.Client({ connectionString: url('postgres'), connectionTimeoutMillis: 3000 }); try { await c.connect(); return true; } catch { return false; } finally { await c.end().catch(() => {}); } };
const out = fs.createWriteStream(log, { flags: 'w' });
// On Windows the database refuses to run for an administrator. pg_ctl gives up those rights first.
const win = process.platform === 'win32', dbLog = win ? path.join(home, 'database-log.txt') : log;
const pgCtl = (...args) => new Promise((ok, bad) => spawn(path.join(root, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin', 'pg_ctl.exe'), [...args, '-D', databaseDir, '-w'], { stdio: 'ignore', windowsHide: true })
  .on('error', bad).on('exit', c => c ? bad(new Error(`pg_ctl ended with ${c}.`)) : ok()));
let db;
// If the window was closed abruptly, the database can still be running from last time. Then it is used as it is.
if (!(s.dbPort && await reach())) {
  s.dbPort = await pick(s.dbPort || 54610); save();
  db = new EmbeddedPostgres({
    databaseDir, user: 'desk', password: s.dbPassword, port: s.dbPort, persistent: true, authMethod: 'scram-sha-256',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories='],
    onLog: t => out.write(`${t}\n`), onError: t => out.write(`${t}\n`),
  });
  if (!fs.existsSync(path.join(databaseDir, 'PG_VERSION'))) { say('Setting up the database. This happens once.'); await db.initialise(); }
  say('Starting the database.');
  try { await (win ? pgCtl('start', '-l', dbLog, '-o', `-p ${s.dbPort} -c listen_addresses=127.0.0.1`) : db.start()); } catch (e) { throw new Error(`The database did not start. The details are in ${dbLog}. ${e?.message || ''}`); }
}
const admin = new pg.Client({ connectionString: url('postgres') });
await admin.connect();
if (!(await admin.query(`select 1 from pg_database where datname='marketing'`)).rowCount) await admin.query('create database marketing');
await admin.end();

/* ---------- app ---------- */
s.port = await pick(s.port || 8080); save();
const address = `http://localhost:${s.port}`;
const app = spawn(process.execPath, [path.join(root, 'src', 'server.js')], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  env: { ...process.env, ...first, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(s.port), PUBLIC_URL: process.env.PUBLIC_URL || address, APP_SECRET: s.secret, DATABASE_URL: url('marketing'), DATABASE_SSL: 'false' },
});
let tail = '', closing = false;
for (const o of [app.stdout, app.stderr]) o.on('data', d => { out.write(d); tail = (tail + d).slice(-2000); });

async function close(code = 0) {
  if (closing) return; closing = true;
  if (app.exitCode === null && app.signalCode === null) { const done = new Promise(r => app.once('exit', r)); app.kill('SIGTERM'); await Promise.race([done, sleep(8000)]); }
  if (win) await pgCtl('stop', '-m', 'fast').catch(() => {});
  else if (db) await db.stop().catch(() => {});
  else try { process.kill(Number(fs.readFileSync(path.join(databaseDir, 'postmaster.pid'), 'utf8').split('\n')[0]), 'SIGINT'); } catch { /* already stopped */ }
  process.reallyExit(code); // everything is closed by now
}
process.on('exit', () => app.kill());
// The database package closes itself on these signals too. The app has to close first, so only this order is kept.
for (const g of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.removeAllListeners(g).on(g, () => { say('\nClosing.'); close(); });
app.on('exit', () => { if (!closing) { console.error(`\nThe tool stopped.\n${tail}\nThe full log is in ${log}.`); close(1); } });

for (let i = 0; i < 120 && !closing && !await isDesk(s.port); i++) await sleep(500);
if (!closing) {
  if (!await isDesk(s.port)) { console.error(`The tool did not answer. The full log is in ${log}.`); await close(1); }
  s.ready = true; save();
  say(`\nThe tool is running at ${address}\nYour data is in ${home}\n\nKeep this window open while you work. Press Ctrl+C here to close the tool.\n`);
  show(address);
}
