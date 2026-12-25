/**
 * Waitlist rules: which table fits which party, who goes next, and how long the wait is.
 * Pure functions, used by the server and by the host screen.
 */
import type { Party, Settings, Table } from './types.ts';

const MIN = 60_000;
/** Minutes to clean and reset a table between parties. */
const RESET = 5;
/** Keep half of a joined table free for a large party when the other half frees up this soon. */
const KEEP_FOR = 15 * MIN;

export interface Suggestion {
  party: Party;
  tableIds: string[];
  reason: 'first' | 'better-fit' | 'skipped-before' | 'joined';
}

export interface World {
  tables: Table[];
  parties: Party[];
  settings: Settings;
  now: number;
}

export const isHolding = (p: Party) => p.status === 'notified' || p.status === 'seated';
export const isAway = (p: Party, now: number) => p.notBefore !== null && p.notBefore > now;

export const diningMs = (size: number, s: Settings) => s.dining[size <= 2 ? 0 : size <= 4 ? 1 : size <= 6 ? 2 : 3] * MIN;

export const queueOf = (parties: Party[]) =>
  parties.filter(p => p.status === 'waiting').sort((a, b) => a.orderAt - b.orderAt || a.joinedAt - b.joinedAt);

export function occupants(parties: Party[]): Map<string, Party> {
  const map = new Map<string, Party>();
  for (const p of parties) if (isHolding(p)) for (const id of p.tableIds) map.set(id, p);
  return map;
}

/** When a seated party is expected to leave. */
export const expectedEnd = (p: Party, s: Settings) => p.extendedTo ?? (p.seatedAt ?? 0) + diningMs(p.size, s);

export const isOverdue = (p: Party, s: Settings, now: number) => p.status === 'seated' && now > expectedEnd(p, s);

/** Every way to seat a party: single tables when one fits, otherwise the smallest sets of joined tables. */
export function optionsFor(party: Pick<Party, 'size' | 'areaId'>, tables: Table[]): string[][] {
  const inArea = tables.filter(t => !party.areaId || t.areaId === party.areaId);
  const single = inArea.filter(t => t.seats >= party.size && t.minParty <= party.size);
  if (single.length) return single.sort((a, b) => a.seats - b.seats).map(t => [t.id]);

  const byId = new Map(inArea.map(t => [t.id, t]));
  const found = new Map<string, string[]>();
  const grow = (ids: string[], seats: number) => {
    if (seats >= party.size) {
      const key = [...ids].sort().join();
      if (ids.length > 1) found.set(key, [...ids].sort());
      return;
    }
    if (ids.length === 4) return;
    for (const id of ids)
      for (const next of byId.get(id)!.joins)
        if (byId.has(next) && !ids.includes(next)) grow([...ids, next], seats + byId.get(next)!.seats);
  };
  for (const t of inArea) grow([t.id], t.seats);

  // Drop sets that contain a smaller set that already works.
  const sets = [...found.values()];
  const seatsOf = (ids: string[]) => ids.reduce((n, id) => n + byId.get(id)!.seats, 0);
  return sets
    .filter(a => !sets.some(b => b.length < a.length && b.every(id => a.includes(id))))
    .sort((a, b) => a.length - b.length || seatsOf(a) - seatsOf(b));
}

