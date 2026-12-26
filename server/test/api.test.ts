import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { HostState } from '../../shared/types.ts';
import { meta, start } from './setup.ts';

let ctx: Awaited<ReturnType<typeof start>>;
beforeAll(async () => void (ctx = await start()));
afterAll(() => ctx.stop());
beforeEach(() => {
  meta.calls = [];
  meta.fail = 0;
});

let n = 0;
async function restaurant(tables: Record<string, number> = { 2: 1, 4: 2 }) {
  const b = ctx.browser();
  const email = `owner${++n}-${Date.now()}@example.com`;
  expect((await b.post('/api/signup', { restaurant: 'Test Dining', email, password: 'long-password', tables })).status).toBe(200);
  const state = async () => (await b.get('/api/state')).body as HostState;
  const s = await state();
  return { ...b, email, state, slug: s.outlet.slug, table: (label: string) => s.tables.find(t => t.label === label)!.id };
}
const party = (s: HostState, id: string) => s.parties.find(p => p.id === id)!;

it('signs up, builds a floor plan, and signs in again', async () => {
  const r = await restaurant({ 2: 3, 4: 4, 6: 1 });
  const s = await r.state();
  expect(s.tables.map(t => t.seats)).toEqual([2, 2, 2, 4, 4, 4, 4, 6]);
  const other = ctx.browser();
  expect((await other.get('/api/state')).status).toBe(401);
  expect((await other.post('/api/login', { email: r.email, password: 'wrong-password' })).status).toBe(401);
  expect((await other.post('/api/login', { email: r.email.toUpperCase(), password: 'long-password' })).status).toBe(200);
  expect((await other.get('/api/state')).body.outlet.slug).toBe(r.slug);
  expect((await other.post('/api/signup', { restaurant: 'X', email: r.email, password: 'long-password', tables: {} })).status).toBe(409);
});

it('changes a password and resets a lost one', async () => {
  const r = await restaurant();
  const other = ctx.browser();
  await other.post('/api/login', { email: r.email, password: 'long-password' });
  expect((await r.post('/api/password', { current: 'wrong', next: 'second-password' })).status).toBe(400);
  expect((await r.post('/api/password', { current: 'long-password', next: 'second-password' })).status).toBe(200);
  expect((await r.get('/api/state')).status).toBe(200);
  expect((await other.get('/api/state')).status).toBe(401);
  expect((await other.post('/api/login', { email: r.email, password: 'second-password' })).status).toBe(200);

  expect((await other.post('/api/admin/reset-password', { email: r.email })).status).toBe(404);
  const { password } = await ctx.resetPassword(r.email);
  expect((await other.get('/api/state')).status).toBe(401);
  expect((await other.post('/api/login', { email: r.email, password })).status).toBe(200);
});

it('takes a party from the queue to a table and back out', async () => {
  const r = await restaurant();
  const { id } = (await r.post('/api/parties', { name: 'Asha', phone: '98765 43210', size: 4, note: 'High chair' })).body;
  let s = await r.state();
  expect(party(s, id)).toMatchObject({ name: 'Asha', phone: '919876543210', status: 'waiting', quoteLow: 0, quoteHigh: 5 });
  expect(s.messages[id]).toMatchObject({ kind: 'joined', status: 'todo' });
  expect(s.messages[id].body).toContain(`https://waitlist.test/q/${r.slug}/`);
  expect((await r.post('/api/parties', { phone: '+91 9876543210', size: 2 })).status).toBe(409);
  expect((await r.post('/api/parties', { phone: '12345', size: 2 })).status).toBe(400);

  expect((await r.post(`/api/parties/${id}/notify`, { tableIds: [r.table('2')] })).status).toBe(200);
  s = await r.state();
  expect(party(s, id)).toMatchObject({ status: 'notified', tableLabel: '2' });
  expect(s.messages[id].body).toContain('table 2 is ready');
  await r.post(`/api/messages/${s.messages[id].id}/sent`);
  expect((await r.state()).messages[id].status).toBe('sent');

  expect((await r.post(`/api/parties/${id}/seat`)).status).toBe(200);
  expect((await r.post(`/api/parties/${id}/notify`, { tableIds: [r.table('3')] })).status).toBe(409);
  expect((await r.post(`/api/parties/${id}/move`, { tableIds: [r.table('3')] })).status).toBe(200);
  expect(party(await r.state(), id)).toMatchObject({ status: 'seated', tableLabel: '3' });
  expect((await r.post(`/api/parties/${id}/clear`)).status).toBe(200);
  expect((await r.state()).parties).toHaveLength(0);

  const day = (await r.get('/api/day')).body;
  expect(day).toMatchObject({ guests: 4, parties: 1, lost: 0, averageWait: 0, onTime: 100 });
  expect((await r.get('/api/lookup?phone=9876543210')).body).toEqual({ name: 'Asha', visits: 1 });
});

