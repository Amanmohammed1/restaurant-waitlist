import { Check, Plus, RotateCw, Trash2, Undo2 } from 'lucide-react';
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { distance, footprint, minPartyFor, nearestSpot, nextLabel, shapeFor } from '../../../shared/layout.ts';
import type { Area, Floor, Shape, Table } from '../../../shared/types.ts';
import { TableShape, tableStyle } from '../floor.tsx';
import { api, newId, useSize } from '../lib.ts';
import { useStaff } from '../staff.tsx';
import { Button, Choice, Field, Group, IconButton, Stepper, useToast } from '../ui.tsx';

const MAX_SIDE = 40;
const NEW_TABLES = [2, 4, 6, 8];

export function FloorEditor() {
  const { state } = useStaff();
  const toast = useToast();
  const [floor, setFloor] = useState<Floor>(() => ({ areas: state.areas, tables: state.tables }));
  const [areaId, setAreaId] = useState(state.areas[0].id);
  const [selected, setSelected] = useState<string | null>(null);
  const [past, setPast] = useState<Floor[]>([]);
  const [saving, setSaving] = useState<'saved' | 'waiting' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const unsaved = useRef<Floor | null>(null);
  const live = useRef(state);
  live.current = state;

  // Another device may change the plan. Take it over unless this screen has changes of its own.
  useEffect(() => {
    if (!unsaved.current) setFloor({ areas: state.areas, tables: state.tables });
  }, [state.areas, state.tables]);

  const area = floor.areas.find(a => a.id === areaId) ?? floor.areas[0];
  const tables = floor.tables.filter(t => t.areaId === area.id);
  const table = tables.find(t => t.id === selected);

  const flush = async () => {
    clearTimeout(timer.current);
    const next = unsaved.current;
    if (!next) return;
    try {
      await api('PUT', '/floor', next);
      if (unsaved.current === next) {
        unsaved.current = null;
        setSaving('saved');
      }
    } catch (e: any) {
      unsaved.current = null;
      setSaving(null);
      setPast([]);
      setFloor({ areas: live.current.areas, tables: live.current.tables });
      toast({ text: e.message, bad: true });
    }
  };
  useEffect(() => () => void flush(), []);

  const show = (next: Floor) => {
    setFloor(next);
    unsaved.current = next;
    setSaving('waiting');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 700);
  };
  /** Every change goes through here, so every change can be undone. */
  const change = (next: Floor, from = floor) => {
    setPast(p => [...p.slice(-49), from]);
    show(next);
  };
  const undo = () => {
    const last = past.at(-1);
    if (!last) return;
    setPast(past.slice(0, -1));
    show(last);
  };

  /** Changes one table and keeps it inside the area without covering another table. */
  const setTable = (t: Table, patch: Partial<Table>) => {
    const next = { ...t, ...patch };
    const spot = nearestSpot(next, floor.tables, area.cols, area.rows);
    if (!spot) return toast({ text: 'There is no room for this. Make the area larger first.', bad: true });
    change({ ...floor, tables: floor.tables.map(o => (o.id === t.id ? { ...next, ...spot } : o)) });
  };
  const setArea = (patch: Partial<Area>) => change({ ...floor, areas: floor.areas.map(a => (a.id === area.id ? { ...a, ...patch } : a)) });

  const add = (seats: number) => {
    const t: Table = {
      id: newId(), areaId: area.id, label: nextLabel(floor.tables), seats, minParty: minPartyFor(seats), shape: shapeFor(seats),
      x: table?.x ?? 0, y: table?.y ?? 0, rotated: false, joins: [],
    };
    // A full area grows by the rows that the new table needs.
    let rows = area.rows;
    let spot = nearestSpot(t, floor.tables, area.cols, rows);
    while (!spot && rows < MAX_SIDE) spot = nearestSpot(t, floor.tables, area.cols, ++rows);
    if (!spot) return toast({ text: 'This area is full. Add another area.', bad: true });
    change({ areas: floor.areas.map(a => (a.id === area.id ? { ...a, rows } : a)), tables: [...floor.tables, { ...t, ...spot }] });
    setSelected(t.id);
  };
  const remove = (t: Table) => {
    if (state.parties.some(p => p.tableIds.includes(t.id))) return toast({ text: `Table ${t.label} is in use. Clear it before you delete it.`, bad: true });
    change({ ...floor, tables: floor.tables.filter(o => o.id !== t.id).map(o => ({ ...o, joins: o.joins.filter(id => id !== t.id) })) });
    setSelected(null);
  };
  const addArea = () => {
    const a: Area = { id: newId(), name: `Area ${floor.areas.length + 1}`, cols: 12, rows: 8 };
    change({ ...floor, areas: [...floor.areas, a] });
    setAreaId(a.id);
    setSelected(null);
  };
  const removeArea = () => {
    if (tables.some(t => state.parties.some(p => p.tableIds.includes(t.id)))) return toast({ text: `Some tables in ${area.name} are in use. Clear them first.`, bad: true });
    const ids = new Set(tables.map(t => t.id));
    change({ areas: floor.areas.filter(a => a.id !== area.id), tables: floor.tables.filter(t => !ids.has(t.id)) });
    setSelected(null);
  };

  return (
    <div className="editor">
      <div className="editor-bar">
        <div className="tabs" role="group" aria-label="Areas">
          {floor.areas.map(a => <button key={a.id} type="button" aria-pressed={a.id === area.id} onClick={() => { setAreaId(a.id); setSelected(null); }}>{a.name}</button>)}
        </div>
        <IconButton label="Add an area" onClick={addArea}><Plus size={20} /></IconButton>
        <span className="saved" role="status">{saving === 'saved' ? <><Check size={16} /> Saved</> : saving ? 'Saving…' : ''}</span>
        <IconButton label="Undo" disabled={!past.length} onClick={undo}><Undo2 size={20} /></IconButton>
      </div>

      <div className="palette" role="group" aria-label="Add a table">
        <span>Add a table</span>
        {NEW_TABLES.map(n => {
          const t = { seats: n, shape: shapeFor(n), rotated: false };
          const f = footprint(t);
          const unit = 14;
          return (
            <button key={n} type="button" aria-label={`Add a table for ${n}`} onClick={() => add(n)}>
              <span className="table free" style={{ position: 'relative', width: f.w * unit, height: f.h * unit }}><TableShape table={t} unit={unit}><b>{n}</b></TableShape></span>
            </button>
          );
        })}
      </div>

      <Canvas area={area} tables={tables} selected={selected} onSelect={setSelected} onRemove={remove}
        onMove={(before, next) => change(next, before)} floor={floor} onDrag={setFloor} />

      <aside className="inspector" aria-label={table ? `Table ${table.label}` : area.name}>
        {table ? (
          <TableForm key={table.id} table={table} tables={tables} taken={l => floor.tables.some(o => o.id !== table.id && o.label === l)} onChange={p => setTable(table, p)} onRemove={() => remove(table)}
            onJoin={o => {
              const on = table.joins.includes(o.id);
              const flip = (t: Table, id: string) => ({ ...t, joins: on ? t.joins.filter(x => x !== id) : [...t.joins, id] });
              change({ ...floor, tables: floor.tables.map(t => (t.id === table.id ? flip(t, o.id) : t.id === o.id ? flip(t, table.id) : t)) });
            }} />
        ) : (
          <AreaForm key={area.id} area={area} tables={tables} onChange={setArea} onRemove={floor.areas.length > 1 ? removeArea : undefined} />
        )}
      </aside>
    </div>
  );
}

