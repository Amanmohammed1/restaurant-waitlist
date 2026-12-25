import { ArrowDownLeft, Bell, MessageCircle, Pencil, Phone } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { isAway, isOverdue, rangeText, type Suggestion } from '../../../shared/engine.ts';
import type { Message, Party } from '../../../shared/types.ts';
import { useNotify, useSendMessage } from '../actions.ts';
import { api, clock, countdown, minutes, showPhone } from '../lib.ts';
import { useStaff } from '../staff.tsx';
import { Button, Choice, Field, Group, Sheet, SizePicker } from '../ui.tsx';

const MESSAGE_STATUS: Record<Message['status'], string> = {
  todo: 'Not sent yet', queued: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not delivered', received: '',
};

export function PartySheet({ party: p, now, wait, suggestion, onClose, onChoose }: {
  party: Party; now: number; wait: [number, number] | null; suggestion?: Suggestion; onClose: () => void; onChoose: () => void;
}) {
  const { state, act } = useStaff();
  const notify = useNotify();
  const [editing, setEditing] = useState(false);
  const { timezone, settings } = state.outlet;
  const run = async (action: string, body: object, done?: string) => {
    if (await act(`/parties/${p.id}/${action}`, body, done)) onClose();
  };
  const label = (ids: string[]) => ids.map(id => state.tables.find(t => t.id === id)?.label).join(' + ');
  const away = isAway(p, now);

  if (editing) return <EditParty party={p} onClose={() => setEditing(false)} />;

  const sub =
    p.status === 'seated' ? `Table ${p.tableLabel}, seated ${minutes(now - p.seatedAt!)} min`
    : p.status === 'notified' ? `Table ${p.tableLabel}, ${p.holdUntil! > now ? `on hold for ${countdown(p.holdUntil! - now)}` : 'hold time is over'}`
    : away ? `${p.comingBack ? 'Back at' : 'More time, until'} ${clock(p.notBefore!, timezone)}`
    : `Waiting ${minutes(now - p.joinedAt)} min`;
  const note = [p.areaId && state.areas.find(a => a.id === p.areaId)?.name, p.note].filter(Boolean).join(' · ');

  return (
    <Sheet title={<>{p.name}, {p.size}</>} sub={sub} onClose={onClose}>
      <div className="stack">
        <dl className="facts">
          {p.phone && <div><dt>Phone</dt><dd><a href={`tel:+${p.phone}`}><Phone size={16} /> {showPhone(p.phone)}</a></dd></div>}
          {p.sample && <div><dt>Phone</dt><dd>Sample guest</dd></div>}
          {note && <div><dt>Note</dt><dd>{note}</dd></div>}
          {p.quoteHigh !== null && p.status !== 'seated' && <div><dt>Told</dt><dd>{rangeText([p.quoteLow!, p.quoteHigh])} at {clock(p.joinedAt, timezone)}</dd></div>}
          {p.status === 'waiting' && !away && <div><dt>Expected</dt><dd>{wait ? rangeText(wait) : 'No table is large enough'}</dd></div>}
          {p.onWay && p.status === 'notified' && <div><dt>Reply</dt><dd>On the way</dd></div>}
        </dl>

        {p.status === 'waiting' && (
          <div className="stack-s">
            {suggestion && <Button kind="primary" wide onClick={() => { notify(p, suggestion.tableIds); onClose(); }}><Bell size={18} /> Notify for table {label(suggestion.tableIds)}</Button>}
            {away && <Button kind="primary" wide onClick={() => run('ready', {}, `${p.name} is ready now.`)}>Guest is ready now</Button>}
            <Button wide onClick={onChoose}>Choose a table</Button>
          </div>
        )}
        {p.status === 'notified' && (
          <div className="stack-s">
            <Button kind="primary" wide onClick={() => run('seat', {}, `${p.name} is seated at table ${p.tableLabel}.`)}>Seat at table {p.tableLabel}</Button>
            <div className="split">
              <Button onClick={() => run('hold', { minutes: 5 }, `Table ${p.tableLabel} is on hold for 5 more minutes.`)}>Hold 5 more min</Button>
              <Button onClick={onChoose}>Change table</Button>
            </div>
            <Button wide onClick={() => run('release', {}, `${p.name} is back on the waitlist.`)}>Back to the waitlist</Button>
          </div>
        )}
        {p.status === 'seated' && (
          <div className="stack-s">
            <Button kind="primary" wide onClick={() => run('clear', {}, `Table ${p.tableLabel} is free.`)}>Clear table {p.tableLabel}</Button>
            <div className="split">
              {isOverdue(p, settings, now) && <Button onClick={() => run('still', { minutes: 15 }, `Table ${p.tableLabel}: 15 more minutes.`)}>Still here, 15 min</Button>}
              <Button onClick={onChoose}>Move to another table</Button>
            </div>
          </div>
        )}

        {p.status === 'waiting' && !away && (
          <Group label="Guest needs more time">
            <div className="split">{[10, 20, 30].map(m => <Button key={m} onClick={() => run('delay', { minutes: m }, `${p.name} keeps the place. Skipped for ${m} minutes.`)}>{m} min</Button>)}</div>
          </Group>
        )}

        {p.phone && !p.sample && <Messages party={p} />}

        <div className="sheet-end">
          <Button kind="plain" onClick={() => setEditing(true)}><Pencil size={17} /> Edit</Button>
          {p.status === 'waiting' && <Button kind="danger" onClick={() => run('leave', {}, `${p.name} is off the waitlist.`)}>Remove</Button>}
          {p.status === 'notified' && <Button kind="danger" onClick={() => run('noshow', {}, `${p.name} is marked as a no-show.`)}>No-show</Button>}
        </div>
      </div>
    </Sheet>
  );
}

