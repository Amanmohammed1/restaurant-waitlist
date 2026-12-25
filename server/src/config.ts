import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
const production = env.NODE_ENV === 'production';
const dataDir = env.DATA_DIR || 'data';

/** Encrypts WhatsApp tokens. Kept in the data folder when it is not set, so a single container works without setup. */
function secret(): string {
  if (env.APP_SECRET) return env.APP_SECRET;
  if (env.DATABASE_URL && production) throw new Error('Set APP_SECRET to a long random value.');
  const file = join(dataDir, 'secret');
  if (!existsSync(file)) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8');
}

export const config = {
  production,
  dataDir,
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL,
  secret: secret(),
  /** Public address used in guest links and QR codes, for example https://waitlist.example.com */
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || undefined)?.replace(/\/$/, ''),
  allowSignup: env.ALLOW_SIGNUP !== 'false',
  allowDemo: env.ALLOW_DEMO !== 'false',
  demoDays: Number(env.DEMO_DAYS ?? 7),
  whatsapp: {
    baseUrl: env.WHATSAPP_API_URL ?? 'https://graph.facebook.com/v23.0',
    appSecret: env.WHATSAPP_APP_SECRET,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN,
  },
};
