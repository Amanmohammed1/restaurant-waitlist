/** Everything that can happen to a party. Each function is one database transaction. */
import { randomBytes, randomUUID } from 'node:crypto';
import { isAway, optionsFor, queueOf, quoteFor } from '../../shared/engine.ts';
import type { Area, Outlet, Party, Table } from '../../shared/types.ts';
import type { Db, Tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import { say } from './messages.ts';
import { insertParty, loadWorld, toParty, updateParty } from './store.ts';

const MIN = 60_000;

export interface World {
  tx: Tx;
  actor: string;
  outlet: Outlet;
  areas: Area[];
  tables: Table[];
  parties: Party[];
  settings: Outlet['settings'];
  now: number;
}

/** Locks the restaurant, runs the change, records it for undo, and tells every open screen. */
export async function change<T>(db: Db, outletId: string, actor: string, fn: (w: World) => Promise<T>): Promise<T> {
  return db.tenant(outletId, async tx => {
    const world = await loadWorld(tx, outletId, true);
    const result = await fn({ tx, actor, ...world });
    await tx.query(`select pg_notify('outlet', $1)`, [outletId]);
    return result;
  });
}

async function find(w: World, id: string): Promise<Party> {
  const active = w.parties.find(p => p.id === id);
  if (active) return active;
  const [row] = await w.tx.query('select * from parties where id = $1', [id]);
  if (!row) throw notFound('This party');
  return toParty(row);
}

async function record(w: World, action: string, before: Party | null, after: Party): Promise<number> {
  const [row] = await w.tx.query(
    'insert into events (outlet_id, party_id, actor, action, before, after_rev) values ($1, $2, $3, $4, $5, $6) returning id',
    [w.outlet.id, after.id, w.actor, action, before && JSON.stringify(before), after.rev],
  );
  return Number(row.id);
}

/** Applies `edit` to a party, saves it, and returns the event id for undo. */
async function edit(w: World, id: string, action: string, from: Party['status'][], fn: (p: Party) => Promise<void> | void) {
  const party = await find(w, id);
  if (!from.includes(party.status)) throw new AppError(409, `${party.name} was already updated on another screen.`);
  const before = structuredClone(party);
  await fn(party);
  await updateParty(w.tx, party);
  return { party, event: await record(w, action, before, party) };
}

/** Moves the party onto exactly these tables. The primary key on table_claims is the final guard. */
async function claim(w: World, party: Party, tableIds: string[]) {
  const tables = tableIds.map(id => w.tables.find(t => t.id === id));
  if (tables.some(t => !t)) throw notFound('The table');
  await w.tx.query('delete from table_claims where party_id = $1', [party.id]);
  try {
    for (const id of tableIds)
      await w.tx.query('insert into table_claims (table_id, outlet_id, party_id) values ($1, $2, $3)', [id, w.outlet.id, party.id]);
  } catch (e: any) {
    if (e.code === '23505') throw new AppError(409, 'That table was just taken. Choose another one.');
    throw e;
  }
  party.tableIds = tableIds;
  if (tableIds.length) party.tableLabel = tables.map(t => t!.label).join(' + ');
}

export interface NewParty {
  name?: string;
  phone?: string | null;
  size: number;
  areaId?: string | null;
  note?: string;
  source?: Party['source'];
}

export function blankParty(now: number, o: Partial<Party> & { size: number }): Party {
  return {
    id: randomUUID(), name: 'Guest', phone: null, areaId: null, note: '', status: 'waiting', source: 'host', sample: false,
    joinedAt: now, orderAt: now, notBefore: null, comingBack: false, delays: 0, passes: 0, quoteLow: null, quoteHigh: null,
    tableIds: [], tableLabel: '', notifiedAt: null, holdUntil: null, onWay: false, seatedAt: null, extendedTo: null,
    endedAt: null, token: randomBytes(9).toString('base64url'), rev: 0, ...o,
  };
}

/** Accepts local and international numbers and returns digits with the country code, or null when empty. */
export function normalisePhone(raw: string | null | undefined, countryCode: string): string | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  let digits = text.replace(/\D/g, '');
  const international = text.startsWith('+') || text.startsWith('00');
  if (text.startsWith('00')) digits = digits.slice(2);
  if (!international) {
    digits = digits.replace(/^0+/, '');
    if (countryCode === '91') {
      if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
      if (!/^[6-9]\d{9}$/.test(digits)) throw new AppError(400, 'Enter a 10-digit mobile number.');
    }
    digits = countryCode + digits;
  }
  if (digits.length < 8 || digits.length > 15) throw new AppError(400, 'This phone number does not look right.');
  return digits;
}

