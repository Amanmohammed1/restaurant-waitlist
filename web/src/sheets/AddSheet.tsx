import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { quoteFor, rangeText, suggest } from '../../../shared/engine.ts';
import type { Party } from '../../../shared/types.ts';
import { useWhatsAppAction } from '../actions.ts';
import { api, serverNow } from '../lib.ts';
import { useStaff } from '../staff.tsx';
import { Button, Choice, Field, Group, Sheet, SizePicker } from '../ui.tsx';

export function AddSheet({ onClose }: { onClose: () => void }) {
  const { state, act } = useStaff();
  const whatsapp = useWhatsAppAction();
  const [size, setSize] = useState(2);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [areaId, setArea] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [known, setKnown] = useState<{ name: string | null; visits: number } | null>(null);

  // A guest who came before does not have to spell the name again.
  useEffect(() => {
    setKnown(null);
    if (phone.replace(/\D/g, '').length < 10) return;
    const t = setTimeout(() => api('GET', `/lookup?phone=${encodeURIComponent(phone)}`).then(k => {
      setKnown(k);
      if (k.name) setName(old => old || k.name);
    }, () => {}), 200);
    return () => clearTimeout(t);
  }, [phone]);

  const { wait, table } = useMemo(() => {
    const world = { ...state, settings: state.outlet.settings, now: serverNow() };
    const probe = { id: '?', size, areaId, status: 'waiting', orderAt: Infinity, joinedAt: Infinity, notBefore: null, passes: 0, tableIds: [] } as unknown as Party;
    const s = suggest({ ...world, parties: [...state.parties, probe] }).find(x => x.party === probe);
    return { wait: quoteFor(size, areaId, world), table: s };
  }, [state, size, areaId]);
  const label = table?.tableIds.map(id => state.tables.find(t => t.id === id)!.label).join(' + ');

  const input = { name, phone: phone || null, size, note };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const done = await act('/parties', { ...input, areaId }, `${name.trim() || 'Guest'} is on the waitlist.`, r => whatsapp({ phone: phone || null, sample: false }, r.id));
    if (done) onClose();
  };
  const seatNow = async () => {
    if (await act('/walkins', { ...input, tableIds: table!.tableIds }, `${name.trim() || 'Walk-in'} is seated at table ${label}.`)) onClose();
  };

  return (
    <Sheet title="Add guest" onClose={onClose}
      footer={<>
        <p className="foot-note">{table ? <>Table {label} is free now.</> : wait ? <>Wait: <b>{rangeText(wait)}</b></> : 'No table is large enough. You can still add them.'}</p>
        <div className="foot-buttons">
          {table && <Button onClick={seatNow}>Seat now</Button>}
          <Button kind="primary" type="submit" form="add-guest">Add to waitlist</Button>
        </div>
      </>}>
      <form id="add-guest" className="form" onSubmit={add}>
        <SizePicker value={size} onChange={setSize} />
        <Field label="Phone" hint={known?.visits ? `${known.visits + 1}${['st', 'nd', 'rd'][known.visits] ?? 'th'} visit` : undefined}>
          <div className="phone"><span>+{state.outlet.countryCode}</span><input type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={e => setPhone(e.target.value)} /></div>
        </Field>
        <Field label="Name"><input value={name} autoComplete="off" autoCapitalize="words" maxLength={60} onChange={e => setName(e.target.value)} /></Field>
        {state.areas.length > 1 && (
          <Group label="Area">
            <Choice label="Area" value={areaId} onChange={setArea} options={[{ value: null as string | null, label: 'Any' }, ...state.areas.map(a => ({ value: a.id as string | null, label: a.name }))]} />
          </Group>
        )}
        <Field label="Note"><input value={note} autoComplete="off" maxLength={120} placeholder="High chair, birthday…" onChange={e => setNote(e.target.value)} /></Field>
      </form>
    </Sheet>
  );
}
