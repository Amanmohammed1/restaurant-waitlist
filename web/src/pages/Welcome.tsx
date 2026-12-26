/** The pages before sign-in. */
import { ArrowLeft } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { buildFloor, footprint, shapeFor } from '../../../shared/layout.ts';
import type { Area, Table } from '../../../shared/types.ts';
import { FloorPlan, TableShape } from '../floor.tsx';
import { api, APP_NAME, newId } from '../lib.ts';
import { Button, Field, Loading, Stepper } from '../ui.tsx';

interface Config { signup: boolean; demo: boolean; signedIn: boolean }
function useConfig() {
  const [config, set] = useState<Config>({ signup: true, demo: true, signedIn: false });
  useEffect(() => void api<Config>('GET', '/config').then(set, () => {}), []);
  return config;
}

/** Sends a form once and shows what went wrong. */
function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [, go] = useLocation();
  const send = (path: string, body: object, to: string) => {
    setBusy(true);
    setError('');
    api('POST', path, body).then(() => go(to), e => (setError(e.message), setBusy(false)));
  };
  return { busy, error: error && <p className="error" role="alert">{error}</p>, send };
}

const PICTURE = (() => {
  const areas: Area[] = [{ id: 'a', name: 'Main hall', cols: 11, rows: 7 }];
  const t = (label: string, seats: number, x: number, y: number): Table => ({ id: label, areaId: 'a', label, seats, minParty: 1, shape: shapeFor(seats), x, y, rotated: false, joins: [] });
  const tables = [t('1', 2, 0, 0), t('2', 2, 3, 0), t('3', 6, 6, 0), t('4', 4, 0, 4), t('5', 4, 4, 4), t('6', 4, 8, 4)];
  const looks: Record<string, [string, number, string?]> = { 1: ['seated', 2], 2: ['free', 0], 3: ['seated', 5], 4: ['notified', 0, '8:40'], 5: ['seated', 4], 6: ['free', 0] };
  return { areas, tables, looks };
})();

export function Welcome() {
  const config = useConfig();
  const { busy, error, send } = useSend();
  const [, go] = useLocation();
  return (
    <div className="welcome">
      <header><strong className="logo"><img src="/icon.svg" alt="" width="30" height="30" /> {APP_NAME}</strong><Link href={config.signedIn ? '/host' : '/login'}>{config.signedIn ? 'Open my waitlist' : 'Sign in'}</Link></header>
      <main>
        <div className="welcome-text">
          <h1>Your waitlist and your tables on one screen</h1>
          <p>Guests join with a QR code and see their place live. When a table is free, one tap tells the right guest.</p>
          <div className="welcome-buttons">
            {config.demo && <Button kind="primary" disabled={busy} onClick={() => send('/demo', {}, '/host')}>{busy ? 'Opening…' : 'Try the demo'}</Button>}
            {config.signup && <Button onClick={() => go('/start')}>Set up your restaurant</Button>}
          </div>
          {error}
        </div>
        <div className="welcome-picture" aria-hidden="true">
          <FloorPlan areas={PICTURE.areas} tables={PICTURE.tables} max={52} min={20}
            look={t => ({ className: PICTURE.looks[t.id][0], filled: PICTURE.looks[t.id][1], label: '', content: <><b>{t.label}</b>{PICTURE.looks[t.id][2] && <span>{PICTURE.looks[t.id][2]}</span>}</> })} />
        </div>
      </main>
    </div>
  );
}

