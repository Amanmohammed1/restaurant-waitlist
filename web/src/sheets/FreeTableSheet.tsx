import { isAway, occupants, optionsFor, queueOf } from '../../../shared/engine.ts';
import type { Table } from '../../../shared/types.ts';
import { useNotify } from '../actions.ts';
import { minutes, people } from '../lib.ts';
import { useStaff } from '../staff.tsx';
import { Button, Group, Sheet } from '../ui.tsx';

export function FreeTableSheet({ table: t, now, onClose }: { table: Table; now: number; onClose: () => void }) {
  const { state, act } = useStaff();
  const notify = useNotify();
  const busy = occupants(state.parties);
  const matches = queueOf(state.parties)
    .filter(p => !isAway(p, now))
    .map(p => ({ p, ids: optionsFor(p, state.tables).find(ids => ids.includes(t.id) && ids.every(id => !busy.has(id))) }))
    .filter(m => m.ids)
    .slice(0, 5);
  const label = (ids: string[]) => ids.map(id => state.tables.find(x => x.id === id)!.label).join(' + ');
  return (
    <Sheet title={`Table ${t.label}`} sub={`${t.seats} seats, free`} onClose={onClose}>
      <div className="stack">
        <section>
          <h3 className="field-label">Waiting guests who fit</h3>
          {matches.length ? (
            <ul className="matches">
              {matches.map(({ p, ids }) => (
                <li key={p.id}>
                  <span className="row-size">{p.size}</span>
                  <span className="row-text"><b>{p.name}</b><span>{minutes(now - p.joinedAt)} min{ids!.length > 1 && ` · tables ${label(ids!)}`}</span></span>
                  <Button aria-label={`Notify ${p.name}`} onClick={() => { notify(p, ids!); onClose(); }}>Notify</Button>
                  <Button aria-label={`Seat ${p.name}`} onClick={() => { act(`/parties/${p.id}/seat`, { tableIds: ids }, `${p.name} is seated at table ${label(ids!)}.`); onClose(); }}>Seat</Button>
                </li>
              ))}
            </ul>
          ) : <p className="sub">Nobody on the waitlist fits this table.</p>}
        </section>
        <Group label="Seat a walk-in">
          <div className="sizes">
            {Array.from({ length: Math.min(t.seats, 16) }, (_, i) => i + 1).map(n => (
              <button key={n} type="button" aria-label={people(n)} onClick={() => { act('/walkins', { size: n, tableIds: [t.id] }, `Walk-in for ${n} at table ${t.label}.`); onClose(); }}>{n}</button>
            ))}
          </div>
        </Group>
      </div>
    </Sheet>
  );
}
