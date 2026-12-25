import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.ts';

const derive = promisify(scrypt) as (password: string, salt: Buffer, size: number) => Promise<Buffer>;
export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 32)).toString('hex')}`;
}
export async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':').map(x => Buffer.from(x, 'hex'));
  return timingSafeEqual(await derive(password, salt, 32), hash);
}

const key = createHash('sha256').update(config.secret).digest();
export function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
export function decrypt(text: string) {
  const b = Buffer.from(text, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return d.update(b.subarray(12, -16)).toString('utf8') + d.final('utf8');
}

/** Compares in constant time, so the answer time gives nothing away. */
export const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** Checks the X-Hub-Signature-256 header that Meta sends with each webhook. */
export const validSignature = (body: Buffer, header: string | undefined, appSecret: string) =>
  same(header ?? '', `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`);

/** Lets the command line on this machine talk to the running app. */
export const adminKey = () => createHmac('sha256', config.secret).update('admin').digest('hex');