/** A link that opens a demo with a restaurant's own name and colour: /demo?name=Pista House&color=1f5135 */
export function Demo() {
  const { error, send } = useSend();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = new URLSearchParams(location.search);
    const color = `#${(q.get('color') ?? '').replace('#', '')}`;
    send('/demo', { ...(q.get('name')?.trim() && { name: q.get('name')!.trim().slice(0, 60) }), ...(/^#[0-9a-f]{6}$/i.test(color) && { color }) }, '/host');
  }, []);
  return error ? <Small title="The demo did not open">{error}</Small> : <Loading />;
}

function Small({ title, children, back = '/' }: { title: string; children: ReactNode; back?: string }) {
  return (
    <div className="small-page">
      <Link href={back} className="back"><ArrowLeft size={19} /> Back</Link>
      <h1>{title}</h1>
      {children}
    </div>
  );
}

export function Login() {
  const { busy, error, send } = useSend();
  const config = useConfig();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return (
    <Small title="Sign in">
      <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); send('/login', { email, password }, '/host'); }}>
        <Field label="Email"><input required type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input required type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
        {error}
        <Button kind="primary" wide type="submit" disabled={busy}>Sign in</Button>
      </form>
      <p className="small-links"><Link href="/pair">Use this device as a host tablet</Link>{config.signup && <Link href="/start">Set up a new restaurant</Link>}</p>
    </Small>
  );
}

export function Pair() {
  const { busy, error, send } = useSend();
  const [code, setCode] = useState('');
  return (
    <Small title="Host tablet" back="/login">
      <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); send('/pair', { code }, '/host'); }}>
        <Field label="Code" hint="The manager finds it in Setup, Host tablets.">
          <input required className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
        </Field>
        {error}
        <Button kind="primary" wide type="submit" disabled={busy || code.length < 6}>Connect</Button>
      </form>
    </Small>
  );
}

const SIZES = [2, 4, 6, 8];
export function Start() {
  const { busy, error, send } = useSend();
  const [step, setStep] = useState(1);
  const [restaurant, setRestaurant] = useState('');
  const [tables, setTables] = useState<Record<number, number>>({ 2: 4, 4: 6, 6: 2, 8: 0 });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const floor = useMemo(() => buildFloor(tables, newId), [tables]);
  const seats = SIZES.reduce((n, s) => n + s * tables[s], 0);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step === 1) return setStep(2);
    send('/signup', { restaurant, email, password, tables, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, '/setup/floor');
  };
  return (
    <div className="start">
      <div className="small-page">
        {step === 1 ? <Link href="/" className="back"><ArrowLeft size={19} /> Back</Link> : <button type="button" className="back" onClick={() => setStep(1)}><ArrowLeft size={19} /> Back</button>}
        <h1>{step === 1 ? 'Set up your restaurant' : 'Your sign-in'}</h1>
        <form className="form" onSubmit={submit}>
          {step === 1 ? (
            <>
              <Field label="Restaurant name"><input required maxLength={60} value={restaurant} onChange={e => setRestaurant(e.target.value)} /></Field>
              <div className="field"><span className="field-label">How many tables do you have?</span>
                <div className="counts">
                  {SIZES.map(s => {
                    const t = { seats: s, shape: shapeFor(s), rotated: false };
                    const f = footprint(t);
                    return (
                      <div key={s}>
                        <span className="count-pic"><span className="table free" style={{ position: 'relative', width: f.w * 13, height: f.h * 13 }}><TableShape table={t} unit={13} /></span></span>
                        <span>{s} seats</span>
                        <Stepper label={`Tables with ${s} seats`} value={tables[s]} min={0} max={40} onChange={n => setTables({ ...tables, [s]: n })} />
                      </div>
                    );
                  })}
                </div>
                <span className="hint">You can change sizes and draw the layout later.</span>
              </div>
            </>
          ) : (
            <>
              <Field label="Email"><input required autoFocus type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></Field>
              <Field label="Password" hint="At least 8 characters."><input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
              {error}
            </>
          )}
          <Button kind="primary" wide type="submit" disabled={busy || !floor.tables.length}>{step === 1 ? 'Next' : busy ? 'Setting up…' : 'Create my waitlist'}</Button>
        </form>
      </div>
      <div className="start-picture" aria-hidden="true">
        <p>{restaurant || 'Your restaurant'}<span>{floor.tables.length} tables, {seats} seats</span></p>
        {floor.tables.length > 0 && <FloorPlan areas={floor.areas} tables={floor.tables} max={44} min={16} look={() => ({ className: 'free', label: '' })} />}
      </div>
    </div>
  );
}