it('never gives one table to two parties, even at the same moment', async () => {
  const r = await restaurant();
  const ids = await Promise.all([1, 2, 3, 4, 5].map(async () => (await r.post('/api/parties', { size: 2 })).body.id));
  const results = await Promise.all(ids.map(id => r.post(`/api/parties/${id}/notify`, { tableIds: [r.table('1')] })));
  expect(results.map(x => x.status).sort()).toEqual([200, 409, 409, 409, 409]);
  expect(results.find(x => x.status === 409)!.body.error).toContain('just taken');
  expect((await r.state()).parties.filter(p => p.status === 'notified')).toHaveLength(1);
});

it('undoes the last action, but not after a later change', async () => {
  const r = await restaurant();
  const added = (await r.post('/api/parties', { name: 'Ravi', size: 4 })).body;
  const notified = (await r.post(`/api/parties/${added.id}/notify`, { tableIds: [r.table('2')] })).body;
  expect((await r.post(`/api/undo/${added.event}`)).status).toBe(409);
  expect((await r.post(`/api/undo/${notified.event}`)).status).toBe(200);
  expect(party(await r.state(), added.id)).toMatchObject({ status: 'waiting', tableIds: [] });
  expect((await r.post(`/api/undo/${notified.event}`)).status).toBe(404);

  const left = (await r.post(`/api/parties/${added.id}/leave`)).body;
  expect((await r.state()).parties).toHaveLength(0);
  await r.post(`/api/undo/${left.event}`);
  expect((await r.state()).parties).toHaveLength(1);

  const walkin = (await r.post('/api/walkins', { size: 2, tableIds: [r.table('1')] })).body;
  await r.post(`/api/undo/${walkin.event}`);
  expect((await r.state()).parties).toHaveLength(1);
  expect((await r.post('/api/walkins', { size: 2, tableIds: [r.table('1')] })).status).toBe(200);
});

it('lets a guest join, ask for time, come later and leave', async () => {
  const r = await restaurant({ 4: 1 });
  await r.post('/api/walkins', { size: 4, tableIds: [r.table('1')] });
  await r.post('/api/parties', { name: 'First', size: 3 });
  const guest = ctx.browser();
  const info = (await guest.get(`/api/q/${r.slug}`)).body;
  expect(info).toMatchObject({ name: 'Test Dining', open: true, areas: [{ name: 'Main' }] });
  const { token } = (await guest.post(`/api/q/${r.slug}/join`, { name: 'Meera', phone: '9876500000', size: 4 })).body;
  const page = `/api/q/${r.slug}/${token}`;
  let view = (await guest.get(page)).body;
  expect(view).toMatchObject({ ahead: 1, delaysLeft: 2, party: { status: 'waiting' } });
  expect(JSON.stringify(view)).not.toContain('First');
  expect(JSON.stringify(view)).not.toContain('98765');

  view = (await guest.post(`${page}/more`, { minutes: 20 })).body;
  expect(view.party.notBefore).toBeGreaterThan(Date.now());
  expect((await guest.post(`${page}/ready`)).body.party.notBefore).toBeNull();
  await guest.post(`${page}/more`, { minutes: 10 });
  expect((await guest.post(`${page}/more`, { minutes: 10 })).status).toBe(409);
  view = (await guest.post(`${page}/later`, { at: Date.now() + 90 * 60_000 })).body;
  expect(view.party.comingBack).toBe(true);
  expect((await guest.post(`${page}/later`, { at: Date.now() + 60 * 3600_000 })).status).toBe(400);
  expect((await guest.post(`${page}/leave`)).body.party.status).toBe('left');
  expect((await guest.post(`${page}/on-my-way`)).status).toBe(409);
  expect((await guest.get(`/api/q/${r.slug}/nope`)).status).toBe(404);

  await r.patch('/api/outlet', { open: false });
  expect((await guest.post(`/api/q/${r.slug}/join`, { name: 'Late', phone: '9876500001', size: 2 })).status).toBe(409);
});

