/** The two pages a guest sees on their own phone: join, and the live place in the queue. */
import { BellRing, Check } from 'lucide-react';
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { rangeText } from '../../../shared/engine.ts';
import type { GuestView, JoinInfo } from '../../../shared/types.ts';
import { api, clock, onColor, people, useLive, useNow, useStayAwake } from '../lib.ts';
import { Button, Choice, Field, Group, Loading, Sheet, SizePicker, Switch, useToast } from '../ui.tsx';

const remembered = (slug: string) => `waitlist:${slug}`;

function Frame({ name, color, full, children }: { name: string; color: string; full?: boolean; children: ReactNode }) {
  useEffect(() => {
    document.title = name;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', color);
  }, [name, color]);
  return (
    <div className={`guest ${full ? 'guest-full' : ''}`} style={{ '--brand': color, '--on-brand': onColor(color) } as CSSProperties}>
      <header><strong>{name}</strong></header>
      <main>{children}</main>
    </div>
  );
}

function Problem({ title, text }: { title: string; text: string }) {
  return <div className="guest"><main><h1>{title}</h1><p>{text}</p></main></div>;
}

export function Join({ slug }: { slug: string }) {
  const [, go] = useLocation();
  const [info, setInfo] = useState<JoinInfo | null>(null);
  const [problem, setProblem] = useState('');
  const [size, setSize] = useState(2);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [areaId, setArea] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stopped = false;
    const load = () => api<JoinInfo>('GET', `/q/${slug}`).then(i => !stopped && setInfo(i), e => !stopped && setProblem(e.message));
    // A guest who scans the code again goes back to the place they already have.
    const token = localStorage.getItem(remembered(slug));
    (token ? api<GuestView>('GET', `/q/${slug}/${token}`) : Promise.reject())
      .then(v => (['waiting', 'notified'].includes(v.party.status) ? go(`/q/${slug}/${token}`, { replace: true }) : load()), load);
    const timer = setInterval(() => document.visibilityState === 'visible' && api<JoinInfo>('GET', `/q/${slug}`).then(i => !stopped && setInfo(i), () => {}), 30_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [slug, go]);

  if (!info) return problem ? <Problem title="This page does not work" text={problem} /> : <Loading />;
  if (!info.open) return <Frame name={info.name} color={info.color}><h1>The online waitlist is closed</h1><p>Please speak to the host at the front desk.</p></Frame>;

  const wait = info.waits[size];
  const join = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { token } = await api('POST', `/q/${slug}/join`, { size, name, phone, areaId });
      localStorage.setItem(remembered(slug), token);
      go(`/q/${slug}/${token}`, { replace: true });
    } catch (x: any) {
      setError(x.message);
      setBusy(false);
    }
  };
  return (
    <Frame name={info.name} color={info.color}>
      <form className="form" onSubmit={join}>
        <div className="g-now"><span>Wait now for {people(size)}</span><b>{wait ? rangeText(wait) : 'The host will tell you'}</b></div>
        <SizePicker value={size} onChange={setSize} max={info.maxParty} />
        <Field label="Name"><input required autoComplete="given-name" autoCapitalize="words" maxLength={60} value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="WhatsApp number" hint="We use your number only for this waitlist.">
          <div className="phone"><span>+{info.countryCode}</span><input required type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={e => setPhone(e.target.value)} /></div>
        </Field>
        {info.areas.length > 1 && (
          <Group label="Where would you like to sit?">
            <Choice label="Where would you like to sit?" value={areaId} onChange={setArea} options={[{ value: null as string | null, label: 'Anywhere' }, ...info.areas.map(a => ({ value: a.id as string | null, label: a.name }))]} />
          </Group>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <Button kind="primary" wide type="submit" disabled={busy}>{busy ? 'Joining…' : 'Join the waitlist'}</Button>
      </form>
    </Frame>
  );
}

export function Place({ slug, token }: { slug: string; token: string }) {
  const path = `/q/${slug}/${token}`;
  const { data: v, online, error } = useLive<GuestView>(path);
  const [, go] = useLocation();
  const [open, setOpen] = useState<'more' | 'leave' | null>(null);
  const [ring, setRing] = useState(false);
  const toast = useToast();
  const now = useNow();
  const status = v?.party.status;
  const waiting = status === 'waiting' || status === 'notified';
  const bell = useBell(ring && status === 'notified' && !v?.party.onWay);
  useStayAwake(ring && waiting);

  useEffect(() => {
    if (status === 'waiting' || status === 'notified') localStorage.setItem(remembered(slug), token);
    else if (status) localStorage.removeItem(remembered(slug));
    setOpen(null); // the page changed, so an open sheet no longer fits
  }, [status, slug, token]);

  if (error) return <Problem title="This link has ended" text="Scan the code at the door to join the waitlist again." />;
  if (!v) return <Loading />;
  const { party: p, outlet } = v;
  const act = (action: string, body = {}) => {
    setOpen(null);
    api('POST', `${path}/${action}`, body).catch(e => toast({ text: e.message, bad: true }));
  };
  const again = <Button kind="primary" wide onClick={() => go(`/q/${slug}`)}>Join the waitlist again</Button>;
  const left = (p.holdUntil ?? 0) - now;

  return (
    <Frame name={outlet.name} color={outlet.color} full={status === 'notified'}>
      {!online && <p className="g-offline" role="status">No connection. Reconnecting…</p>}

      {status === 'waiting' && (
        <>
          <section className="g-hero" aria-live="polite">
            {p.notBefore ? (
              <>
                <span>{p.comingBack ? 'We expect you at' : 'We wait for you until'}</span>
                <strong className="g-time">{clock(p.notBefore)}</strong>
                <p>{p.comingBack ? 'We look for your table around this time.' : 'You keep your place.'}</p>
              </>
            ) : v.ahead === 0 ? (
              <><strong className="g-next">You are next</strong><p>Please stay close to the front desk.</p></>
            ) : (
              <><strong>{v.ahead}</strong><span>{v.ahead === 1 ? 'party ahead of you' : 'parties ahead of you'}</span></>
            )}
          </section>
          <dl className="g-facts">
            {!p.notBefore && <div><dt>Expected wait</dt><dd>{v.wait ? rangeText(v.wait) : 'Ask the host'}</dd></div>}
            <div><dt>{p.name}</dt><dd>{people(p.size)}</dd></div>
            <div><dt>Joined</dt><dd>{clock(p.joinedAt)}</dd></div>
          </dl>
          {!p.notBefore && (
            <div className="g-ring">
              <BellRing size={22} />
              <div><b>Ring this phone when ready</b><p className="sub">Keep this page open.</p></div>
              <Switch label="Ring this phone when ready" on={ring} onChange={on => { setRing(on); if (on) bell(); }} />
            </div>
          )}
          <div className="g-actions">
            {p.notBefore ? <Button kind="primary" wide onClick={() => act('ready')}>I am ready now</Button>
              : <Button wide onClick={() => setOpen('more')}>I need more time</Button>}
            <Button kind="plain" wide onClick={() => setOpen('leave')}>Leave the waitlist</Button>
          </div>
        </>
      )}

      {status === 'notified' && (
        <>
          <section className="g-hero" aria-live="assertive">
            <span>Your table is ready</span>
            <strong>{p.tableLabel}</strong>
            <p>{left > 0 ? <>Please come to the front desk. We hold it for <b>{left > 60_000 ? `${Math.ceil(left / 60_000)} more minutes` : `${Math.ceil(left / 1000)} more seconds`}</b>.</> : 'Please come to the front desk now.'}</p>
          </section>
          <div className="g-actions">
            {p.onWay ? <p className="g-ok"><Check size={22} /> The host knows you are on the way.</p>
              : <Button kind="primary" wide onClick={() => act('on-my-way')}>I'm on my way</Button>}
            {!p.onWay && <Button wide onClick={() => setOpen('more')}>I need more time</Button>}
            <Button kind="plain" wide onClick={() => setOpen('leave')}>Leave the waitlist</Button>
          </div>
        </>
      )}

      {status === 'seated' && <section className="g-hero"><span>You are at table</span><strong>{p.tableLabel}</strong><p>Enjoy your meal.</p></section>}
      {status === 'done' && <section className="g-hero"><strong className="g-next">Thank you</strong><p>See you again at {outlet.name}.</p></section>}
      {status === 'left' && <><section className="g-hero"><strong className="g-next">You left the waitlist</strong></section>{again}</>}
      {status === 'noshow' && <><section className="g-hero"><strong className="g-next">We gave your table to the next party</strong><p>Still here? Speak to the host or join again.</p></section>{again}</>}

      {open === 'more' && <MoreTime delaysLeft={v.delaysLeft} onClose={() => setOpen(null)} act={act} />}
      {open === 'leave' && (
        <Sheet title="Leave the waitlist?" sub="You lose your place." onClose={() => setOpen(null)}>
          <div className="split"><Button onClick={() => setOpen(null)}>Stay</Button><Button kind="danger" onClick={() => act('leave')}>Leave</Button></div>
        </Sheet>
      )}
    </Frame>
  );
}

function MoreTime({ delaysLeft, onClose, act }: { delaysLeft: number; onClose: () => void; act: (action: string, body: object) => void }) {
  const [times] = useState(() => {
    const half = 30 * 60_000;
    const first = Math.ceil((Date.now() + 40 * 60_000) / half) * half;
    return Array.from({ length: 8 }, (_, i) => first + i * half);
  });
  const [at, setAt] = useState(times[0]);
  return (
    <Sheet title="I need more time" onClose={onClose}>
      <div className="stack">
        {delaysLeft > 0 ? (
          <Group label="Keep my place, but call me in">
            <div className="split">{[10, 20, 30].map(m => <Button key={m} onClick={() => act('more', { minutes: m })}>{m} min</Button>)}</div>
          </Group>
        ) : <p>You have used all your extra time.</p>}
        <Group label="Come back later today">
          <div className="split">
            <select aria-label="Time" value={at} onChange={e => setAt(+e.target.value)}>{times.map(t => <option key={t} value={t}>{clock(t)}</option>)}</select>
            <Button kind="primary" onClick={() => act('later', { at })}>Set this time</Button>
          </div>
        </Group>
      </div>
    </Sheet>
  );
}

/** Rings while `on`. Browsers allow sound only after a tap, so the returned function plays it once from the switch. */
function useBell(on: boolean) {
  const audio = useRef<AudioContext>(null);
  const play = () => {
    const ctx = (audio.current ??= new AudioContext());
    ctx.resume();
    [880, 1174.7, 1568].forEach((hz, i) => {
      const [osc, gain] = [ctx.createOscillator(), ctx.createGain()];
      const t = ctx.currentTime + i * 0.18;
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.75);
    });
  };
  useEffect(() => {
    if (!on) return;
    const ring = () => {
      play();
      navigator.vibrate?.([300, 120, 300]);
    };
    ring();
    const t = setInterval(ring, 2500);
    const end = setTimeout(() => clearInterval(t), 60_000);
    return () => {
      clearInterval(t);
      clearTimeout(end);
      navigator.vibrate?.(0);
    };
  }, [on]);
  return play;
}
