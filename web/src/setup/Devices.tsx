import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, minutes, serverNow } from '../lib.ts';
import { Button, IconButton, useToast } from '../ui.tsx';

interface Device { id: string; name: string; lastSeen: number }
const ago = (t: number) => {
  const m = minutes(serverNow() - t);
  return m < 10 ? 'Used just now' : m < 60 ? `Used ${m} min ago` : m < 1440 ? `Used ${Math.floor(m / 60)} h ago` : `Used ${Math.floor(m / 1440)} days ago`;
};

export function Devices() {
  const [list, setList] = useState<Device[]>([]);
  const [code, setCode] = useState('');
  const toast = useToast();
  const load = () => api<Device[]>('GET', '/devices').then(setList, () => {});
  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);
  const count = list.length;
  useEffect(() => setCode(''), [count]);
  return (
    <div className="narrow">
      <p className="sub">A host tablet can run the waitlist, but it cannot change the setup.</p>
      {list.length > 0 && (
        <ul className="devices">
          {list.map(d => (
            <li key={d.id}><div><b>{d.name || 'Tablet'}</b><p className="sub">{ago(d.lastSeen)}</p></div>
              <IconButton label={`Remove ${d.name || 'tablet'}`} onClick={() => api('DELETE', `/devices/${d.id}`).then(load, e => toast({ text: e.message, bad: true }))}><Trash2 size={19} /></IconButton></li>
          ))}
        </ul>
      )}
      {code ? (
        <div className="code"><p>On the tablet, open <b>{location.host}/pair</b> and enter this code. It works for 10 minutes.</p><output>{code.slice(0, 3)} {code.slice(3)}</output></div>
      ) : <Button kind="primary" onClick={() => api('POST', '/devices/code').then(r => setCode(r.code), e => toast({ text: e.message, bad: true }))}>Add a tablet</Button>}
    </div>
  );
}