it('keeps restaurants apart', async () => {
  const [a, b] = [await restaurant(), await restaurant()];
  const { id } = (await a.post('/api/parties', { name: 'Private', size: 2 })).body;
  expect((await b.post(`/api/parties/${id}/leave`)).status).toBe(404);
  expect((await b.get(`/api/parties/${id}/messages`)).body).toEqual([]);
  expect((await b.post('/api/walkins', { size: 2, tableIds: [a.table('1')] })).status).toBe(404);
  const token = party(await a.state(), id).token;
  expect((await b.get(`/api/q/${b.slug}/${token}`)).status).toBe(404);

  // The database itself refuses, even when a query forgets the filter.
  const outletB = (await b.state()).outlet.id;
  expect(await ctx.db.tenant(outletB, tx => tx.query('select * from parties'))).toEqual([]);
});

it('pairs a host tablet that cannot change the setup', async () => {
  const r = await restaurant();
  const { code } = (await r.post('/api/devices/code')).body;
  const tablet = ctx.browser();
  expect((await tablet.post('/api/pair', { code: '000000' === code ? '111111' : '000000' })).status).toBe(400);
  expect((await tablet.post('/api/pair', { code })).status).toBe(200);
  expect((await ctx.browser().post('/api/pair', { code })).status).toBe(400);
  expect((await tablet.get('/api/state')).body.role).toBe('host');
  expect((await tablet.post('/api/parties', { size: 2 })).status).toBe(200);
  expect((await tablet.patch('/api/outlet', { name: 'Mine' })).status).toBe(403);
  const [device] = (await r.get('/api/devices')).body;
  await r.del(`/api/devices/${device.id}`);
  expect((await tablet.get('/api/state')).status).toBe(401);
});

it('checks a floor plan before it saves', async () => {
  const r = await restaurant({ 4: 2 });
  const { areas, tables } = await r.state();
  const { id } = (await r.post('/api/walkins', { size: 3, tableIds: [tables[0].id] })).body;
  expect((await r.put('/api/floor', { areas, tables: [tables[1]] })).status).toBe(409);
  expect((await r.put('/api/floor', { areas, tables: tables.map(t => ({ ...t, label: '7' })) })).status).toBe(400);
  expect((await r.put('/api/floor', { areas, tables: tables.map(t => ({ ...t, x: 39 })) })).status).toBe(400);
  const moved = tables.map(t => ({ ...t, y: 3, joins: tables.filter(o => o !== t).map(o => o.id) }));
  expect((await r.put('/api/floor', { areas, tables: moved })).status).toBe(200);
  expect(party(await r.state(), id).tableIds).toEqual([tables[0].id]);
  await r.post(`/api/parties/${id}/clear`);
  expect((await r.put('/api/floor', { areas, tables: [tables[1]] })).status).toBe(200);
});