export async function addParty(w: World, input: NewParty) {
  const phone = normalisePhone(input.phone, w.outlet.countryCode);
  if (phone && w.parties.some(p => p.phone === phone && p.status !== 'seated'))
    throw new AppError(409, 'This number is already on the waitlist.');
  if (input.areaId && !w.areas.some(a => a.id === input.areaId)) throw notFound('The area');
  const quote = quoteFor(input.size, input.areaId ?? null, w);
  const party = blankParty(w.now, {
    name: input.name?.trim() || 'Guest', phone, size: input.size, areaId: input.areaId ?? null, note: input.note?.trim() ?? '',
    source: input.source ?? 'host', quoteLow: quote?.[0] ?? null, quoteHigh: quote?.[1] ?? null,
  });
  await insertParty(w.tx, w.outlet.id, party);
  await say(w.tx, w.outlet, party, 'joined');
  return { party, event: await record(w, 'added', null, party) };
}

export async function seatWalkIn(w: World, tableIds: string[], input: NewParty) {
  const party = blankParty(w.now, {
    name: input.name?.trim() || 'Walk-in', phone: normalisePhone(input.phone, w.outlet.countryCode), size: input.size,
    note: input.note?.trim() ?? '', source: 'walkin', status: 'seated', seatedAt: w.now,
  });
  await insertParty(w.tx, w.outlet.id, party);
  await claim(w, party, tableIds);
  await updateParty(w.tx, party);
  return { party, event: await record(w, 'walk-in', null, party) };
}

export const updateDetails = (w: World, id: string, d: Partial<NewParty>) =>
  edit(w, id, 'edited', ['waiting', 'notified', 'seated'], p => {
    if (d.name !== undefined) p.name = d.name.trim() || 'Guest';
    if (d.size !== undefined) p.size = d.size;
    if (d.areaId !== undefined) p.areaId = d.areaId;
    if (d.note !== undefined) p.note = d.note.trim();
    if (d.phone !== undefined) p.phone = normalisePhone(d.phone, w.outlet.countryCode);
  });

export const notify = (w: World, id: string, tableIds: string[]) =>
  edit(w, id, 'notified', ['waiting'], async p => {
    await claim(w, p, tableIds);
    // Everyone ahead who could have used this table was passed over once.
    for (const q of queueOf(w.parties)) {
      if (q.id === p.id || q.orderAt >= p.orderAt || isAway(q, w.now)) continue;
      if (optionsFor(q, w.tables).some(ids => ids.length === tableIds.length && ids.every(t => tableIds.includes(t)))) {
        q.passes++;
        await w.tx.query('update parties set passes = passes + 1 where id = $1', [q.id]);
      }
    }
    Object.assign(p, {
      status: 'notified', notifiedAt: w.now, holdUntil: w.now + w.settings.holdMinutes * MIN, onWay: false, notBefore: null, comingBack: false,
    });
    await say(w.tx, w.outlet, p, 'ready');
  });

const toQueue = (p: Party) => Object.assign(p, { status: 'waiting', notifiedAt: null, holdUntil: null, onWay: false });
const dropUnsent = (w: World, p: Party) => w.tx.query(`delete from messages where party_id = $1 and status in ('todo', 'queued')`, [p.id]);

export const release = (w: World, id: string) =>
  edit(w, id, 'released', ['notified'], async p => {
    await claim(w, p, []);
    await dropUnsent(w, p);
    toQueue(p);
  });

export const holdLonger = (w: World, id: string, minutes: number) =>
  edit(w, id, 'held longer', ['notified'], p => void (p.holdUntil = Math.max(w.now, p.holdUntil ?? 0) + minutes * MIN));

