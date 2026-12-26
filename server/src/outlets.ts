/** Creates restaurants: from the sign-up form, or as a ready-made demo in the middle of a busy evening. */
import { randomBytes, randomUUID } from 'node:crypto';
import { minPartyFor, shapeFor } from '../../shared/layout.ts';
import { DEFAULT_SETTINGS, type Floor, type Party, type Table } from '../../shared/types.ts';
import type { Db, Tx } from './db.ts';
import { loadBrand } from './images.ts';
import { insertParty } from './store.ts';
import { blankParty } from './waitlist.ts';

const MIN = 60_000;

const slugify = (name: string) =>
  name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'restaurant';

export async function createOutlet(tx: Tx, name: string, o: { timezone?: string; countryCode?: string; isDemo?: boolean } = {}): Promise<string> {
  const base = slugify(name);
  for (let slug = base; ; slug = `${base}-${randomBytes(2).toString('hex')}`) {
    const [row] = await tx.query(
      `insert into outlets (slug, name, timezone, country_code, is_demo, settings) values ($1, $2, $3, $4, $5, $6) on conflict (slug) do nothing returning id`,
      [slug, name, o.timezone ?? 'Asia/Kolkata', o.countryCode ?? '91', o.isDemo ?? false, JSON.stringify(DEFAULT_SETTINGS)],
    );
    if (row) return row.id;
  }
}

/** Saves the whole floor plan. Tables keep their ids, so parties stay at their tables. */
export async function saveFloor(tx: Tx, outletId: string, { areas, tables }: Floor) {
  await tx.query('delete from dining_tables where outlet_id = $1 and not (id = any($2))', [outletId, tables.map(t => t.id)]);
  for (const [i, a] of areas.entries())
    await tx.query(
      `insert into areas (id, outlet_id, name, cols, rows, sort) values ($1, $2, $3, $4, $5, $6)
       on conflict (id) do update set name = $3, cols = $4, rows = $5, sort = $6`,
      [a.id, outletId, a.name, a.cols, a.rows, i],
    );
  for (const t of tables)
    await tx.query(
      `insert into dining_tables (id, outlet_id, area_id, label, seats, min_party, shape, x, y, rotated, joins) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       on conflict (id) do update set area_id = $3, label = $4, seats = $5, min_party = $6, shape = $7, x = $8, y = $9, rotated = $10, joins = $11`,
      [t.id, outletId, t.areaId, t.label, t.seats, t.minParty, t.shape, t.x, t.y, t.rotated, t.joins],
    );
  await tx.query('delete from areas where outlet_id = $1 and not (id = any($2))', [outletId, areas.map(a => a.id)]);
}

function demoFloor(): Floor {
  const area = (name: string, cols: number, rows: number) => ({ id: randomUUID() as string, name, cols, rows });
  const areas = [area('AC hall', 10, 6), area('Outdoor', 6, 6), area('Family room', 17, 3)];
  const at = (a: number, label: string, seats: number, x: number, y: number): Table => ({
    id: randomUUID(), areaId: areas[a].id, label, seats, minParty: minPartyFor(seats), shape: shapeFor(seats), x, y, rotated: false, joins: [],
  });
  const tables = [
    at(0, '1', 2, 0, 0), at(0, '2', 2, 3, 0), at(0, '3', 4, 7, 0), at(0, '4', 4, 0, 3), at(0, '5', 4, 4, 3), at(0, '6', 4, 7, 3),
    at(1, '7', 2, 0, 0), at(1, '8', 2, 3, 0), at(1, '9', 4, 0, 3), at(1, '10', 4, 3, 3),
    at(2, '11', 8, 0, 0), at(2, '12', 6, 6, 0), at(2, '13', 6, 10, 0), at(2, '14', 4, 14, 0),
  ];
  const join = (a: string, b: string) => {
    const [p, q] = [a, b].map(l => tables.find(t => t.label === l)!);
    p.joins.push(q.id);
    q.joins.push(p.id);
  };
  join('5', '6');
  join('12', '13');
  return { areas, tables };
}

