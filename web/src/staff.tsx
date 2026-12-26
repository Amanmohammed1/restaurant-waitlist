/** Shared state and frame for every staff screen. */
import { BarChart3, LayoutGrid, ListOrdered, Plus, QrCode, Settings2, WifiOff } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { type HostState, imageUrl } from '../../shared/types.ts';
import { api, useLive, useMedia } from './lib.ts';
import { Button, IconButton, Loading, Sheet, type ToastAction, useToast } from './ui.tsx';

interface Staff {
  state: HostState;
  /** Runs an action, shows the result with Undo, and returns the answer, or null when it failed. */
  act: (path: string, body?: object, done?: string, extra?: (result: any) => ToastAction[]) => Promise<any>;
  /** The newest state, for code that runs later, such as a tap on a message. */
  latest: () => HostState;
}
const StaffContext = createContext<Staff | null>(null);
export const useStaff = () => useContext(StaffContext)!;

export function StaffProvider({ children }: { children: ReactNode }) {
  const { data, online, error } = useLive<HostState>('/state', '/stream');
  const [, go] = useLocation();
  const toast = useToast();
  const ref = useRef<HostState>(null);
  const busy = useRef(new Set<string>());
  ref.current = data;

  useEffect(() => {
    if (error?.status === 401) go('/login', { replace: true });
  }, [error, go]);

  const act = useCallback<Staff['act']>(
    async (path, body, done, extra) => {
      if (busy.current.has(path)) return null; // a double tap
      busy.current.add(path);
      try {
        const result = await api('POST', path, body);
        if (done)
          toast({
            text: done,
            actions: [
              ...(extra?.(result) ?? []),
              ...(result?.event ? [{ label: 'Undo', run: () => void api('POST', `/undo/${result.event}`).then(() => toast({ text: 'Undone.' }), e => toast({ text: e.message, bad: true })) }] : []),
            ],
          });
        return result ?? {};
      } catch (e: any) {
        toast({ text: e.message, bad: true });
        return null;
      } finally {
        busy.current.delete(path);
      }
    },
    [toast],
  );

  if (!data) return <Loading />;
  return (
    <StaffContext value={{ state: data, act, latest: () => ref.current! }}>
      {!online && <div className="offline" role="status"><WifiOff size={16} /> No connection. You see the last known waitlist. Reconnecting…</div>}
      {children}
    </StaffContext>
  );
}

/** Top bar on every size. On phones the pages move to a bar at the bottom. */
export function Shell({ children, onAdd, className = '' }: { children: ReactNode; onAdd?: () => void; className?: string }) {
  const { state } = useStaff();
  const [path] = useLocation();
  const phone = useMedia('(max-width: 759px)');
  const [qr, setQr] = useState(false);
  const logo = imageUrl(state.outlet, 'logo');
  const pages = [
    { to: '/host', label: 'Waitlist', icon: ListOrdered, on: path === '/host' },
    ...(phone ? [{ to: '/tables', label: 'Tables', icon: LayoutGrid, on: path === '/tables' }] : []),
    { to: '/today', label: 'Today', icon: BarChart3, on: path === '/today' },
    ...(state.role === 'manager' ? [{ to: '/setup', label: 'Setup', icon: Settings2, on: path.startsWith('/setup') }] : []),
  ];
  return (
    <div className={`shell ${className}`}>
      <header className="topbar">
        {logo ? <img className="brand-logo" src={logo} alt={state.outlet.name} /> : <strong className="brand">{state.outlet.name}</strong>}
        <nav aria-label="Pages">
          {pages.map(p => (
            <Link key={p.to} href={p.to} aria-current={p.on ? 'page' : undefined}><p.icon size={21} /><span>{p.label}</span></Link>
          ))}
        </nav>
        <div className="topbar-end">
          <IconButton label="Show the QR code for guests" onClick={() => setQr(true)}><QrCode size={22} /></IconButton>
          {onAdd && <Button kind="primary" onClick={onAdd}><Plus size={19} /> Add guest</Button>}
        </div>
      </header>
      <main>{children}</main>
      {qr && <QrSheet onClose={() => setQr(false)} />}
    </div>
  );
}

export function useQr() {
  const [qr, setQr] = useState<{ url: string; svg: string } | null>(null);
  useEffect(() => void api('GET', '/qr').then(setQr, () => {}), []);
  return qr;
}

function QrSheet({ onClose }: { onClose: () => void }) {
  const qr = useQr();
  const { state } = useStaff();
  const closed = !state.outlet.open || !state.outlet.settings.selfJoin;
  return (
    <Sheet title="Scan to join the waitlist" sub={closed ? 'Guests cannot join now. Turn it on in Setup.' : 'The guest opens the camera and points it here.'} onClose={onClose}>
      {qr ? <div className="qr" dangerouslySetInnerHTML={{ __html: qr.svg }} /> : <Loading />}
      {qr && <a className="qr-link" href={qr.url} target="_blank" rel="noreferrer">{qr.url.replace(/^https?:\/\//, '')}</a>}
    </Sheet>
  );
}