/** The best party for each free table, in queue order. The host makes the final choice. */
export function suggest({ tables, parties, settings, now }: World): Suggestion[] {
  const busy = occupants(parties);
  const queue = queueOf(parties).filter(p => !isAway(p, now));
  const used = new Set<string>();
  const out: Suggestion[] = [];
  const options = new Map(queue.map(p => [p.id, optionsFor(p, tables)]));
  const isFree = (id: string) => !busy.has(id) && !used.has(id);

  for (const party of queue) {
    const sets = options.get(party.id)!;
    if (!sets.length || sets[0].length < 2) continue;
    const ready = sets.find(ids => ids.every(isFree));
    if (ready) {
      ready.forEach(id => used.add(id));
      out.push({ party, tableIds: ready, reason: 'joined' });
      continue;
    }
    const nearly = sets.find(ids =>
      ids.some(isFree) &&
      ids.every(id => isFree(id) || (busy.get(id)?.status === 'seated' && expectedEnd(busy.get(id)!, settings) - now <= KEEP_FOR)),
    );
    nearly?.filter(isFree).forEach(id => used.add(id));
  }

  for (const table of [...tables].sort((a, b) => a.seats - b.seats)) {
    if (!isFree(table.id)) continue;
    const fits = queue.filter(
      p => !out.some(s => s.party === p) && options.get(p.id)!.some(ids => ids.length === 1 && ids[0] === table.id),
    );
    if (!fits.length) continue;
    const skipped = fits.find(p => p.passes >= settings.skipLimit);
    let party = skipped ?? fits[0];
    let reason: Suggestion['reason'] = skipped ? 'skipped-before' : 'first';
    const empty = table.seats - party.size;
    if (!skipped && empty >= 2) {
      const larger = fits.reduce((a, b) => (b.size > a.size ? b : a));
      if (larger.size - party.size >= 2) {
        party = larger;
        reason = 'better-fit';
      }
    }
    used.add(table.id);
    out.push({ party, tableIds: [table.id], reason });
  }
  return out.sort((a, b) => a.party.orderAt - b.party.orderAt);
}

/** Expected wait in milliseconds for each waiting party; null when no table can ever fit. */
export function forecast({ tables, parties, settings, now }: World): Map<string, number | null> {
  const busy = occupants(parties);
  const seats = new Map(tables.map(t => [t.id, t.seats]));
  const freeAt = new Map(
    tables.map(t => {
      const p = busy.get(t.id);
      if (!p) return [t.id, now];
      if (p.status === 'notified') return [t.id, now + diningMs(p.size, settings) + RESET * MIN];
      return [t.id, Math.max(expectedEnd(p, settings), now + 5 * MIN)];
    }),
  );
  const result = new Map<string, number | null>();
  for (const party of queueOf(parties)) {
    let best: { ids: string[]; start: number; score: number } | null = null;
    for (const ids of optionsFor(party, tables)) {
      const start = Math.max(party.notBefore ?? 0, now, ...ids.map(id => freeAt.get(id)!));
      const spare = ids.reduce((n, id) => n + seats.get(id)!, 0) - party.size;
      const score = start + spare * 2 * MIN;
      if (!best || score < best.score) best = { ids, start, score };
    }
    if (!best) {
      result.set(party.id, null);
      continue;
    }
    for (const id of best.ids) freeAt.set(id, best.start + diningMs(party.size, settings) + RESET * MIN);
    result.set(party.id, best.start - now);
  }
  return result;
}

/** Turns an exact forecast into an honest range in minutes, rounded to 5. [0, 5] means "now or very soon". */
export function toRange(ms: number | null | undefined): [number, number] | null {
  if (ms === null || ms === undefined) return null;
  const m = ms / MIN;
  if (m < 3) return [0, 5];
  const low = Math.max(5, Math.floor((m * 0.9) / 5) * 5);
  return [low, Math.max(low + 5, Math.ceil((m * 1.15 + 2) / 5) * 5)];
}

export const rangeText = (r: [number, number] | null) =>
  !r ? 'ask the host' : r[0] === 0 ? 'under 5 min' : `${r[0]} to ${r[1]} min`;

/** Parties ahead that compete for the same tables. */
export function aheadOf(party: Party, { tables, parties, now }: World): number {
  const mine = new Set(optionsFor(party, tables).flat());
  return queueOf(parties).filter(
    p => p.id !== party.id && !isAway(p, now) && p.orderAt < party.orderAt && optionsFor(p, tables).flat().some(id => mine.has(id)),
  ).length;
}

/** The wait a new party would get if it joined now. */
export function quoteFor(size: number, areaId: string | null, world: World): [number, number] | null {
  const probe = { id: '?', size, areaId, status: 'waiting', orderAt: world.now, joinedAt: world.now, notBefore: null } as Party;
  return toRange(forecast({ ...world, parties: [...world.parties, probe] }).get('?'));
}
