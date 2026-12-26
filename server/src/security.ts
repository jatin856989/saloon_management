import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { env } from './env';

export const hashPassword = (pw: string) => hash(pw); // argon2id
export const checkPassword = (h: string, pw: string) => verify(h, pw);
export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const key = createHash('sha256').update(env.ENCRYPTION_KEY).digest();
export function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(data: string) {
  const b = Buffer.from(data, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
export function hmacMatches(secret: string, data: string | Buffer, given: string) {
  if (!secret) return false;
  const a = Buffer.from(createHmac('sha256', secret).update(data).digest('hex'));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