export const seat = (w: World, id: string, tableIds?: string[]) =>
  edit(w, id, 'seated', ['waiting', 'notified'], async p => {
    if (tableIds?.length) await claim(w, p, tableIds);
    if (!p.tableIds.length) throw new AppError(400, 'Choose a table first.');
    await dropUnsent(w, p);
    Object.assign(p, { status: 'seated', seatedAt: w.now, extendedTo: null, holdUntil: null, notBefore: null, comingBack: false });
  });

export const move = (w: World, id: string, tableIds: string[]) =>
  edit(w, id, 'moved', ['seated', 'notified'], async p => {
    await claim(w, p, tableIds);
    if (p.status === 'notified') await say(w.tx, w.outlet, p, 'ready');
  });

export const stillSeated = (w: World, id: string, minutes: number) =>
  edit(w, id, 'still seated', ['seated'], p => void (p.extendedTo = w.now + minutes * MIN));

const finish = (w: World, id: string, action: string, status: Party['status'], from: Party['status'][]) =>
  edit(w, id, action, from, async p => {
    const label = p.tableLabel;
    await claim(w, p, []);
    await dropUnsent(w, p);
    Object.assign(p, { status, endedAt: w.now, holdUntil: null, tableLabel: status === 'done' ? label : '' });
  });

export const clear = (w: World, id: string) => finish(w, id, 'cleared', 'done', ['seated']);
export const noShow = (w: World, id: string) => finish(w, id, 'no-show', 'noshow', ['notified', 'waiting']);
export const leave = (w: World, id: string) => finish(w, id, 'left', 'left', ['notified', 'waiting']);

/** Puts a party that left, or was marked as a no-show, back in its old place. */
export const putBack = (w: World, id: string) =>
  edit(w, id, 'put back', ['left', 'noshow'], p => {
    toQueue(p);
    Object.assign(p, { endedAt: null, notBefore: null, comingBack: false, tableLabel: '' });
  });

/** "I need more time": keeps the place in the queue, but the party is skipped until then. */
export const delay = (w: World, id: string, minutes: number, byGuest: boolean) =>
  edit(w, id, 'asked for more time', ['waiting', 'notified'], async p => {
    if (byGuest) {
      if (p.delays >= w.settings.maxDelays) throw new AppError(409, 'You have used all your extra time. Please speak to the host.');
      p.delays++;
    }
    await claim(w, p, []);
    await dropUnsent(w, p);
    toQueue(p);
    Object.assign(p, { notBefore: w.now + minutes * MIN, comingBack: false, tableLabel: '' });
  });

/** "I will come later today": the guest gives up the place and returns near the front at that time. */
export const comeLater = (w: World, id: string, at: number) =>
  edit(w, id, 'coming later', ['waiting', 'notified'], async p => {
    if (at < w.now + 15 * MIN || at > w.now + 8 * 60 * MIN) throw new AppError(400, 'Choose a time later today.');
    await claim(w, p, []);
    await dropUnsent(w, p);
    toQueue(p);
    Object.assign(p, { notBefore: at, comingBack: true, orderAt: at - 20 * MIN, tableLabel: '' });
  });

export const readyNow = (w: World, id: string) =>
  edit(w, id, 'ready now', ['waiting'], p => {
    if (p.comingBack) p.orderAt = w.now;
    Object.assign(p, { notBefore: null, comingBack: false });
  });

export const onMyWay = (w: World, id: string) => edit(w, id, 'on the way', ['notified', 'waiting'], p => void (p.onWay = true));

/** Reverses one staff action, unless the party changed again after it. */
export async function undo(w: World, eventId: number) {
  const [e] = await w.tx.query('select * from events where id = $1 and not undone for update', [eventId]);
  if (!e?.party_id) throw notFound('This action');
  const party = await find(w, e.party_id);
  if (party.rev !== e.after_rev) throw new AppError(409, `${party.name} changed after that, so it cannot be undone.`);
  if (!e.before) {
    await w.tx.query('delete from parties where id = $1', [party.id]);
    return;
  }
  const before: Party = e.before;
  await dropUnsent(w, party);
  await claim(w, party, before.status === 'notified' || before.status === 'seated' ? before.tableIds : []);
  await updateParty(w.tx, { ...before, rev: party.rev });
  await w.tx.query('update events set undone = true where id = $1', [eventId]);
}