function Messages({ party }: { party: Party }) {
  const { state } = useStaff();
  const send = useSendMessage();
  const [list, setList] = useState<Message[]>([]);
  const last = state.messages[party.id];
  useEffect(() => void api('GET', `/parties/${party.id}/messages`).then(setList, () => {}), [party.id, party.rev, last?.id, last?.status]);
  if (!list.length) return null;
  return (
    <section>
      <h3 className="field-label">WhatsApp</h3>
      <ul className="log">
        {list.map(m => (
          <li key={m.id} className={m.direction}>
            {m.direction === 'in' && <ArrowDownLeft size={15} aria-label="Guest" />}
            <p>{m.body}</p>
            <small className={m.status === 'failed' ? 'hot' : ''}>{clock(m.at, state.outlet.timezone)}{MESSAGE_STATUS[m.status] && ` · ${MESSAGE_STATUS[m.status]}`}{m.error && `: ${m.error}`}</small>
            {m.status === 'todo' && <Button onClick={() => send(party, m)}><MessageCircle size={18} /> Send on WhatsApp</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EditParty({ party: p, onClose }: { party: Party; onClose: () => void }) {
  const { state } = useStaff();
  const [size, setSize] = useState(p.size);
  const [name, setName] = useState(p.name);
  const [phone, setPhone] = useState(p.phone ? `+${p.phone}` : '');
  const [areaId, setArea] = useState(p.areaId);
  const [note, setNote] = useState(p.note);
  const [error, setError] = useState('');
  const save = (e: FormEvent) => {
    e.preventDefault();
    api('PATCH', `/parties/${p.id}`, { size, name, phone: phone || null, areaId, note }).then(onClose, x => setError(x.message));
  };
  return (
    <Sheet title={`Edit ${p.name}`} onClose={onClose}
      footer={<>{error && <p className="error" role="alert">{error}</p>}<div className="foot-buttons"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" form="edit-party">Save</Button></div></>}>
      <form id="edit-party" className="form" onSubmit={save}>
        <SizePicker value={size} onChange={setSize} />
        <Field label="Phone"><input type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} /></Field>
        <Field label="Name"><input value={name} maxLength={60} onChange={e => setName(e.target.value)} /></Field>
        {state.areas.length > 1 && p.status === 'waiting' && (
          <Group label="Area"><Choice label="Area" value={areaId} onChange={setArea} options={[{ value: null as string | null, label: 'Any' }, ...state.areas.map(a => ({ value: a.id as string | null, label: a.name }))]} /></Group>
        )}
        <Field label="Note"><input value={note} maxLength={120} onChange={e => setNote(e.target.value)} /></Field>
      </form>
    </Sheet>
  );
}
