import { useEffect, useRef, useState } from 'react';
import type { Settings } from '../../../shared/types.ts';
import { useStaff } from '../staff.tsx';
import { Stepper, Switch } from '../ui.tsx';
import { Line, useSaveOutlet } from './save.tsx';

export function Rules() {
  const { state } = useStaff();
  const save = useSaveOutlet();
  const [s, setS] = useState<Settings>(state.outlet.settings);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<Partial<Settings>>({});
  const flush = () => {
    clearTimeout(timer.current);
    if (Object.keys(pending.current).length) save({ settings: pending.current });
    pending.current = {};
  };
  useEffect(() => flush, []);
  const set = (patch: Partial<Settings>) => {
    setS(old => ({ ...old, ...patch }));
    Object.assign(pending.current, patch);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  };
  const dining = (i: number, n: number) => set({ dining: s.dining.map((d, j) => (j === i ? n : d)) as Settings['dining'] });
  return (
    <div className="lines">
      <Line title="Hold a table for" hint="How long a guest has to come to the desk."><Stepper label="Hold time" value={s.holdMinutes} min={3} max={60} unit="min" onChange={holdMinutes => set({ holdMinutes })} /></Line>
      <Line title="Extra time" hint="How often a guest can ask for more time."><Stepper label="Extra time" value={s.maxDelays} min={0} max={5} unit={s.maxDelays === 1 ? 'time' : 'times'} onChange={maxDelays => set({ maxDelays })} /></Line>
      <h2>Usual dining time</h2>
      {['1 to 2 people', '3 to 4 people', '5 to 6 people', '7 or more people'].map((t, i) => (
        <Line key={t} title={t}><Stepper label={t} value={s.dining[i]} min={10} max={300} step={5} unit="min" onChange={n => dining(i, n)} /></Line>
      ))}
      <h2>Joining with the QR code</h2>
      <Line title="Guests can join by themselves"><Switch label="Guests can join by themselves" on={s.selfJoin} onChange={selfJoin => set({ selfJoin })} /></Line>
      {s.selfJoin && <Line title="Largest party that can join" hint="Larger parties speak to the host."><Stepper label="Largest party" value={s.maxOnlineParty} min={1} max={40} onChange={maxOnlineParty => set({ maxOnlineParty })} /></Line>}
    </div>
  );
}
