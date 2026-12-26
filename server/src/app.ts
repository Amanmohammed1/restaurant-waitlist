import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import { buildFloor, footprint } from '../../shared/layout.ts';
import { IMAGE_KINDS, type ImageKind, MESSAGE_KINDS, type Floor, type Role, type Settings } from '../../shared/types.ts';
import { config } from './config.ts';
import { adminKey, checkPassword, encrypt, hashPassword, newToken, same, sha256, validSignature } from './crypto.ts';
import type { Db } from './db.ts';
import { AppError, notFound } from './errors.ts';
import { guestView, joinInfo } from './guest.ts';
import { saveImage } from './images.ts';
import { hostState, Live } from './live.ts';
import { publicUrl, rememberOrigin } from './messages.ts';
import { createDemo, createOutlet, fillDemo, saveFloor } from './outlets.ts';
import { loadOutlet, loadWorld, toMessage, toOutlet, toParty } from './store.ts';
import * as waitlist from './waitlist.ts';
import { checkConnection, receive } from './whatsapp.ts';

interface Session {
  id: string;
  outletId: string;
  userId: string | null;
  role: Role;
}
declare module 'fastify' {
  interface FastifyRequest {
    session: Session;
  }
}

const DAY = 86_400_000;
const LIFETIME: Record<Role, number> = { manager: 30 * DAY, host: 365 * DAY };

// JSON schema shorthands. Fastify checks every request body against these.
const str = (max: number, min = 0) => ({ type: 'string', maxLength: max, minLength: min });
const int = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const uuid = { type: 'string', format: 'uuid' };
const bool = { type: 'boolean' };
const maybe = (s: { type: string }) => ({ ...s, type: [s.type, 'null'] });
const list = (items: object, maxItems: number, minItems = 0) => ({ type: 'array', items, maxItems, minItems });
const body = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  body: { type: 'object', properties, required, additionalProperties: false },
});
const partyFields = { name: str(60), phone: maybe(str(24)), size: int(1, 40), areaId: maybe(uuid), note: str(120) };
const limit = (max: number, minutes: number) => ({ rateLimit: { max, timeWindow: minutes * 60_000 } });

