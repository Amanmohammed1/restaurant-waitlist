/** Reads and writes rows, and converts them to the shared types. */
import type { Area, Message, Outlet, Party, Table } from '../../shared/types.ts';
import { DEFAULT_SETTINGS } from '../../shared/types.ts';
import type { Row, Tx } from './db.ts';
import { notFound } from './errors.ts';

const ms = (d: Date | null) => (d === null ? null : +new Date(d));
const date = (n: number | null) => (n === null ? null : new Date(n));

export const toOutlet = (r: Row): Outlet => ({
  id: r.id, slug: r.slug, name: r.name, timezone: r.timezone, countryCode: r.country_code, isDemo: r.is_demo,
  open: r.open, whatsapp: r.whatsapp, settings: { ...DEFAULT_SETTINGS, ...r.settings },
});

export const toParty = (r: Row): Party => ({
  id: r.id, name: r.name, phone: r.phone, size: r.size, areaId: r.area_id, note: r.note, status: r.status, source: r.source,
  sample: r.sample, joinedAt: ms(r.joined_at)!, orderAt: ms(r.order_at)!, notBefore: ms(r.not_before), comingBack: r.coming_back,
  delays: r.delays, passes: r.passes, quoteLow: r.quote_low, quoteHigh: r.quote_high, tableIds: r.table_ids, tableLabel: r.table_label,
  notifiedAt: ms(r.notified_at), holdUntil: ms(r.hold_until), onWay: r.on_way, seatedAt: ms(r.seated_at),
  extendedTo: ms(r.extended_to), endedAt: ms(r.ended_at), token: r.token, rev: r.rev,
});

export const toMessage = (r: Row): Message => ({
  id: r.id, partyId: r.party_id, kind: r.kind, body: r.body, direction: r.direction, status: r.status, error: r.error, at: ms(r.at)!,
});

const columns = (p: Party): [string, unknown][] => [
  ['name', p.name], ['phone', p.phone], ['size', p.size], ['area_id', p.areaId], ['note', p.note], ['status', p.status],
  ['source', p.source], ['sample', p.sample], ['joined_at', date(p.joinedAt)], ['order_at', date(p.orderAt)],
  ['not_before', date(p.notBefore)], ['coming_back', p.comingBack], ['delays', p.delays], ['passes', p.passes],
  ['quote_low', p.quoteLow], ['quote_high', p.quoteHigh], ['table_ids', p.tableIds], ['table_label', p.tableLabel],
  ['notified_at', date(p.notifiedAt)], ['hold_until', date(p.holdUntil)], ['on_way', p.onWay], ['seated_at', date(p.seatedAt)],
  ['extended_to', date(p.extendedTo)], ['ended_at', date(p.endedAt)], ['token', p.token], ['rev', p.rev],
];

export async function insertParty(tx: Tx, outletId: string, p: Party) {
  const c: [string, unknown][] = [['id', p.id], ['outlet_id', outletId], ...columns(p)];
  await tx.query(`insert into parties (${c.map(x => x[0])}) values (${c.map((_, i) => `$${i + 1}`)})`, c.map(x => x[1]));
}

export async function updateParty(tx: Tx, p: Party) {
  p.rev++;
  const c = columns(p);
  await tx.query(`update parties set ${c.map((x, i) => `${x[0]} = $${i + 2}`)} where id = $1`, [p.id, ...c.map(x => x[1])]);
}

export async function loadFloor(tx: Tx, outletId: string): Promise<{ areas: Area[]; tables: Table[] }> {
  const areas = await tx.query('select * from areas where outlet_id = $1 order by sort, name', [outletId]);
  const tables = await tx.query('select * from dining_tables where outlet_id = $1 order by length(label), label', [outletId]);
  return {
    areas: areas.map(r => ({ id: r.id, name: r.name, cols: r.cols, rows: r.rows })),
    tables: tables.map(r => ({
      id: r.id, areaId: r.area_id, label: r.label, seats: r.seats, minParty: r.min_party, shape: r.shape,
      x: r.x, y: r.y, rotated: r.rotated, joins: r.joins,
    })),
  };
}

export async function loadOutlet(tx: Tx, outletId: string, lock = false): Promise<Outlet> {
  const [row] = await tx.query(`select * from outlets where id = $1 ${lock ? 'for update' : ''}`, [outletId]);
  if (!row) throw notFound('The restaurant');
  return toOutlet(row);
}

export const loadActive = async (tx: Tx, outletId: string) =>
  (await tx.query(`select * from parties where outlet_id = $1 and status in ('waiting', 'notified', 'seated')`, [outletId])).map(toParty);

export async function loadWorld(tx: Tx, outletId: string, lock = false) {
  const outlet = await loadOutlet(tx, outletId, lock);
  const floor = await loadFloor(tx, outletId);
  return { outlet, ...floor, parties: await loadActive(tx, outletId), settings: outlet.settings, now: Date.now() };
}
