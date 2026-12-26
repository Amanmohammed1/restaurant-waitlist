import { Copy, Printer } from 'lucide-react';
import { imageUrl } from '../../../shared/types.ts';
import { copy, onColor } from '../lib.ts';
import { useQr, useStaff } from '../staff.tsx';
import { Button, Loading, useToast } from '../ui.tsx';

export function Poster() {
  const { state } = useStaff();
  const qr = useQr();
  const toast = useToast();
  if (!qr) return <Loading />;
  const { color } = state.outlet.settings;
  const logo = imageUrl(state.outlet, 'logo');
  return (
    <div className="poster-page">
      <div className="poster" style={{ background: color, color: onColor(color) }}>
        <div>
          {logo ? <img src={logo} alt={state.outlet.name} /> : <strong>{state.outlet.name}</strong>}
          <p>Scan to join<br />the waitlist</p>
          <div className="qr" dangerouslySetInnerHTML={{ __html: qr.svg }} />
          <span>We tell you when your table is ready.</span>
        </div>
      </div>
      <div className="poster-side">
        <p>Print this on A4 or A5 paper and put it at the door.</p>
        <Button kind="primary" onClick={() => print()}><Printer size={18} /> Print</Button>
        <Button onClick={() => copy(qr.url).then(() => toast({ text: 'Link copied.' }), () => toast({ text: qr.url }))}><Copy size={18} /> Copy link</Button>
        <a className="qr-link" href={qr.url} target="_blank" rel="noreferrer">{qr.url.replace(/^https?:\/\//, '')}</a>
      </div>
    </div>
  );
}
