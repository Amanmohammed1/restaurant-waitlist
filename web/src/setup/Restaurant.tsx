import { type FormEvent, useState } from 'react';
import { useLocation } from 'wouter';
import { api } from '../lib.ts';
import { useStaff } from '../staff.tsx';
import { Button, Field, Group, Sheet, Switch, useToast } from '../ui.tsx';
import { Line, useSaveOutlet } from './save.tsx';

const COLORS = ['#1f5135', '#0f4c5c', '#1d3a8a', '#5b2a6e', '#8c1d2f', '#b3401a', '#7a4a12', '#22262b'];
const ZONES = [...new Set(['Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', Intl.DateTimeFormat().resolvedOptions().timeZone])];

export function Restaurant() {
  const { state } = useStaff();
  const { outlet } = state;
  const save = useSaveOutlet();
  const toast = useToast();
  const [, go] = useLocation();
  const [name, setName] = useState(outlet.name);
  const [code, setCode] = useState(outlet.countryCode);
  const [password, setPassword] = useState(false);
  const custom = !COLORS.includes(outlet.settings.color);
  return (
    <div className="narrow form">
      <Line title="Waitlist is open" hint="Turn it off to stop guests from joining with the QR code."><Switch label="Waitlist is open" on={outlet.open} onChange={open => save({ open })} /></Line>
      <Field label="Restaurant name"><input value={name} maxLength={60} onChange={e => setName(e.target.value)} onBlur={() => (name.trim() ? name !== outlet.name && save({ name }) : setName(outlet.name))} /></Field>
      <Group label="Colour on guest pages">
        <div className="swatches">
          {COLORS.map(c => <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={c === outlet.settings.color} style={{ background: c }} onClick={() => save({ settings: { color: c } })} />)}
          <label className="swatch-own" title="Your own colour" aria-label="Your own colour" data-on={custom} style={custom ? { background: outlet.settings.color } : undefined}>
            <input type="color" value={outlet.settings.color} onChange={e => save({ settings: { color: e.target.value } })} />
          </label>
        </div>
      </Group>
      <div className="split">
        <Field label="Time zone"><select value={outlet.timezone} onChange={e => save({ timezone: e.target.value })}>{[...new Set([outlet.timezone, ...ZONES])].map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select></Field>
        <Field label="Phone country code"><div className="phone"><span>+</span><input inputMode="numeric" value={code} maxLength={4} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} onBlur={() => (code ? code !== outlet.countryCode && save({ countryCode: code }) : setCode(outlet.countryCode))} /></div></Field>
      </div>
      <div className="sheet-end">
        {outlet.isDemo && <Button onClick={() => api('POST', '/demo/reset').then(() => toast({ text: 'The demo is back at the start.' }), e => toast({ text: e.message, bad: true }))}>Start the demo again</Button>}
        {!outlet.isDemo && <Button kind="plain" onClick={() => setPassword(true)}>Change password</Button>}
        <Button kind="plain" onClick={() => api('POST', '/logout').finally(() => go('/'))}>Sign out</Button>
      </div>
      {password && <Password onClose={() => setPassword(false)} />}
    </div>
  );
}

function Password({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState('');
  const save = (e: FormEvent) => {
    e.preventDefault();
    api('POST', '/password', { current, next }).then(() => { toast({ text: 'The password is changed.' }); onClose(); }, x => setError(x.message));
  };
  return (
    <Sheet title="Change password" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <Field label="Current password"><input required type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} /></Field>
        <Field label="New password" hint="At least 8 characters."><input required minLength={8} type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} /></Field>
        {error && <p className="error" role="alert">{error}</p>}
        <Button kind="primary" wide type="submit">Save</Button>
      </form>
    </Sheet>
  );
}
