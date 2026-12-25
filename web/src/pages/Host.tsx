import { Bell, Check, MessageCircle, Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { expectedEnd, forecast, isAway, isOverdue, occupants, optionsFor, queueOf, rangeText, suggest, toRange, type Suggestion } from '../../../shared/engine.ts';
import type { Party, Table } from '../../../shared/types.ts';
import { clock, countdown, minutes, people, useMedia, useNow, useStayAwake } from '../lib.ts';
import { FloorPlan, type TableLook } from '../floor.tsx';
import { AddSheet } from '../sheets/AddSheet.tsx';
import { PartySheet } from '../sheets/PartySheet.tsx';
import { FreeTableSheet } from '../sheets/FreeTableSheet.tsx';
import { Shell, useStaff } from '../staff.tsx';
import { Button, IconButton } from '../ui.tsx';
import { useNotify, useSendMessage } from '../actions.ts';

type Open = { kind: 'add' } | { kind: 'party'; id: string } | { kind: 'table'; id: string } | null;

export function Host({ tab }: { tab: 'queue' | 'tables' }) {
  const { state } = useStaff();
  const phone = useMedia('(max-width: 759px)');
  const [open, setOpen] = useState<Open>(null);
  /** The party that is choosing a table on the floor plan. */
  const [picking, setPicking] = useState<string | null>(null);
  const now = useNow(1000);
  useStayAwake(true);

  // Suggestions depend on time only to the minute, so they are not worked out every second.
  const minute = Math.floor(now / 15_000);
  const world = useMemo(() => ({ ...state, settings: state.outlet.settings, now }), [state, minute]);
  const suggestions = useMemo(() => suggest(world), [world]);
  const waits = useMemo(() => forecast(world), [world]);

  const pick = picking ? state.parties.find(p => p.id === picking) : undefined;
  const close = () => setOpen(null);
  const choose = (id: string) => {
    setOpen(null);
    setPicking(id);
  };
  const openParty = open?.kind === 'party' ? state.parties.find(p => p.id === open.id) : undefined;
  const openTable = open?.kind === 'table' ? state.tables.find(t => t.id === open.id) : undefined;

  return (
    <Shell onAdd={() => setOpen({ kind: 'add' })} className="shell-host">
      <div className="host">
        {(!phone || (tab === 'queue' && !pick)) && (
          <Queue now={now} suggestions={suggestions} onOpen={id => setOpen({ kind: 'party', id })} onAdd={() => setOpen({ kind: 'add' })} />
        )}
        {(!phone || tab === 'tables' || pick) && (
          <Room now={now} pick={pick} onPicked={() => setPicking(null)} onTable={(t, p) => setOpen(p ? { kind: 'party', id: p.id } : { kind: 'table', id: t.id })} />
        )}
      </div>
      {phone && tab === 'queue' && !pick && (
        <div className="add-bar"><Button kind="primary" wide onClick={() => setOpen({ kind: 'add' })}><Plus size={20} /> Add guest</Button></div>
      )}
      {open?.kind === 'add' && <AddSheet onClose={close} />}
      {openParty && (
        <PartySheet key={openParty.id} party={openParty} now={now} wait={toRange(waits.get(openParty.id))} suggestion={suggestions.find(s => s.party.id === openParty.id)}
          onClose={close} onChoose={() => choose(openParty.id)} />
      )}
      {openTable && <FreeTableSheet table={openTable} now={now} onClose={close} />}
    </Shell>
  );
}

function Queue({ now, suggestions, onOpen, onAdd }: { now: number; suggestions: Suggestion[]; onOpen: (id: string) => void; onAdd: () => void }) {
  const { state } = useStaff();
  const notified = state.parties.filter(p => p.status === 'notified').sort((a, b) => a.holdUntil! - b.holdUntil!);
  const all = queueOf(state.parties);
  const waiting = all.filter(p => !isAway(p, now));
  const later = all.filter(p => isAway(p, now)).sort((a, b) => a.notBefore! - b.notBefore!);
  const guests = waiting.reduce((n, p) => n + p.size, 0);
  const row = (p: Party) => <Row key={p.id} party={p} now={now} suggestion={suggestions.find(s => s.party.id === p.id)} best={suggestions[0]?.party.id === p.id} onOpen={() => onOpen(p.id)} />;
  return (
    <section className="queue" aria-label="Waitlist">
      {notified.length > 0 && <><h2 className="queue-head">Table ready</h2><ul>{notified.map(row)}</ul></>}
      <h2 className="queue-head">Waiting <span>{waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'party' : 'parties'}, ${people(guests)}` : ''}</span></h2>
      {waiting.length ? <ul>{waiting.map(row)}</ul> : (
        <div className="empty"><p>Nobody is waiting.</p><Button onClick={onAdd}><Plus size={18} /> Add guest</Button></div>
      )}
      {later.length > 0 && <><h2 className="queue-head">Back later</h2><ul>{later.map(row)}</ul></>}
    </section>
  );
}

function Row({ party: p, now, suggestion, best, onOpen }: { party: Party; now: number; suggestion?: Suggestion; best: boolean; onOpen: () => void }) {
  const { state, act } = useStaff();
  const notify = useNotify();
  const send = useSendMessage();
  const message = state.messages[p.id];
  const area = p.areaId && state.areas.find(a => a.id === p.areaId)?.name;
  const label = suggestion?.tableIds.map(id => state.tables.find(t => t.id === id)?.label).join(' + ');
  const waited = minutes(now - p.joinedAt);
  const late = p.quoteHigh !== null && waited > p.quoteHigh;
  const left = (p.holdUntil ?? 0) - now;
  return (
    <li className="row">
      <button type="button" className="row-main" onClick={onOpen}>
        <span className="row-size" aria-label={people(p.size)}>{p.size}</span>
        <span className="row-text">
          <b>{p.name}</b>
          {p.status === 'notified' ? (
            <span>Table {p.tableLabel} · {left > 0 ? <time className="hot">{countdown(left)}</time> : <em className="hot">time is over</em>}{p.onWay && <em className="ok"><Check size={15} /> On the way</em>}</span>
          ) : isAway(p, now) ? (
            <span>{p.comingBack ? 'Back at' : 'More time, until'} {clock(p.notBefore!, state.outlet.timezone)}</span>
          ) : (
            <span><em className={late ? 'hot' : ''}>{waited} min</em>{p.quoteHigh !== null && <> · told {rangeText([p.quoteLow!, p.quoteHigh]).replace(' to ', '–').replace(' min', '')}</>}</span>
          )}
          {(p.note || area) && <span className="row-note">{[area, p.note].filter(Boolean).join(' · ')}</span>}
          {message?.status === 'failed' && <span className="hot">WhatsApp message not delivered</span>}
        </span>
      </button>
      {message?.status === 'todo' && <IconButton className="send" label={`Send WhatsApp to ${p.name}`} onClick={() => send(p, message)}><MessageCircle size={21} /></IconButton>}
      {p.status === 'notified' ? (
        <>
          {left <= 0 && !p.onWay && <Button onClick={() => act(`/parties/${p.id}/noshow`, {}, `${p.name} is marked as a no-show.`)}>No-show</Button>}
          <Button kind="primary" onClick={() => act(`/parties/${p.id}/seat`, {}, `${p.name} is seated at table ${p.tableLabel}.`)}>Seat</Button>
        </>
      ) : suggestion && (
        <Button kind={best ? 'primary' : 'outline'} aria-label={`Notify ${p.name}: table ${label} is ready`} onClick={() => notify(p, suggestion.tableIds)}><Bell size={17} /> Table {label}</Button>
      )}
    </li>
  );
}

function Room({ now, pick, onPicked, onTable }: { now: number; pick?: Party; onPicked: () => void; onTable: (t: Table, p?: Party) => void }) {
  const { state, act } = useStaff();
  const notify = useNotify();
  const [chosen, setChosen] = useState<string[] | null>(null);
  const settings = state.outlet.settings;
  const busy = useMemo(() => occupants(state.parties), [state.parties]);
  const options = useMemo(() => {
    if (!pick) return [];
    const sets = optionsFor(pick, state.tables);
    // The host may also use a table that the rules would not suggest, as long as it has enough seats.
    for (const t of state.tables) if (t.seats >= pick.size && !sets.some(s => s.length === 1 && s[0] === t.id)) sets.push([t.id]);
    return sets.filter(ids => ids.every(id => !busy.has(id) || busy.get(id)!.id === pick.id));
  }, [pick, state.tables, busy]);

  const finish = () => {
    setChosen(null);
    onPicked();
  };
  const label = (ids: string[]) => ids.map(id => state.tables.find(t => t.id === id)!.label).join(' + ');

  const look = (t: Table): TableLook => {
    const p = busy.get(t.id);
    const base = `Table ${t.label}, ${t.seats} seats`;
    if (pick) {
      const fits = options.some(ids => ids.includes(t.id));
      return { className: chosen?.includes(t.id) ? 'chosen' : fits ? 'fits' : 'dim', disabled: !fits, label: base, content: <b>{t.label}</b> };
    }
    if (!p) return { className: 'free', label: `${base}, free`, content: <b>{t.label}</b> };
    const first = p.tableIds[0] === t.id;
    const filled = p.tableIds.length === 1 ? p.size : first ? Math.min(t.seats, p.size) : Math.max(0, p.size - state.tables.find(x => x.id === p.tableIds[0])!.seats);
    if (p.status === 'notified') {
      const left = p.holdUntil! - now;
      return { className: 'notified', filled, label: `${base}, held for ${p.name}`, content: <><b>{t.label}</b><span>{left > 0 ? countdown(left) : 'Over'}</span></> };
    }
    const over = isOverdue(p, settings, now);
    const share = Math.min(1, (now - p.seatedAt!) / Math.max(1, expectedEnd(p, settings) - p.seatedAt!));
    return {
      className: `seated ${over ? 'over' : ''}`, filled, label: `${base}, ${p.name}, seated ${minutes(now - p.seatedAt!)} minutes`,
      content: <><b>{t.label}</b><span>{minutes(now - p.seatedAt!)} min</span><i className="t-bar"><i style={{ width: `${share * 100}%` }} /></i></>,
    };
  };

  const free = state.tables.filter(t => !busy.has(t.id));
  const held = state.parties.filter(p => p.status === 'notified').length;
  return (
    <section className="room" aria-label="Tables">
      {pick ? (
        <div className="pick" role="status">
          <span><b>{pick.name}</b>, {people(pick.size)}. {chosen ? `Table ${label(chosen)}` : options.length ? 'Tap a table.' : 'No free table has enough seats.'}</span>
          {chosen && pick.status === 'waiting' && <Button kind="primary" onClick={() => { notify(pick, chosen); finish(); }}><Bell size={17} /> Notify</Button>}
          {chosen && pick.status === 'waiting' && <Button onClick={() => { act(`/parties/${pick.id}/seat`, { tableIds: chosen }, `${pick.name} is seated at table ${label(chosen)}.`); finish(); }}>Seat now</Button>}
          {chosen && pick.status !== 'waiting' && <Button kind="primary" onClick={() => { act(`/parties/${pick.id}/move`, { tableIds: chosen }, `${pick.name} moved to table ${label(chosen)}.`); finish(); }}>Move here</Button>}
          <IconButton label="Cancel" onClick={finish}><X size={20} /></IconButton>
        </div>
      ) : (
        <ul className="legend">
          <li className="free">{free.length} free</li>
          {held > 0 && <li className="notified">{held} on hold</li>}
          <li className="seated">{state.tables.length - free.length - state.tables.filter(t => busy.get(t.id)?.status === 'notified').length} seated</li>
        </ul>
      )}
      {state.tables.length ? (
        <FloorPlan areas={state.areas} tables={state.tables} look={look}
          onTable={t => (pick ? setChosen(options.find(ids => ids.includes(t.id)) ?? null) : onTable(t, busy.get(t.id)))} />
      ) : <div className="empty"><p>There are no tables yet. Add them in Setup.</p></div>}
    </section>
  );
}
