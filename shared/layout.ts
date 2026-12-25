/** Table footprints on the floor grid. A footprint includes room for chairs. */
import type { Floor, Shape, Table } from './types.ts';

export function footprint(t: Pick<Table, 'seats' | 'shape' | 'rotated'>): { w: number; h: number } {
  const n = t.seats;
  let w: number;
  let h: number;
  if (t.shape === 'long') {
    w = n <= 4 ? 3 : n <= 6 ? 4 : n <= 8 ? 5 : Math.min(10, Math.ceil((n - 2) / 2) + 1);
    h = 3;
  } else w = h = n <= 2 ? 2 : n <= 4 ? 3 : n <= 8 ? 4 : 5;
  return t.rotated ? { w: h, h: w } : { w, h };
}

export const shapeFor = (seats: number): Shape => (seats <= 2 ? 'round' : seats <= 4 ? 'square' : 'long');
export const minPartyFor = (seats: number) => (seats <= 2 ? 1 : seats <= 4 ? 2 : seats - 3);

export const overlaps = (a: Table, b: Table) => {
  const p = footprint(a);
  const q = footprint(b);
  return a.areaId === b.areaId && a.x < b.x + q.w && b.x < a.x + p.w && a.y < b.y + q.h && b.y < a.y + p.h;
};

export function nextLabel(tables: Pick<Table, 'label'>[]): string {
  const taken = new Set(tables.map(t => t.label));
  let n = 1;
  while (taken.has(String(n))) n++;
  return String(n);
}

/** A first floor plan from "how many tables of each size": tidy rows, one size after the other. */
export function buildFloor(counts: Record<number, number>, id: () => string): Floor {
  const groups = Object.entries(counts).map(([s, n]) => ({ seats: +s, n })).filter(g => g.n > 0).sort((a, b) => a.seats - b.seats);
  const size = (seats: number) => footprint({ seats, shape: shapeFor(seats), rotated: false });
  const rowsFor = (cols: number) => groups.reduce((sum, g) => sum + Math.ceil(g.n / Math.floor(cols / size(g.seats).w)) * size(g.seats).h, 0);
  // Choose the width that comes closest to a screen shape.
  let cols = 12;
  for (let c = 12; c <= 36; c++) if (Math.abs(c / rowsFor(c) - 1.5) < Math.abs(cols / rowsFor(cols) - 1.5)) cols = c;
  const area = { id: id(), name: 'Main', cols, rows: Math.min(40, Math.max(6, rowsFor(cols))) };
  const tables: Table[] = [];
  let y = 0;
  for (const g of groups) {
    const { w, h } = size(g.seats);
    const perRow = Math.floor(cols / w);
    for (let i = 0; i < g.n; i++)
      tables.push({
        id: id(), areaId: area.id, label: String(tables.length + 1), seats: g.seats, minParty: minPartyFor(g.seats), shape: shapeFor(g.seats),
        x: (i % perRow) * w, y: y + Math.floor(i / perRow) * h, rotated: false, joins: [],
      });
    y += Math.ceil(g.n / perRow) * h;
  }
  return { areas: [area], tables };
}

/** The free spot closest to where the table is now, or null when the area is full. */
export function nearestSpot(t: Table, tables: Table[], cols: number, rows: number): { x: number; y: number } | null {
  const { w, h } = footprint(t);
  const others = tables.filter(o => o.id !== t.id && o.areaId === t.areaId);
  let best: { x: number; y: number; d: number } | null = null;
  for (let y = 0; y + h <= rows; y++)
    for (let x = 0; x + w <= cols; x++) {
      const d = (x - t.x) ** 2 + (y - t.y) ** 2;
      if ((!best || d < best.d) && !others.some(o => overlaps({ ...t, x, y }, o))) best = { x, y, d };
    }
  return best && { x: best.x, y: best.y };
}

/** Empty grid squares between two tables of one area. 0 means they stand side by side. */
export function distance(a: Table, b: Table): number {
  const p = footprint(a);
  const q = footprint(b);
  const dx = Math.max(0, b.x - (a.x + p.w), a.x - (b.x + q.w));
  const dy = Math.max(0, b.y - (a.y + p.h), a.y - (b.y + q.h));
  return Math.max(dx, dy);
}
