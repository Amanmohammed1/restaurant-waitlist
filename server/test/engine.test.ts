import { describe, expect, it } from 'vitest';
import { aheadOf, forecast, optionsFor, queueOf, quoteFor, suggest, toRange } from '../../shared/engine.ts';
import { buildFloor, overlaps } from '../../shared/layout.ts';
import { DEFAULT_SETTINGS, type Party, type Table } from '../../shared/types.ts';

const MIN = 60_000;
const now = 1_000 * MIN;
const table = (id: string, seats: number, o: Partial<Table> = {}): Table => ({
  id, areaId: 'hall', label: id, seats, minParty: seats <= 2 ? 1 : seats <= 4 ? 2 : seats - 3, shape: 'square', x: 0, y: 0, rotated: false, joins: [], ...o,
});
const party = (id: string, size: number, waited: number, o: Partial<Party> = {}): Party => ({
  id, name: id, phone: null, size, areaId: null, note: '', status: 'waiting', source: 'host', sample: false,
  joinedAt: now - waited * MIN, orderAt: now - waited * MIN, notBefore: null, comingBack: false, delays: 0, passes: 0,
  quoteLow: null, quoteHigh: null, tableIds: [], tableLabel: '', notifiedAt: null, holdUntil: null, onWay: false,
  seatedAt: null, extendedTo: null, endedAt: null, token: id, rev: 0, ...o,
});
const seated = (id: string, size: number, tableIds: string[], ago: number) =>
  party(id, size, ago, { status: 'seated', tableIds, seatedAt: now - ago * MIN });
const world = (tables: Table[], parties: Party[]) => ({ tables, parties, settings: DEFAULT_SETTINGS, now });
const picks = (tables: Table[], parties: Party[]) => suggest(world(tables, parties)).map(s => [s.party.id, s.tableIds.join('+'), s.reason]);

describe('tables that fit', () => {
  it('uses joined tables only when no single table is large enough', () => {
    const tables = [table('a', 6, { joins: ['b'] }), table('b', 6, { joins: ['a'] }), table('c', 8)];
    expect(optionsFor({ size: 8, areaId: null }, tables)).toEqual([['c']]);
    expect(optionsFor({ size: 10, areaId: null }, tables)).toEqual([['a', 'b']]);
    expect(optionsFor({ size: 14, areaId: null }, tables)).toEqual([]);
  });
  it('joins three tables in a chain and respects the area', () => {
    const tables = [table('a', 4, { joins: ['b'] }), table('b', 4, { joins: ['a', 'c'] }), table('c', 4, { joins: ['b'] })];
    expect(optionsFor({ size: 11, areaId: null }, tables)).toEqual([['a', 'b', 'c']]);
    expect(optionsFor({ size: 7, areaId: null }, tables)).toEqual([['a', 'b'], ['b', 'c']]);
    expect(optionsFor({ size: 7, areaId: 'terrace' }, tables)).toEqual([]);
  });
});

describe('suggestions', () => {
  it('gives the table to the first party that fits', () => {
    expect(picks([table('t', 4)], [party('new', 4, 5), party('old', 4, 20)])).toEqual([['old', 't', 'first']]);
  });
  it('gives a large table to the larger party when the first would waste seats', () => {
    const t = [table('t', 6, { minParty: 2 })];
    expect(picks(t, [party('couple', 2, 20), party('five', 5, 5)])).toEqual([['five', 't', 'better-fit']]);
  });
  it('stops skipping a party at the limit', () => {
    const t = [table('t', 6, { minParty: 2 })];
    expect(picks(t, [party('couple', 2, 20, { passes: 3 }), party('five', 5, 5)])).toEqual([['couple', 't', 'skipped-before']]);
  });
  it('skips guests who asked for more time', () => {
    expect(picks([table('t', 4)], [party('later', 4, 30, { notBefore: now + MIN }), party('here', 4, 5)])).toEqual([['here', 't', 'first']]);
  });
  it('keeps half of a joined table when the other half is almost free', () => {
    const tables = [table('a', 6, { joins: ['b'] }), table('b', 6, { joins: ['a'] })];
    const ten = party('ten', 10, 20);
    const five = party('five', 5, 5);
    expect(picks(tables, [ten, five, seated('s', 6, ['b'], 70)])).toEqual([]);
    expect(picks(tables, [ten, five, seated('s', 6, ['b'], 10)])).toEqual([['five', 'a', 'first']]);
    expect(picks(tables, [ten, five])).toEqual([['ten', 'a+b', 'joined']]);
  });
  it('never suggests one table twice', () => {
    const tables = [table('a', 2), table('b', 4), table('c', 4), table('d', 6)];
    const s = suggest(world(tables, [party('1', 2, 9), party('2', 3, 8), party('3', 4, 7), party('4', 5, 6), party('5', 2, 5)]));
    const ids = s.flatMap(x => x.tableIds);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(s.map(x => x.party.id)).size).toBe(s.length);
  });
});

describe('waits', () => {
  it('plays the queue forward against seated tables', () => {
    const f = forecast(world([table('t', 4)], [seated('s', 4, ['t'], 40), party('a', 4, 10), party('b', 4, 5)]));
    expect(f.get('a')).toBe(20 * MIN);
    expect(f.get('b')).toBe((20 + 60 + 5) * MIN);
  });
  it('returns no wait when nothing can fit', () => {
    expect(quoteFor(9, null, world([table('t', 4)], []))).toBeNull();
    expect(quoteFor(4, null, world([table('t', 4)], []))).toEqual([0, 5]);
  });
  it('rounds to an honest range', () => {
    expect(toRange(20 * MIN)).toEqual([15, 25]);
    expect(toRange(60 * MIN)).toEqual([50, 75]);
  });
  it('counts only parties that compete for the same tables', () => {
    const w = world([table('s', 2), table('l', 8)], [party('eight', 8, 30), party('two', 2, 20), party('me', 2, 5)]);
    expect(aheadOf(w.parties[2], w)).toBe(1);
    expect(queueOf(w.parties).map(p => p.id)).toEqual(['eight', 'two', 'me']);
  });
});

it('builds a floor without overlaps', () => {
  let n = 0;
  const f = buildFloor({ 2: 6, 4: 10, 6: 3, 8: 2 }, () => String(n++));
  expect(f.tables).toHaveLength(21);
  f.tables.forEach((a, i) => f.tables.slice(i + 1).forEach(b => expect(overlaps(a, b)).toBe(false)));
  expect(Math.max(...f.tables.map(t => t.y))).toBeLessThan(f.areas[0].rows);
});