/** Sample parties carry no phone number, so a demo can never message a stranger. */
export async function fillDemo(tx: Tx, outletId: string) {
  await tx.query('delete from parties where outlet_id = $1', [outletId]);
  const floor = demoFloor();
  await saveFloor(tx, outletId, floor);
  const now = Date.now();
  const id = (label: string) => floor.tables.find(t => t.label === label)!.id;
  const areaId = (name?: string) => floor.areas.find(a => a.name === name)?.id ?? null;
  const parties: Party[] = [];

  const seated: [string, string, number, number][] = [
    ['Kavya', '1', 2, 28], ['Imran', '2', 2, 12], ['Neha', '3', 4, 49], ['Joseph', '5', 4, 20], ['Deepa', '6', 3, 41], ['Rahul', '7', 2, 52],
    ['Lakshmi', '9', 4, 33], ['Omar', '10', 4, 8], ['Sana', '11', 8, 64], ['Vikram', '12', 6, 31], ['Anita', '13', 5, 83],
  ];
  for (const [name, table, size, ago] of seated) {
    const joined = now - (ago + 18 + (size * 3)) * MIN;
    parties.push(blankParty(joined, {
      name, size, sample: true, status: 'seated', seatedAt: now - ago * MIN, notifiedAt: now - (ago + 4) * MIN,
      tableIds: [id(table)], tableLabel: table, quoteLow: 20, quoteHigh: 35,
    }));
  }
  const waiting: [string, number, number, [number, number], string, string?][] = [
    ['Ayesha', 4, 31, [30, 45], 'High chair'], ['Suresh', 8, 27, [35, 50], ''], ['Meera', 2, 22, [20, 30], '', 'Outdoor'],
    ['Farhan', 10, 18, [45, 60], 'Birthday'], ['Priya', 5, 13, [30, 45], ''], ['Arjun', 3, 8, [20, 30], ''], ['Zoya', 2, 3, [15, 25], ''],
  ];
  for (const [name, size, ago, quote, note, area] of waiting)
    parties.push(blankParty(now - ago * MIN, { name, size, note, sample: true, areaId: areaId(area), quoteLow: quote[0], quoteHigh: quote[1] }));

  const earlier: [string, number, number, number, Party['status']][] = [
    ['Harish', 4, 150, 24, 'done'], ['Fatima', 2, 141, 12, 'done'], ['George', 6, 133, 35, 'done'], ['Pooja', 3, 120, 0, 'noshow'],
    ['Yusuf', 5, 112, 28, 'done'], ['Divya', 2, 104, 16, 'done'], ['Karthik', 4, 96, 0, 'left'], ['Salma', 4, 90, 22, 'done'],
  ];
  for (const [name, size, ago, wait, status] of earlier) {
    const joined = now - ago * MIN;
    parties.push(blankParty(joined, {
      name, size, sample: true, status, quoteLow: 15, quoteHigh: 30, seatedAt: status === 'done' ? joined + wait * MIN : null,
      endedAt: status === 'done' ? joined + (wait + 50) * MIN : joined + 25 * MIN, tableLabel: status === 'done' ? String((size % 5) + 1) : '',
    }));
  }
  for (const p of parties) {
    await insertParty(tx, outletId, p);
    for (const t of p.tableIds) await tx.query('insert into table_claims (table_id, outlet_id, party_id) values ($1, $2, $3)', [t, outletId, p.id]);
  }
}

export async function createDemo(db: Db, { name = 'Demo Restaurant', color }: { name?: string; color?: string } = {}): Promise<string> {
  const outletId = await db.transaction(tx => createOutlet(tx, name, { isDemo: true }));
  await db.tenant(outletId, async tx => {
    if (color) await tx.query(`update outlets set settings = settings || jsonb_build_object('color', $2::text) where id = $1`, [outletId, color]);
    await loadBrand(tx, outletId, slugify(name));
    await fillDemo(tx, outletId);
  });
  return outletId;
}