function Canvas({ area, tables, floor, selected, onSelect, onDrag, onMove, onRemove }: {
  area: Area; tables: Table[]; floor: Floor; selected: string | null; onSelect: (id: string | null) => void;
  onDrag: (f: Floor) => void; onMove: (before: Floor, after: Floor) => void; onRemove: (t: Table) => void;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const unit = size.width ? Math.max(20, Math.min(56, (size.width - 2) / area.cols, size.height > 260 ? (size.height - 2) / area.rows : Infinity)) : 0;
  const drag = useRef<{ id: string; dx: number; dy: number; before: Floor; now: Floor; moved: boolean } | null>(null);

  /** The plan with this table at x, y, or null when the table does not fit there. */
  const at = (f: Floor, t: Table, x: number, y: number): Floor | null => {
    const { w, h } = footprint(t);
    const next = { ...t, x: Math.max(0, Math.min(area.cols - w, x)), y: Math.max(0, Math.min(area.rows - h, y)) };
    const spot = nearestSpot(next, f.tables, area.cols, area.rows);
    return spot && spot.x === next.x && spot.y === next.y ? { ...f, tables: f.tables.map(o => (o.id === t.id ? next : o)) } : null;
  };

  const down = (e: PointerEvent<HTMLElement>, t: Table) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: t.id, dx: e.clientX - t.x * unit, dy: e.clientY - t.y * unit, before: floor, now: floor, moved: false };
    onSelect(t.id);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const t = d.now.tables.find(o => o.id === d.id)!;
    const x = Math.round((e.clientX - d.dx) / unit);
    const y = Math.round((e.clientY - d.dy) / unit);
    if (x === t.x && y === t.y) return;
    const next = at(d.now, t, x, y);
    if (!next) return;
    d.now = next;
    d.moved = true;
    onDrag(next);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) onMove(d.before, d.now);
  };
  const key = (e: KeyboardEvent, t: Table) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      e.preventDefault();
      const next = at(floor, t, t.x + step[0], t.y + step[1]);
      if (next) onMove(floor, next);
    } else if (e.key === 'Delete' || e.key === 'Backspace') onRemove(t);
  };

  return (
    <div className="canvas" ref={ref}>
      {unit > 0 && (
        <div className="grid" style={{ width: area.cols * unit, height: area.rows * unit, backgroundSize: `${unit}px ${unit}px` }} onPointerDown={e => e.target === e.currentTarget && onSelect(null)}>
          {tables.map(t => (
            <button key={t.id} type="button" className={`table free ${t.id === selected ? 'chosen' : ''}`} style={tableStyle(t, unit)}
              aria-label={`Table ${t.label}, ${t.seats} seats. Use the arrow keys to move it.`} aria-pressed={t.id === selected}
              onPointerDown={e => down(e, t)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onFocus={() => onSelect(t.id)} onKeyDown={e => key(e, t)}>
              <TableShape table={t} unit={unit}><b>{t.label}</b></TableShape>
            </button>
          ))}
          {!tables.length && <p className="grid-empty">Tap a table above to add it here.</p>}
        </div>
      )}
    </div>
  );
}

