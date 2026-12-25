import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';

process.env.APP_SECRET = 'test-secret';
process.env.PUBLIC_URL = 'https://waitlist.test';
process.env.WHATSAPP_APP_SECRET = 'meta-secret';
process.env.WHATSAPP_VERIFY_TOKEN = 'verify-me';

/** A stand-in for graph.facebook.com that records what we send. */
let sent = 0;
export const meta = { calls: [] as { url: string; body: any; auth?: string }[], fail: 0 };
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', d => (raw += d));
  req.on('end', () => {
    meta.calls.push({ url: req.url!, body: raw ? JSON.parse(raw) : null, auth: req.headers.authorization });
    res.setHeader('content-type', 'application/json');
    if (meta.fail) {
      res.statusCode = meta.fail;
      return res.end(JSON.stringify({ error: { message: 'Template name does not exist' } }));
    }
    if (req.method === 'GET') return res.end(JSON.stringify({ display_phone_number: '+91 90000 00000', verified_name: 'Test Dining' }));
    res.end(JSON.stringify({ messages: [{ id: `wamid.${process.pid}.${++sent}` }] }));
  });
});
await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
server.unref();
process.env.WHATSAPP_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;

const { openDb } = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { adminKey } = await import('../src/crypto.ts');

export async function start() {
  const db = await openDb(process.env.TEST_DATABASE_URL, null);
  const app = await buildApp(db);
  type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

  let visitors = 0;
  /** A browser with its own cookie and address. */
  const browser = () => {
    let cookie = '';
    const remoteAddress = `10.0.0.${++visitors}`;
    const call = async (method: Method, url: string, payload?: object) => {
      const res = await app.inject({ method, url, payload: payload ?? (method === 'POST' ? {} : undefined), headers: { cookie }, remoteAddress });
      const set = res.headers['set-cookie'];
      if (set) cookie = String(Array.isArray(set) ? set[0] : set).split(';')[0];
      return { status: res.statusCode, body: res.json() };
    };
    return {
      get: (u: string) => call('GET', u),
      post: (u: string, b?: object) => call('POST', u, b),
      put: (u: string, b: object) => call('PUT', u, b),
      patch: (u: string, b: object) => call('PATCH', u, b),
      del: (u: string) => call('DELETE', u),
      cookie: () => cookie,
    };
  };
  const webhook = (value: object, secret = 'meta-secret') => {
    const payload = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value }] }] });
    return app.inject({
      method: 'POST', url: '/api/whatsapp/webhook', payload,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}` },
    });
  };
  /** What `node dist/server/main.js reset-password` asks the running app. */
  const resetPassword = async (email: string) =>
    (await app.inject({ method: 'POST', url: '/api/admin/reset-password', payload: { email }, headers: { authorization: `Bearer ${adminKey()}` } })).json();
  return { db, app, browser, webhook, resetPassword, stop: async () => (await app.close(), await db.close()) };
}
