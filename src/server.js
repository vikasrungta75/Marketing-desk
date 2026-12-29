import { serve } from '@hono/node-server';
import { config } from './config.js';
import { migrate, pool } from './db.js';
import { seed } from './seed/index.js';
import { app } from './app.js';
import { allCompanies, runCompany, publishDue, tidy } from './engine.js';
import { checkMailbox } from './providers/mailbox.js';
import { finishPhones } from './find.js';
import { readMicrosoft, mailLeads } from './leads.js';

await migrate();
await seed();
const server = serve({ fetch: app.fetch, port: config.port, hostname: process.env.HOST || undefined }, i => console.log(`Marketing desk is running on port ${i.port}`));

// One small loop does the sending. Replies are read first, so nobody who answered gets a follow-up.
let busy = false, stopping = false, turn = 0;
async function tick() {
  if (busy || stopping) return;
  busy = true;
  try {
    for (const c of await allCompanies()) {
      try {
        if (c.mode === 'live' && turn % 4 === 0) await checkMailbox(c);
        if (turn % 4 === 0) await readMicrosoft(c); // reading and noting leads reaches nobody outside, so practice mode does it too
        await mailLeads(c);
        await tidy(c); await runCompany(c); await publishDue(c); await finishPhones(c);
      } catch (e) { console.error(`${c.slug}:`, e.message); }
    }
  } catch (e) { console.error('worker:', e.message); } finally { busy = false; turn++; }
}
const timer = setInterval(tick, 30000);
// 'disconnect' fires when the desktop window that started this app has gone.
for (const s of ['SIGTERM', 'SIGINT', 'disconnect']) process.once(s, async () => {
  stopping = true; clearInterval(timer); server.close();
  for (let i = 0; busy && i < 50; i++) await new Promise(r => setTimeout(r, 500));
  await pool.end(); process.exit(0);
});