it('sends and receives through the WhatsApp Cloud API', async () => {
  const { sendQueued } = await import('../src/whatsapp.ts');
  const r = await restaurant();
  const phoneId = `88${Date.now()}`;
  expect((await r.put('/api/whatsapp', { phoneId, token: 'EAAG-secret-token-value', language: 'en' })).body).toEqual({ number: '+91 90000 00000', name: 'Test Dining' });
  const { id } = (await r.post('/api/parties', { name: 'Asha', phone: '9876512345', size: 4 })).body;
  await r.post(`/api/parties/${id}/notify`, { tableIds: [r.table('2')] });
  meta.calls = [];
  await sendQueued(ctx.db);
  meta.calls = meta.calls.filter(c => c.url.includes(phoneId));
  const token = party(await r.state(), id).token;
  expect(meta.calls.map(c => c.body.template.name)).toEqual(['waitlist_ready']);
  expect(meta.calls[0]).toMatchObject({
    url: `/v1/${phoneId}/messages`, auth: 'Bearer EAAG-secret-token-value',
    body: { to: '919876512345', type: 'template', template: { name: 'waitlist_ready', language: { code: 'en' } } },
  });
  const [text, omw, , , link] = meta.calls[0].body.template.components;
  expect(text.parameters.map((p: any) => p.text)).toEqual(['Asha', '2', 'Test Dining', '10']);
  expect(omw).toEqual({ type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: `omw:${token}` }] });
  expect(link.parameters[0].text).toBe(`${r.slug}/${token}`);

  const metadata = { phone_number_id: phoneId };
  const wamid = 'wamid.1';
  await ctx.db.system(tx => tx.query(`update messages set provider_id = $2 where party_id = $1 and kind = 'ready'`, [id, wamid + id]));
  await ctx.webhook({ metadata, statuses: [{ id: wamid + id, status: 'read' }] });
  await ctx.webhook({ metadata, statuses: [{ id: wamid + id, status: 'delivered' }] });
  expect((await r.state()).messages[id].status).toBe('read');

  const tap = (payload: string, mid: string) => ctx.webhook({ metadata, messages: [{ from: '919876512345', id: mid + id, type: 'button', button: { payload, text: payload } }] });
  expect((await ctx.webhook({ metadata }, 'wrong')).statusCode).toBe(403);
  await tap(`omw:${token}`, 'in1');
  expect(party(await r.state(), id).onWay).toBe(true);
  await tap(`more:${token}`, 'in2');
  await tap(`more:${token}`, 'in2');
  expect(party(await r.state(), id)).toMatchObject({ status: 'waiting', delays: 1, tableIds: [] });
  await tap(`more:${token}`, 'in3');
  await tap(`more:${token}`, 'in4');
  const log = (await r.get(`/api/parties/${id}/messages`)).body;
  expect(log.at(-1).body).toContain('used all your extra time');

  meta.fail = 400;
  await sendQueued(ctx.db);
  meta.fail = 0;
  const failed = (await r.get(`/api/parties/${id}/messages`)).body.filter((m: any) => m.status === 'queued');
  expect(failed.length).toBe(0);
  await r.del('/api/whatsapp');
  expect((await r.state()).outlet.whatsapp).toBe('manual');
});

it('sends timed messages once', async () => {
  const { timedMessages } = await import('../src/jobs.ts');
  const r = await restaurant();
  await r.put('/api/whatsapp', { phoneId: `77${Date.now()}`, token: 'EAAG-secret-token-value', language: 'en' });
  const { id } = (await r.post('/api/parties', { name: 'Asha', phone: '9876599999', size: 4 })).body;
  const kinds = async () => (await r.get(`/api/parties/${id}/messages`)).body.map((m: any) => m.kind);
  await ctx.db.system(tx => tx.query(`update parties set joined_at = now() - interval '10 minutes' where id = $1`, [id]));
  await ctx.db.system(tx => tx.query(`update messages set status = 'sent'`));
  await timedMessages(ctx.db);
  await timedMessages(ctx.db);
  expect(await kinds()).toEqual(['joined', 'nearly']);
  await ctx.db.system(tx => tx.query(`update messages set status = 'sent'`));
  await r.post(`/api/parties/${id}/notify`, { tableIds: [r.table('2')] });
  await ctx.db.system(tx => tx.query(`update messages set status = 'sent'`));
  await ctx.db.system(tx => tx.query(`update parties set hold_until = now() + interval '2 minutes' where id = $1`, [id]));
  await timedMessages(ctx.db);
  await timedMessages(ctx.db);
  expect(await kinds()).toEqual(['joined', 'nearly', 'ready', 'reminder']);
});

