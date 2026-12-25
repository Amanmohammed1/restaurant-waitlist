import { ChevronLeft, ChevronRight, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Party } from '../../../shared/types.ts';
import { api, clock, minutes } from '../lib.ts';
import { Shell, useStaff } from '../staff.tsx';
import { IconButton, Loading } from '../ui.tsx';

interface Day { guests: number; parties: number; averageWait: number | null; lost: number; onTime: number | null; list: Party[] }
const OUTCOME: Partial<Record<Party['status'], string>> = { left: 'Left', noshow: 'No-show' };

export function Today() {
  const { state, act } = useStaff();
  const [back, setBack] = useState(0);
  const [day, setDay] = useState<Day | null>(null);
  useEffect(() => void api<Day>('GET', `/day?back=${back}`).then(setDay, () => {}), [back, state]);
  const { timezone } = state.outlet;
  const title = back === 0 ? 'Today' : back === 1 ? 'Yesterday' : new Date(state.now - back * 86_400_000).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: timezone });

  return (
    <Shell>
      <div className="page">
        <header className="page-head">
          <h1>{title}</h1>
          <IconButton label="Day before" onClick={() => setBack(back + 1)}><ChevronLeft size={22} /></IconButton>
          <IconButton label="Day after" disabled={back === 0} onClick={() => setBack(back - 1)}><ChevronRight size={22} /></IconButton>
        </header>
        {!day ? <Loading /> : (
          <>
            <dl className="stats">
              <div><dt>Guests seated</dt><dd>{day.guests}</dd></div>
              <div><dt>Average wait</dt><dd>{day.averageWait ?? '–'}{day.averageWait !== null && <small> min</small>}</dd></div>
              <div><dt>Seated on time</dt><dd>{day.onTime ?? '–'}{day.onTime !== null && <small>%</small>}</dd></div>
              <div><dt>Left or no-show</dt><dd>{day.lost}<small> of {day.parties + day.lost}</small></dd></div>
            </dl>
            {day.list.length ? (
              <table className="history">
                <thead><tr><th>Joined</th><th>Guest</th><th className="n">People</th><th className="n">Waited</th><th>Table</th><th /></tr></thead>
                <tbody>
                  {day.list.map(p => (
                    <tr key={p.id}>
                      <td>{clock(p.joinedAt, timezone)}</td>
                      <td><b>{p.name}</b><span className="on-phone">, {p.size}</span></td>
                      <td className="n">{p.size}</td>
                      <td className="n">{p.source === 'walkin' ? '–' : `${minutes((p.seatedAt ?? p.endedAt ?? p.joinedAt) - p.joinedAt)} min`}</td>
                      <td>{OUTCOME[p.status] ? <span className="hot">{OUTCOME[p.status]}</span> : p.tableLabel}</td>
                      <td>{back === 0 && OUTCOME[p.status] && <IconButton label={`Put ${p.name} back on the waitlist`} onClick={() => act(`/parties/${p.id}/put-back`, {}, `${p.name} is back on the waitlist.`)}><Undo2 size={18} /></IconButton>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty"><p>No parties on this day.</p></div>}
          </>
        )}
      </div>
    </Shell>
  );
}
