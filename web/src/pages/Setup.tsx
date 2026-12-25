import { ChevronLeft, ChevronRight, Clock3, LayoutGrid, MessageCircle, QrCode, Store, Tablet } from 'lucide-react';
import type { ComponentType } from 'react';
import { Link, Redirect } from 'wouter';
import { useMedia } from '../lib.ts';
import { Devices } from '../setup/Devices.tsx';
import { FloorEditor } from '../setup/FloorEditor.tsx';
import { Messages } from '../setup/Messages.tsx';
import { Poster } from '../setup/Poster.tsx';
import { Restaurant } from '../setup/Restaurant.tsx';
import { Rules } from '../setup/Rules.tsx';
import { Shell, useStaff } from '../staff.tsx';

const SECTIONS: { id: string; label: string; icon: ComponentType<{ size?: number }>; page: ComponentType }[] = [
  { id: 'floor', label: 'Floor plan', icon: LayoutGrid, page: FloorEditor },
  { id: 'rules', label: 'Waitlist rules', icon: Clock3, page: Rules },
  { id: 'messages', label: 'Messages', icon: MessageCircle, page: Messages },
  { id: 'qr', label: 'Door QR code', icon: QrCode, page: Poster },
  { id: 'devices', label: 'Host tablets', icon: Tablet, page: Devices },
  { id: 'restaurant', label: 'Restaurant', icon: Store, page: Restaurant },
];

export function Setup({ section }: { section?: string }) {
  const { state } = useStaff();
  const narrow = useMedia('(max-width: 959px)');
  if (state.role !== 'manager') return <Redirect to="/host" />;
  const current = SECTIONS.find(s => s.id === section);
  if (!current && !narrow) return <Redirect to="/setup/floor" replace />;
  const Page = current?.page;
  return (
    <Shell className="shell-setup">
      <div className="setup">
        {(!narrow || !current) && (
          <nav className="setup-nav" aria-label="Setup">
            {narrow && <h1>Setup</h1>}
            {SECTIONS.map(s => (
              <Link key={s.id} href={`/setup/${s.id}`} aria-current={s.id === section ? 'page' : undefined}><s.icon size={20} /> {s.label}{narrow && <ChevronRight size={18} className="push" />}</Link>
            ))}
          </nav>
        )}
        {Page && (
          <div className={`setup-page setup-${current!.id}`}>
            {narrow && <Link href="/setup" className="back"><ChevronLeft size={20} /> Setup</Link>}
            <h1>{current!.label}</h1>
            <Page />
          </div>
        )}
      </div>
    </Shell>
  );
}