it('opens a demo with a busy evening and no real phone numbers', async () => {
  const b = ctx.browser();
  await b.post('/api/demo');
  const s = (await b.get('/api/state')).body as HostState;
  expect(s.outlet.isDemo).toBe(true);
  expect(s.parties.filter(p => p.status === 'waiting')).toHaveLength(7);
  expect(s.parties.every(p => p.phone === null)).toBe(true);
  expect((await b.put('/api/whatsapp', { phoneId: '1234567', token: 'EAAG-secret-token-value', language: 'en' })).status).toBe(403);
  expect((await b.post('/api/demo/reset')).status).toBe(200);
  const named = ctx.browser();
  await named.post('/api/demo', { name: 'Pista House', color: '#0f4c5c' });
  expect((await named.get('/api/state')).body.outlet).toMatchObject({ name: 'Pista House', slug: 'pista-house', isDemo: true, settings: { color: '#0f4c5c', holdMinutes: 10 } });
});

it('pushes changes to open screens within a moment', async () => {
  const r = await restaurant();
  const url = await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  const stop = new AbortController();
  const res = await fetch(`${url}/api/stream`, { headers: { cookie: r.cookie() }, signal: stop.signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  const until = async (word: string) => {
    while (!text.includes(word)) text += (await reader.read()).value ?? '';
  };
  await until('"role":"manager"');
  const at = Date.now();
  await r.post('/api/parties', { name: 'Zubeida', size: 2 });
  await until('Zubeida');
  expect(Date.now() - at).toBeLessThan(1000);
  stop.abort();
});

it('stops quickly while screens are open', async () => {
  const other = await start();
  const b = other.browser();
  await b.post('/api/demo');
  const url = await other.app.listen({ port: 0, host: '127.0.0.1' });
  const res = await fetch(`${url}/api/stream`, { headers: { cookie: b.cookie() } });
  expect(res.status).toBe(200);
  const at = Date.now();
  await Promise.all([other.stop(), res.text()]);
  expect(Date.now() - at).toBeLessThan(3000);
});

it('keeps a logo and a cover photo for each restaurant', async () => {
  const r = await restaurant();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  expect((await r.put('/api/images/logo', { data: Buffer.from('not a picture').toString('base64') })).status).toBe(400);
  expect((await r.put('/api/images/other', { data: png.toString('base64') })).status).toBe(400);
  expect((await ctx.browser().put('/api/images/logo', { data: png.toString('base64') })).status).toBe(401);
  expect((await r.put('/api/images/logo', { data: png.toString('base64') })).status).toBe(200);
  const { logo, cover } = (await r.get(`/api/q/${r.slug}`)).body;
  expect(cover).toBeNull();
  const picture = () => ctx.app.inject({ url: logo });
  expect(await picture()).toMatchObject({ statusCode: 200, rawPayload: png, headers: { 'content-type': 'image/png' } });
  await r.patch('/api/outlet', { settings: { color: '#271343' } });
  expect((await r.get(`/api/q/${r.slug}`)).body).toMatchObject({ logo, color: '#271343' });
  await r.del('/api/images/logo');
  expect((await r.get(`/api/q/${r.slug}`)).body.logo).toBeNull();
  expect((await picture()).statusCode).toBe(404);
});
