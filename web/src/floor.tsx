/** Draws the floor plan. The host screen, the editor and the welcome page all use it. */
import { type CSSProperties, type ReactNode, useMemo } from 'react';
import { footprint } from '../../shared/layout.ts';
import type { Area, Table } from '../../shared/types.ts';
import { useSize } from './lib.ts';

const EDGE = 0.36; // from the footprint edge to the table top, in grid units
const HEAD = 34; // area name, in px
const GAP = 14;
const PAD = 0.4;

type Chair = { x: number; y: number; r: number };

/** Chair positions around a table, as centre points in grid units with a rotation in degrees. */
export function chairs(t: Pick<Table, 'seats' | 'shape' | 'rotated'>): Chair[] {
  const { w, h } = footprint(t);
  const inset = EDGE - 0.17;
  if (t.shape === 'round')
    return Array.from({ length: t.seats }, (_, i) => {
      const a = (i / t.seats) * 2 * Math.PI + (t.rotated ? 0 : Math.PI / 2) + (t.seats === 2 ? Math.PI / 2 : 0);
      return { x: w / 2 + Math.cos(a) * (w / 2 - inset), y: h / 2 + Math.sin(a) * (h / 2 - inset), r: (a * 180) / Math.PI + 90 };
    });
  const side = [0, 0, 0, 0]; // top, bottom, left, right
  const order = t.shape === 'long' ? (t.rotated ? [2, 3] : [0, 1]) : [0, 1, 2, 3];
  for (let i = 0; i < t.seats; i++) side[order[i % order.length]]++;
  const along = (n: number, size: number, i: number) => EDGE + ((size - 2 * EDGE) * (i + 0.5)) / n;
  return side.flatMap((n, s) =>
    Array.from({ length: n }, (_, i) =>
      s === 0 ? { x: along(n, w, i), y: inset, r: 0 } : s === 1 ? { x: along(n, w, i), y: h - inset, r: 180 }
      : s === 2 ? { x: inset, y: along(n, h, i), r: 270 } : { x: w - inset, y: along(n, h, i), r: 90 }),
  );
}

export function TableShape({ table, unit, filled = 0, children }: { table: Pick<Table, 'seats' | 'shape' | 'rotated'>; unit: number; filled?: number; children?: ReactNode }) {
  const { w, h } = footprint(table);
  const list = chairs(table);
  const length = Math.min(0.8, ...(table.shape === 'round' ? [2.6 / table.seats + 0.1] : []));
  const small = (Math.min(w, h) - 2 * EDGE) * unit < 48; // no room for a second line of text
  return (
    <>
      <svg className="t-chairs" viewBox={`0 0 ${w} ${h}`} width={w * unit} height={h * unit} aria-hidden="true">
        {list.map((c, i) => (
          <rect key={i} className={i < filled ? 'on' : ''} x={c.x - length / 2} y={c.y - 0.12} width={length} height={0.24} rx={0.12} transform={`rotate(${c.r} ${c.x} ${c.y})`} />
        ))}
      </svg>
      <span className={`t-top ${table.shape} ${small ? 'small' : ''}`} style={{ inset: EDGE * unit }}>{children}</span>
    </>
  );
}

/** In a narrow space each area takes the full width. Otherwise all areas share the largest scale that fits, and wrap like words in a line. */
function arrange(areas: Area[], width: number, height: number, max: number, min: number) {
  if (width < 520 && areas.length > 1) {
    let y = 0;
    const boxes = areas.map(area => {
      const unit = Math.max(18, Math.min(38, width / (area.cols + 2 * PAD)));
      const box = { area, x: 0, y, w: Math.max(width, (area.cols + 2 * PAD) * unit), h: (area.rows + 2 * PAD) * unit + HEAD, unit };
      y += box.h + GAP;
      return box;
    });
    return { boxes, width: Math.max(...boxes.map(b => b.w)), height: y - GAP };
  }
  const place = (unit: number) => {
    let x = 0;
    let y = 0;
    let row = 0;
    const boxes = areas.map(a => {
      const w = (a.cols + 2 * PAD) * unit;
      const h = (a.rows + 2 * PAD) * unit + HEAD;
      if (x > 0 && x + w > width + 0.5) {
        x = 0;
        y += row + GAP;
        row = 0;
      }
      const box = { area: a, x, y, w, h, unit };
      x += w + GAP;
      row = Math.max(row, h);
      return box;
    });
    return { boxes, width: Math.max(...boxes.map(b => b.x + b.w)), height: y + row };
  };
  for (let unit = max; unit > min; unit -= 0.5) {
    const p = place(unit);
    if (p.width <= width + 0.5 && p.height <= height) return p;
  }
  const widest = Math.max(...areas.map(a => a.cols)) + 2 * PAD;
  return place(Math.max(14, Math.min(min, width / widest)));
}

export interface TableLook { className?: string; filled?: number; content?: ReactNode; label: string; disabled?: boolean }

export function FloorPlan({ areas, tables, look, onTable, max = 64, min = 30, note }: {
  areas: Area[]; tables: Table[]; look: (t: Table) => TableLook; onTable?: (t: Table) => void; max?: number; min?: number; note?: (a: Area) => ReactNode;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const plan = useMemo(
    () => (size.width && areas.length ? arrange(areas, size.width, size.height, max, min) : null),
    [areas, size.width, size.height, max, min],
  );
  return (
    <div className="floor" ref={ref}>
      {plan && (
        <div className="floor-inner" style={{ height: plan.height, width: plan.width }}>
          {plan.boxes.map(b => (
            <section key={b.area.id} className="area" style={{ left: b.x, top: b.y, width: b.w, height: b.h }} aria-label={b.area.name}>
              <header><b>{b.area.name}</b>{note?.(b.area)}</header>
              <div style={{ position: 'absolute', left: (b.w - b.area.cols * b.unit) / 2, top: HEAD + PAD * b.unit }}>
                {tables.filter(t => t.areaId === b.area.id).map(t => {
                  const l = look(t);
                  const Tag = onTable ? 'button' : 'div';
                  return (
                    <Tag key={t.id} {...(onTable ? { type: 'button' as const, onClick: () => onTable(t), disabled: l.disabled } : {})}
                      className={`table ${l.className ?? ''}`} style={tableStyle(t, b.unit)} aria-label={l.label}>
                      <TableShape table={t} unit={b.unit} filled={l.filled}>{l.content ?? <b>{t.label}</b>}</TableShape>
                    </Tag>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function tableStyle(t: Table, unit: number): CSSProperties {
  const f = footprint(t);
  return { left: t.x * unit, top: t.y * unit, width: f.w * unit, height: f.h * unit, fontSize: Math.max(12, Math.min(16, unit * 0.36)) };
}