function TableForm({ table: t, tables, taken, onChange, onJoin, onRemove }: {
  table: Table; tables: Table[]; taken: (label: string) => boolean; onChange: (p: Partial<Table>) => void; onJoin: (o: Table) => void; onRemove: () => void;
}) {
  const [label, setLabel] = useState(t.label);
  useEffect(() => setLabel(t.label), [t.label]);
  const clean = label.trim();
  const bad = clean !== t.label && taken(clean);
  const near = tables.filter(o => o.id !== t.id && (t.joins.includes(o.id) || distance(t, o) <= 1)).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return (
    <div className="form">
      <Field label="Table number" hint={bad ? <span className="error">Table {clean} exists already.</span> : undefined}>
        <input value={label} maxLength={5} onChange={e => setLabel(e.target.value)} onBlur={() => (clean && !bad ? clean !== t.label && onChange({ label: clean }) : setLabel(t.label))}
          onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
      </Field>
      <Group label="Seats"><Stepper label="Seats" value={t.seats} min={1} max={20} onChange={seats => onChange({ seats, minParty: t.minParty === minPartyFor(t.seats) ? minPartyFor(seats) : Math.min(t.minParty, seats) })} /></Group>
      <Group label="Smallest party"><Stepper label="Smallest party" value={t.minParty} min={1} max={t.seats} onChange={minParty => onChange({ minParty })} /></Group>
      <Group label="Shape">
        <div className="shape-line">
          <Choice<Shape> label="Shape" value={t.shape} onChange={shape => onChange({ shape })} options={[{ value: 'round', label: 'Round' }, { value: 'square', label: 'Square' }, { value: 'long', label: 'Long' }]} />
          {t.shape === 'long' && <IconButton label="Turn the table" onClick={() => onChange({ rotated: !t.rotated })}><RotateCw size={20} /></IconButton>}
        </div>
      </Group>
      {near.length > 0 && (
        <Group label="Can be pushed together with">
          <div className="chips">{near.map(o => <button key={o.id} type="button" aria-pressed={t.joins.includes(o.id)} onClick={() => onJoin(o)}>{o.label}</button>)}</div>
        </Group>
      )}
      <Button kind="danger" onClick={onRemove}><Trash2 size={18} /> Delete table</Button>
    </div>
  );
}

function AreaForm({ area: a, tables, onChange, onRemove }: { area: Area; tables: Table[]; onChange: (p: Partial<Area>) => void; onRemove?: () => void }) {
  const [name, setName] = useState(a.name);
  useEffect(() => setName(a.name), [a.name]);
  const used = tables.map(t => ({ t, f: footprint(t) }));
  const seats = tables.reduce((n, t) => n + t.seats, 0);
  return (
    <div className="form">
      <Field label="Area name">
        <input value={name} maxLength={24} onChange={e => setName(e.target.value)} onBlur={() => (name.trim() ? name.trim() !== a.name && onChange({ name: name.trim() }) : setName(a.name))}
          onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
      </Field>
      <Group label="Width"><Stepper label="Width" value={a.cols} min={Math.max(6, ...used.map(u => u.t.x + u.f.w))} max={MAX_SIDE} onChange={cols => onChange({ cols })} /></Group>
      <Group label="Length"><Stepper label="Length" value={a.rows} min={Math.max(3, ...used.map(u => u.t.y + u.f.h))} max={MAX_SIDE} onChange={rows => onChange({ rows })} /></Group>
      <p className="sub">{tables.length} tables, {seats} seats. Tap a table to change it. Drag it to move it.</p>
      {onRemove && <Button kind="danger" onClick={onRemove}><Trash2 size={18} /> Delete area</Button>}
    </div>
  );
}
