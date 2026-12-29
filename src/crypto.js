import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
const scrypt = promisify(crypto.scrypt);

export function seal(obj, companyId) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.key, iv).setAAD(Buffer.from(companyId));
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
// The company id is part of the seal, so a key copied to another company will not open.
export function open(text, companyId) {
  if (!text) return {};
  const b = Buffer.from(text, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', config.key, b.subarray(0, 12)).setAAD(Buffer.from(companyId));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pw, salt, 64)).toString('hex')}`;
}
export async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(await scrypt(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mac = s => crypto.createHmac('sha256', config.key).update(s).digest('base64url').slice(0, 32);
export const signContact = (companyId, contactId) => `${contactId}.${mac(`u:${companyId}:${contactId}`)}`;
export function readContact(companyId, token) {
  const [id, sig = ''] = String(token).split('.');
  const good = mac(`u:${companyId}:${id}`);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good)) ? id : null;
}
