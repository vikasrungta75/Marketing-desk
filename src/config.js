import crypto from 'node:crypto';
const prod = process.env.NODE_ENV === 'production';
const need = (k, dev) => {
  const v = process.env[k] || (prod ? '' : dev);
  if (!v) throw new Error(`${k} is not set. See .env.example.`);
  return v;
};
export const config = {
  prod,
  port: Number(process.env.PORT || 8080),
  databaseUrl: need('DATABASE_URL', 'postgres://localhost/marketing'),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  publicUrl: (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || need('PUBLIC_URL', 'http://localhost:8080')).replace(/\/$/, ''),
  key: crypto.createHash('sha256').update(need('APP_SECRET', 'dev-only-secret')).digest(),
  adminEmail: process.env.ADMIN_EMAIL?.toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD,
  claudeModel: process.env.CLAUDE_MODEL || 'claude-opus-5-6',
  // Provider addresses can be pointed at a stand-in server for tests.
  urls: {
    resend: process.env.RESEND_URL || 'https://api.resend.com',
    whatsapp: process.env.WHATSAPP_URL || 'https://graph.facebook.com/v26.0',
    hubspot: process.env.HUBSPOT_URL || 'https://api.hubapi.com',
    buffer: process.env.BUFFER_URL || 'https://api.buffer.com',
    apollo: process.env.APOLLO_URL || 'https://api.apollo.io',
    microsoftLogin: process.env.MICROSOFT_LOGIN_URL || 'https://login.microsoftonline.com',
    graph: process.env.GRAPH_URL || 'https://graph.microsoft.com/v1.0',
    easyleadz: process.env.EASYLEADZ_URL || 'https://easyleadz.com',
    hunter: process.env.HUNTER_URL || 'https://api.hunter.io',
  },
};
// On a computer with no public address, opt-out links would not work, so live mode stays off.
config.local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(config.publicUrl).hostname);
if (prod && (process.env.APP_SECRET || '').length < 32) throw new Error('APP_SECRET must be at least 32 characters.');