export async function buildApp(db: Db, { webDir = resolve('dist/web') } = {}) {
  const app = Fastify({ trustProxy: true, bodyLimit: 512 * 1024, logger: config.production ? { level: 'warn' } : false });
  const live = new Live(db);
  await live.start();
  // Closing waits for open connections, so the live screens are let go first. They reconnect by themselves.
  app.addHook('preClose', async () => live.stop());

  await app.register(cookie);
  await app.register(rateLimit, { global: false, errorResponseBuilder: () => new AppError(429, 'Too many tries. Please wait a minute and try again.') });

  app.setErrorHandler((e: any, _req, reply) => {
    if (e.validation) return reply.code(400).send({ error: 'Please check the form and try again.', detail: e.message });
    const code = e.statusCode ?? 500;
    if (code >= 500) console.error(e);
    return reply.code(code).send({ error: code >= 500 ? 'Something went wrong on our side. Please try again.' : e.message });
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY' });
    const { origin } = req.headers;
    if (req.method !== 'GET' && origin && !req.url.startsWith('/api/whatsapp/webhook') && new URL(origin).host !== req.host)
      throw new AppError(403, 'This request came from another site.');
  });

  /* ---------- Sessions ---------- */

  async function signIn(req: FastifyRequest, reply: FastifyReply, s: { outletId: string; userId?: string; role: Role; device?: string }) {
    const token = newToken();
    await db.query('insert into sessions (token_hash, outlet_id, user_id, role, device, expires_at) values ($1, $2, $3, $4, $5, $6)', [
      sha256(token), s.outletId, s.userId ?? null, s.role, s.device ?? '', new Date(Date.now() + LIFETIME[s.role]),
    ]);
    reply.setCookie('sid', token, { path: '/', httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https', maxAge: LIFETIME[s.role] / 1000 });
  }

  const staff = (...roles: Role[]) => async (req: FastifyRequest) => {
    const [row] = req.cookies.sid
      ? await db.query('select * from sessions where token_hash = $1 and expires_at > now()', [sha256(req.cookies.sid)])
      : [];
    if (!row) throw new AppError(401, 'Please sign in.');
    if (roles.length && !roles.includes(row.role)) throw new AppError(403, 'Only a manager can do this.');
    req.session = { id: row.id, outletId: row.outlet_id, userId: row.user_id, role: row.role };
    if (Date.now() - +row.last_seen > 5 * 60_000)
      await db.query('update sessions set last_seen = now(), expires_at = $2 where id = $1', [row.id, new Date(Date.now() + LIFETIME[row.role as Role])]);
    rememberOrigin(`${req.protocol}://${req.host}`);
  };
  const host = { preHandler: staff() };
  const manager = { preHandler: staff('manager') };

  app.get('/api/config', async req => ({
    signup: config.allowSignup, demo: config.allowDemo, signedIn: await staff()(req).then(() => true, () => false),
  }));
  app.get('/healthz', async () => {
    await db.query('select 1');
    return { ok: true };
  });

  app.post<{ Body: { restaurant: string; email: string; password: string; tables: Record<string, number>; timezone?: string } }>(
    '/api/signup',
    {
      config: limit(10, 60),
      schema: body(
        {
          restaurant: str(60, 1), email: { ...str(200), format: 'email' }, password: str(200, 8), timezone: str(60),
          tables: { type: 'object', propertyNames: { enum: ['2', '4', '6', '8'] }, additionalProperties: int(0, 40) },
        },
        ['restaurant', 'email', 'password', 'tables'],
      ),
    },
    async (req, reply) => {
      if (!config.allowSignup) throw new AppError(403, 'New sign-ups are closed on this server.');
      const { restaurant, password, tables } = req.body;
      const email = req.body.email.trim().toLowerCase();
      const hash = await hashPassword(password);
      const { outletId, userId } = await db.transaction(async tx => {
        const [user] = await tx.query('insert into users (email, password_hash) values ($1, $2) on conflict (email) do nothing returning id', [email, hash]);
        if (!user) throw new AppError(409, 'There is already an account with this email. Please sign in.');
        let timezone: string | undefined;
        try {
          timezone = req.body.timezone && new Intl.DateTimeFormat('en', { timeZone: req.body.timezone }) ? req.body.timezone : undefined;
        } catch {}
        const outletId = await createOutlet(tx, restaurant.trim(), { timezone });
        await tx.query('insert into members (user_id, outlet_id) values ($1, $2)', [user.id, outletId]);
        return { outletId, userId: user.id as string };
      });
      await db.tenant(outletId, tx => saveFloor(tx, outletId, buildFloor(tables, randomUUID)));
      await signIn(req, reply, { outletId, userId, role: 'manager' });
      return { ok: true };
    },
  );

  app.post<{ Body: { email: string; password: string } }>(
    '/api/login',
    { config: limit(10, 1), schema: body({ email: str(200, 1), password: str(200, 1) }) },
    async (req, reply) => {
      const [user] = await db.query(
        'select u.id, u.password_hash, m.outlet_id, m.role from users u join members m on m.user_id = u.id where u.email = $1 limit 1',
        [req.body.email.trim().toLowerCase()],
      );
      if (!user || !(await checkPassword(req.body.password, user.password_hash))) throw new AppError(401, 'The email or password is not correct.');
      await signIn(req, reply, { outletId: user.outlet_id, userId: user.id, role: user.role });
      return { ok: true };
    },
  );

  app.post<{ Body: { current: string; next: string } }>(
    '/api/password',
    { ...manager, config: limit(10, 10), schema: body({ current: str(200, 1), next: str(200, 8) }) },
    async req => {
      const [user] = await db.query('select id, password_hash from users where id = $1', [req.session.userId]);
      if (!user) throw new AppError(403, 'A demo restaurant has no password.');
      if (!(await checkPassword(req.body.current, user.password_hash))) throw new AppError(400, 'The current password is not correct.');
      await db.query('update users set password_hash = $2 where id = $1', [user.id, await hashPassword(req.body.next)]);
      await db.query('delete from sessions where user_id = $1 and id <> $2', [user.id, req.session.id]);
      return { ok: true };
    },
  );

  /** For support staff with access to the server: `node dist/server/main.js reset-password <email>`. */
  app.post<{ Body: { email: string } }>('/api/admin/reset-password', { config: limit(10, 1), schema: body({ email: str(200) }) }, async req => {
    if (!same(req.headers.authorization ?? '', `Bearer ${adminKey()}`)) throw notFound('This page');
    const password = newToken().slice(0, 16);
    const [user] = await db.query('update users set password_hash = $2 where email = $1 returning id', [req.body.email.trim().toLowerCase(), await hashPassword(password)]);
    if (!user) throw notFound('This account');
    await db.query('delete from sessions where user_id = $1', [user.id]);
    return { password };
  });

  const hexColor = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
  app.post<{ Body: { name?: string; color?: string } }>('/api/demo', { config: limit(20, 60), schema: body({ name: str(60, 1), color: hexColor }, []) }, async (req, reply) => {
    if (!config.allowDemo) throw new AppError(403, 'The demo is not available on this server.');
    await signIn(req, reply, { outletId: await createDemo(db, req.body), role: 'manager' });
    return { ok: true };
  });

  app.post<{ Body: { code: string } }>('/api/pair', { config: limit(10, 1), schema: body({ code: str(12, 6) }) }, async (req, reply) => {
    const [row] = await db.query('delete from pair_codes where code_hash = $1 and expires_at > now() returning outlet_id', [sha256(req.body.code.replace(/\D/g, ''))]);
    if (!row) throw new AppError(400, 'This code is wrong or too old. Ask the manager for a new one.');
    const agent = req.headers['user-agent'] ?? '';
    const device = /iPad/.test(agent) ? 'iPad' : /iPhone/.test(agent) ? 'iPhone' : /Android/.test(agent) ? 'Android device' : /Mac/.test(agent) ? 'Mac or iPad' : /Windows/.test(agent) ? 'Windows computer' : 'Browser';
    await signIn(req, reply, { outletId: row.outlet_id, role: 'host', device });
    return { ok: true };
  });

  app.post('/api/logout', host, async (req, reply) => {
    await db.query('delete from sessions where id = $1', [req.session.id]);
    live.drop(req.session.id);
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });

  /* ---------- Host screen ---------- */

  const act = <T>(req: FastifyRequest, fn: (w: waitlist.World) => Promise<T>) => waitlist.change(db, req.session.outletId, req.session.role, fn);

  app.get('/api/state', host, async req => ({ ...(await db.tenant(req.session.outletId, tx => hostState(tx, req.session.outletId))), role: req.session.role }));
  app.get('/api/stream', host, (req, reply) => live.connect(req, reply, { outletId: req.session.outletId, role: req.session.role, sessionId: req.session.id }));

  app.post<{ Body: waitlist.NewParty }>('/api/parties', { ...host, schema: body(partyFields, ['size']) }, async req => {
    const { party, event } = await act(req, w => waitlist.addParty(w, req.body));
    return { id: party.id, event };
  });
  app.post<{ Body: waitlist.NewParty & { tableIds: string[] } }>(
    '/api/walkins',
    { ...host, schema: body({ ...partyFields, tableIds: list(uuid, 4, 1) }, ['size', 'tableIds']) },
    async req => {
      const { party, event } = await act(req, w => waitlist.seatWalkIn(w, req.body.tableIds, req.body));
      return { id: party.id, event };
    },
  );
  app.patch<{ Params: { id: string }; Body: Partial<waitlist.NewParty> }>('/api/parties/:id', { ...host, schema: body(partyFields, []) }, async req => ({
    event: (await act(req, w => waitlist.updateDetails(w, req.params.id, req.body))).event,
  }));

  type ActionBody = { tableIds?: string[]; minutes?: number };
  const actions: Record<string, (w: waitlist.World, id: string, b: ActionBody) => Promise<{ event: number }>> = {
    notify: (w, id, b) => waitlist.notify(w, id, b.tableIds ?? []),
    seat: (w, id, b) => waitlist.seat(w, id, b.tableIds),
    move: (w, id, b) => waitlist.move(w, id, b.tableIds ?? []),
    release: waitlist.release,
    hold: (w, id, b) => waitlist.holdLonger(w, id, b.minutes ?? 5),
    delay: (w, id, b) => waitlist.delay(w, id, b.minutes ?? 10, false),
    ready: waitlist.readyNow,
    still: (w, id, b) => waitlist.stillSeated(w, id, b.minutes ?? 15),
    clear: waitlist.clear,
    noshow: waitlist.noShow,
    leave: waitlist.leave,
    'put-back': waitlist.putBack,
  };
  const needsTable = new Set(['notify', 'move']);
  app.post<{ Params: { id: string; action: string }; Body: ActionBody }>(
    '/api/parties/:id/:action',
    { ...host, schema: body({ tableIds: list(uuid, 4), minutes: int(1, 240) }, []) },
    async req => {
      const run = Object.hasOwn(actions, req.params.action) ? actions[req.params.action] : undefined;
      if (!run) throw notFound('This action');
      if (needsTable.has(req.params.action) && !req.body.tableIds?.length) throw new AppError(400, 'Choose a table first.');
      return { event: (await act(req, w => run(w, req.params.id, req.body))).event };
    },
  );
  app.post<{ Params: { id: string } }>('/api/undo/:id', host, async req => {
    await act(req, w => waitlist.undo(w, Number(req.params.id)));
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/messages/:id/sent', host, async req => {
    await act(req, w => w.tx.query(`update messages set status = 'sent' where id = $1 and status = 'todo'`, [req.params.id]));
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/parties/:id/messages', host, req =>
    db.tenant(req.session.outletId, async tx => (await tx.query('select * from messages where party_id = $1 order by at', [req.params.id])).map(toMessage)),
  );
  app.get<{ Querystring: { phone?: string } }>('/api/lookup', host, req =>
    db.tenant(req.session.outletId, async tx => {
      const outlet = await loadOutlet(tx, req.session.outletId);
      let phone: string | null = null;
      try {
        phone = waitlist.normalisePhone(req.query.phone, outlet.countryCode);
      } catch {}
      const rows = phone ? await tx.query(`select name, status from parties where phone = $1 order by joined_at desc`, [phone]) : [];
      return { name: rows.find(r => r.name !== 'Guest')?.name ?? null, visits: rows.filter(r => r.status === 'done').length };
    }),
  );

  /* ---------- Today ---------- */

  app.get<{ Querystring: { back?: string } }>('/api/day', host, req =>
    db.tenant(req.session.outletId, async tx => {
      const outlet = await loadOutlet(tx, req.session.outletId);
      const back = Math.min(365, Math.max(0, Number(req.query.back) || 0));
      // A restaurant day ends at 4 am, so late dinners count for the evening they started.
      const rows = await tx.query(
        `with day as (select date_trunc('day', (now() at time zone $2) - interval '4 hours') + interval '4 hours' - make_interval(days => $3) as start)
         select p.*, (select start::text from day) as day from parties p, day
         where p.outlet_id = $1 and p.joined_at >= day.start at time zone $2 and p.joined_at < (day.start + interval '1 day') at time zone $2
         order by p.joined_at desc`,
        [outlet.id, outlet.timezone, back],
      );
      const parties = rows.map(toParty);
      const seated = parties.filter(p => p.seatedAt);
      const waited = seated.filter(p => p.source !== 'walkin').map(p => (p.seatedAt! - p.joinedAt) / 60_000);
      const lost = parties.filter(p => p.status === 'left' || p.status === 'noshow');
      const quoted = seated.filter(p => p.quoteHigh !== null);
      return {
        guests: seated.reduce((n, p) => n + p.size, 0),
        parties: seated.length,
        averageWait: waited.length ? Math.round(waited.reduce((a, b) => a + b, 0) / waited.length) : null,
        lost: lost.length,
        onTime: quoted.length ? Math.round((100 * quoted.filter(p => (p.seatedAt! - p.joinedAt) / 60_000 <= p.quoteHigh! + 5).length) / quoted.length) : null,
        list: parties.filter(p => p.status !== 'waiting' && p.status !== 'notified'),
      };
    }),
  );

  /* ---------- Setup ---------- */

  app.put<{ Body: Floor }>(
    '/api/floor',
    {
      ...manager,
      schema: body({
        areas: list({ type: 'object', required: ['id', 'name', 'cols', 'rows'], additionalProperties: false, properties: { id: uuid, name: str(24, 1), cols: int(6, 40), rows: int(3, 40) } }, 12, 1),
        tables: list(
          {
            type: 'object', additionalProperties: false,
            required: ['id', 'areaId', 'label', 'seats', 'minParty', 'shape', 'x', 'y', 'rotated', 'joins'],
            properties: {
              id: uuid, areaId: uuid, label: str(5, 1), seats: int(1, 40), minParty: int(1, 40), shape: { enum: ['round', 'square', 'long'] },
              x: int(0, 40), y: int(0, 40), rotated: bool, joins: list(uuid, 12),
            },
          },
          200,
        ),
      }),
    },
    async req => {
      const { areas, tables } = req.body;
      const seen = new Set<string>();
      for (const t of tables) {
        const area = areas.find(a => a.id === t.areaId);
        const f = footprint(t);
        if (!area || t.x + f.w > area.cols || t.y + f.h > area.rows) throw new AppError(400, `Table ${t.label} is outside its area.`);
        if (seen.has(t.label)) throw new AppError(400, `There are two tables with the number ${t.label}.`);
        seen.add(t.label);
        t.minParty = Math.min(t.minParty, t.seats);
        t.joins = t.joins.filter(id => tables.some(o => o.id === id && o.areaId === t.areaId));
      }
      await act(req, async w => {
        const used = w.parties.flatMap(p => p.tableIds).find(id => !tables.some(t => t.id === id));
        if (used) throw new AppError(409, `Table ${w.tables.find(t => t.id === used)?.label} is in use. Clear it before you delete it.`);
        await saveFloor(w.tx, w.outlet.id, req.body);
        await w.tx.query('update parties set area_id = null where outlet_id = $1 and area_id is not null and not (area_id = any($2))', [w.outlet.id, areas.map(a => a.id)]);
      });
      return { ok: true };
    },
  );

  app.patch<{ Body: { name?: string; timezone?: string; countryCode?: string; open?: boolean; settings?: Partial<Settings> } }>(
    '/api/outlet',
    {
      ...manager,
      schema: body(
        {
          name: str(60, 1), timezone: str(60), countryCode: { type: 'string', pattern: '^[1-9]\\d{0,3}$' }, open: bool,
          settings: {
            type: 'object', additionalProperties: false,
            properties: {
              color: hexColor, holdMinutes: int(3, 60), maxDelays: int(0, 5), skipLimit: int(1, 10),
              dining: list(int(10, 300), 4, 4), selfJoin: bool, maxOnlineParty: int(1, 40),
              messages: {
                type: 'object', additionalProperties: false,
                properties: Object.fromEntries(MESSAGE_KINDS.map(k => [k, { type: 'object', additionalProperties: false, required: ['on', 'text'], properties: { on: bool, text: str(500, 1) } }])),
              },
            },
          },
        },
        [],
      ),
    },
    async req => {
      const { name, timezone, countryCode, open, settings } = req.body;
      if (timezone)
        try {
          new Intl.DateTimeFormat('en', { timeZone: timezone });
        } catch {
          throw new AppError(400, 'This time zone is not known.');
        }
      await act(req, w => {
        const next = { ...w.settings, ...settings, messages: { ...w.settings.messages, ...settings?.messages } };
        return w.tx.query(
          'update outlets set name = coalesce($2, name), timezone = coalesce($3, timezone), country_code = coalesce($4, country_code), open = coalesce($5, open), settings = $6 where id = $1',
          [w.outlet.id, name?.trim() || null, timezone ?? null, countryCode ?? null, open ?? null, JSON.stringify(next)],
        );
      });
      return { ok: true };
    },
  );

  const imageKind = { type: 'object', properties: { kind: { enum: IMAGE_KINDS } } };
  app.put<{ Params: { kind: ImageKind }; Body: { data: string } }>(
    '/api/images/:kind',
    { ...manager, bodyLimit: 2 * 1024 * 1024, schema: { ...body({ data: str(1_900_000, 1) }), params: imageKind } },
    async req => {
      await act(req, w => saveImage(w.tx, w.outlet.id, req.params.kind, Buffer.from(req.body.data, 'base64')));
      return { ok: true };
    },
  );
  app.delete<{ Params: { kind: ImageKind } }>('/api/images/:kind', { ...manager, schema: { params: imageKind } }, async req => {
    await act(req, w => saveImage(w.tx, w.outlet.id, req.params.kind, null));
    return { ok: true };
  });

  app.get('/api/qr', host, async req => {
    const outlet = await db.tenant(req.session.outletId, tx => loadOutlet(tx, req.session.outletId));
    const url = `${publicUrl()}/q/${outlet.slug}`;
    return { url, svg: await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) };
  });

  app.get('/api/devices', manager, async req => {
    const rows = await db.query(`select id, device, last_seen from sessions where outlet_id = $1 and role = 'host' and expires_at > now() order by created_at`, [req.session.outletId]);
    return rows.map(r => ({ id: r.id, name: r.device, lastSeen: +r.last_seen }));
  });
  app.post('/api/devices/code', manager, async req => {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    await db.query('delete from pair_codes where outlet_id = $1', [req.session.outletId]);
    await db.query('insert into pair_codes (code_hash, outlet_id, expires_at) values ($1, $2, $3) on conflict (code_hash) do update set outlet_id = $2, expires_at = $3', [
      sha256(code), req.session.outletId, new Date(Date.now() + 10 * 60_000),
    ]);
    return { code };
  });
  app.delete<{ Params: { id: string } }>('/api/devices/:id', manager, async req => {
    await db.query(`delete from sessions where id = $1 and outlet_id = $2 and role = 'host'`, [req.params.id, req.session.outletId]);
    live.drop(req.params.id);
    return { ok: true };
  });

  app.post('/api/demo/reset', manager, async req => {
    await act(req, async w => {
      if (!w.outlet.isDemo) throw new AppError(403, 'This is not a demo restaurant.');
      await fillDemo(w.tx, w.outlet.id);
    });
    return { ok: true };
  });

  /* ---------- WhatsApp ---------- */

  app.put<{ Body: { phoneId: string; token: string; language: string } }>(
    '/api/whatsapp',
    { ...manager, schema: body({ phoneId: { type: 'string', pattern: '^\\d{5,20}$' }, token: str(1000, 20), language: { type: 'string', pattern: '^[a-z]{2}(_[A-Z]{2})?$' } }) },
    async req => {
      const { phoneId, token, language } = req.body;
      const info = await checkConnection(phoneId, token);
      try {
        await act(req, async w => {
          if (w.outlet.isDemo) throw new AppError(403, 'A demo restaurant cannot send automatic messages.');
          await w.tx.query(`update outlets set whatsapp = 'cloud', whatsapp_phone_id = $2 where id = $1`, [w.outlet.id, phoneId]);
          await w.tx.query('insert into whatsapp_tokens (outlet_id, token, language) values ($1, $2, $3) on conflict (outlet_id) do update set token = $2, language = $3', [w.outlet.id, encrypt(token), language]);
        });
      } catch (e: any) {
        if (e.code === '23505') throw new AppError(409, 'This WhatsApp number is already connected to another restaurant.');
        throw e;
      }
      return info;
    },
  );
  app.delete('/api/whatsapp', manager, async req => {
    await act(req, async w => {
      await w.tx.query(`update outlets set whatsapp = 'manual', whatsapp_phone_id = null where id = $1`, [w.outlet.id]);
      await w.tx.query('delete from whatsapp_tokens where outlet_id = $1', [w.outlet.id]);
      await w.tx.query(`update messages set status = 'failed', error = 'WhatsApp was disconnected' where outlet_id = $1 and status = 'queued'`, [w.outlet.id]);
    });
    return { ok: true };
  });

  app.get<{ Querystring: Record<string, string> }>('/api/whatsapp/webhook', async (req, reply) => {
    const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
    if (mode !== 'subscribe' || !config.whatsapp.verifyToken || token !== config.whatsapp.verifyToken) return reply.code(403).send('Forbidden');
    return reply.type('text/plain').send(challenge);
  });
  await app.register(async scope => {
    // The signature covers the exact bytes, so this route keeps the raw body.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, raw, done) => done(null, raw));
    scope.post<{ Body: Buffer }>('/api/whatsapp/webhook', async (req, reply) => {
      const { appSecret } = config.whatsapp;
      if (!appSecret || !validSignature(req.body, req.headers['x-hub-signature-256'] as string, appSecret)) return reply.code(403).send('Forbidden');
      await receive(db, JSON.parse(req.body.toString('utf8')));
      return { ok: true };
    });
  });

  /* ---------- Guests ---------- */

  async function outletBySlug(slug: string) {
    const [row] = await db.query('select * from outlets where slug = $1', [slug]);
    if (!row) throw notFound('This restaurant');
    return toOutlet(row);
  }
  type GuestParams = { Params: { slug: string; token: string } };

  app.get<{ Params: { slug: string } }>('/api/q/:slug', async req => {
    const { id } = await outletBySlug(req.params.slug);
    return db.tenant(id, async tx => joinInfo(await loadWorld(tx, id)));
  });

  app.get<{ Params: { slug: string; kind: ImageKind } }>('/api/images/:slug/:kind', { schema: { params: imageKind } }, async (req, reply) => {
    const { id } = await outletBySlug(req.params.slug);
    const [image] = await db.tenant(id, tx => tx.query('select type, data from images where outlet_id = $1 and kind = $2', [id, req.params.kind]));
    if (!image) throw notFound('This picture');
    return reply.type(image.type).header('cache-control', 'public, max-age=31536000, immutable').send(Buffer.from(image.data));
  });

  app.post<{ Params: { slug: string }; Body: waitlist.NewParty }>(
    '/api/q/:slug/join',
    { config: limit(30, 10), schema: body({ name: str(60, 1), phone: str(24, 1), size: int(1, 40), areaId: maybe(uuid) }, ['name', 'phone', 'size']) },
    async req => {
      const outlet = await outletBySlug(req.params.slug);
      if (!outlet.open || !outlet.settings.selfJoin) throw new AppError(409, 'The online waitlist is closed now. Please speak to the host.');
      if (req.body.size > outlet.settings.maxOnlineParty) throw new AppError(400, 'Please speak to the host for a party this large.');
      const { party } = await waitlist.change(db, outlet.id, 'guest', w => waitlist.addParty(w, { ...req.body, source: 'guest' }));
      return { token: party.token };
    },
  );

  async function guestParty(slug: string, token: string) {
    const outlet = await outletBySlug(slug);
    return db.tenant(outlet.id, async tx => {
      const [row] = await tx.query('select * from parties where token = $1', [token]);
      if (!row) throw notFound('This waitlist page');
      return { outlet, party: toParty(row), view: guestView(await loadWorld(tx, outlet.id), toParty(row)) };
    });
  }
  app.get<GuestParams>('/api/q/:slug/:token', async req => (await guestParty(req.params.slug, req.params.token)).view);
  app.get<GuestParams>('/api/q/:slug/:token/stream', async (req, reply) => {
    const { outlet, party } = await guestParty(req.params.slug, req.params.token);
    await live.connect(req, reply, { outletId: outlet.id, token: party.token });
  });

  const guestActions: Record<string, (w: waitlist.World, id: string, b: { minutes?: number; at?: number }) => Promise<unknown>> = {
    'on-my-way': waitlist.onMyWay,
    more: (w, id, b) => waitlist.delay(w, id, Math.min(b.minutes ?? 10, 30), true),
    later: (w, id, b) => waitlist.comeLater(w, id, b.at ?? 0),
    ready: waitlist.readyNow,
    leave: waitlist.leave,
  };
  app.post<GuestParams & { Params: { action: string }; Body: { minutes?: number; at?: number } }>(
    '/api/q/:slug/:token/:action',
    { config: limit(60, 10), schema: body({ minutes: int(5, 30), at: { type: 'number' } }, []) },
    async req => {
      const run = Object.hasOwn(guestActions, req.params.action) ? guestActions[req.params.action] : undefined;
      if (!run) throw notFound('This action');
      const { outlet, party } = await guestParty(req.params.slug, req.params.token);
      await waitlist.change(db, outlet.id, 'guest', w => run(w, party.id, req.body));
      return (await guestParty(req.params.slug, req.params.token)).view;
    },
  );

  /* ---------- Web app ---------- */

  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' || req.url.startsWith('/api/') || !existsSync(join(webDir, 'index.html'))) return reply.code(404).send({ error: 'Not found.' });
    return reply.header('cache-control', 'no-cache').sendFile('index.html');
  });
  if (existsSync(webDir))
    await app.register(fastifyStatic, {
      root: webDir,
      setHeaders: (res, path) => void res.header('cache-control', path.startsWith(join(webDir, 'assets')) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
  return app;
}
