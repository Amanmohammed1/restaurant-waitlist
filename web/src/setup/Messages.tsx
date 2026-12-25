import { useState } from 'react';
import type { MessageKind } from '../../../shared/types.ts';
import { api } from '../lib.ts';
import { useStaff } from '../staff.tsx';
import { Button, Choice, Field, Switch, useToast } from '../ui.tsx';
import { useSaveOutlet } from './save.tsx';

const TITLES: Record<MessageKind, string> = {
  joined: 'Guest joins the waitlist', ready: 'Table is ready', nearly: 'Nearly their turn', reminder: 'Hold time is nearly over',
};
const ORDER: MessageKind[] = ['joined', 'ready', 'nearly', 'reminder'];
const SAMPLE: Record<string, string> = { name: 'Asha', size: '4 people', wait: '20 to 30 min', table: '12', minutes: '10', link: '' };

export function Messages() {
  const { state } = useStaff();
  const cloud = state.outlet.whatsapp === 'cloud';
  const [connect, setConnect] = useState(cloud);
  const toast = useToast();
  const manual = () => {
    setConnect(false);
    if (cloud) api('DELETE', '/whatsapp').then(() => toast({ text: 'Automatic messages are off.' }), e => toast({ text: e.message, bad: true }));
  };
  return (
    <div className="narrow form">
      <Choice label="How messages are sent" value={connect ? 'cloud' : 'manual'} onChange={v => (v === 'cloud' ? setConnect(true) : manual())}
        options={[{ value: 'manual', label: 'Host taps to send' }, { value: 'cloud', label: 'Automatic' }]} />
      {!connect ? (
        <p className="sub">The message is already written. The host taps the chat button, and WhatsApp opens on this device with your own number. It needs no setup.</p>
      ) : cloud ? (
        <p className="connected"><b>Connected to WhatsApp Business.</b> Messages go out by themselves. The wording comes from your approved templates at Meta.</p>
      ) : <Connect />}
      {!connect && ORDER.filter(k => k === 'joined' || k === 'ready').map(k => <Editor key={k} kind={k} />)}
      {connect && cloud && <div className="lines">{ORDER.map(k => <Toggle key={k} kind={k} />)}</div>}
    </div>
  );
}

function Toggle({ kind }: { kind: MessageKind }) {
  const { state } = useStaff();
  const save = useSaveOutlet();
  const m = state.outlet.settings.messages[kind];
  return <div className="line"><b>{TITLES[kind]}</b><Switch label={TITLES[kind]} on={m.on} onChange={on => save({ settings: { messages: { ...state.outlet.settings.messages, [kind]: { ...m, on } } } })} /></div>;
}

function Editor({ kind }: { kind: MessageKind }) {
  const { state } = useStaff();
  const save = useSaveOutlet();
  const m = state.outlet.settings.messages[kind];
  const [text, setText] = useState(m.text);
  const put = (next: { on: boolean; text: string }) => save({ settings: { messages: { ...state.outlet.settings.messages, [kind]: next } } });
  const preview = text.replace(/\{(\w+)\}/g, (all, k) => (k === 'link' ? `${location.host}/q/…` : k === 'restaurant' ? state.outlet.name : SAMPLE[k] ?? all));
  return (
    <section className="message">
      <header><h2>{TITLES[kind]}</h2><Switch label={TITLES[kind]} on={m.on} onChange={on => put({ on, text })} /></header>
      {m.on && (
        <>
          <textarea aria-label={TITLES[kind]} rows={3} maxLength={500} value={text} onChange={e => setText(e.target.value)} onBlur={() => (text.trim() ? text !== m.text && put({ on: m.on, text }) : setText(m.text))} />
          <p className="bubble">{preview}</p>
        </>
      )}
    </section>
  );
}

function Connect() {
  const [phoneId, setPhoneId] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { state } = useStaff();
  const toast = useToast();
  if (state.outlet.isDemo) return <p className="sub">Automatic messages need a WhatsApp Business account from Meta. A demo restaurant cannot connect one. Set up your own restaurant to use this.</p>;
  return (
    <form className="form" onSubmit={e => {
      e.preventDefault();
      setBusy(true);
      setError('');
      api('PUT', '/whatsapp', { phoneId: phoneId.trim(), token: token.trim(), language: 'en' })
        .then(r => toast({ text: `Connected to ${r.name}, ${r.number}.` }), x => setError(x.message))
        .finally(() => setBusy(false));
    }}>
      <p className="sub">Messages go out by themselves, and guests can answer with buttons. You need a WhatsApp Business account at Meta with four approved templates.</p>
      <Field label="Phone number ID"><input required inputMode="numeric" value={phoneId} onChange={e => setPhoneId(e.target.value)} /></Field>
      <Field label="Access token"><input required type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} /></Field>
      {error && <p className="error" role="alert">{error}</p>}
      <div><Button kind="primary" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Connect'}</Button></div>
    </form>
  );
}
