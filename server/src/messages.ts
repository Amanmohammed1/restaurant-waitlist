/** Writes guest messages. Automatic ones wait in the `messages` table until the sender picks them up. */
import { rangeText } from '../../shared/engine.ts';
import type { MessageKind, Outlet, Party } from '../../shared/types.ts';
import { config } from './config.ts';
import type { Tx } from './db.ts';

let seenOrigin = '';
/** Remembers the address staff use, for installs that do not set PUBLIC_URL. */
export const rememberOrigin = (origin: string) => void (seenOrigin = origin);
export const publicUrl = () => config.publicUrl ?? seenOrigin;
export const guestLink = (outlet: Outlet, p: Party) => `${publicUrl()}/q/${outlet.slug}/${p.token}`;

/** Without WhatsApp Business the host sends each message by hand, so only the two that matter are offered. */
const MANUAL: MessageKind[] = ['joined', 'ready'];

export async function say(tx: Tx, outlet: Outlet, p: Party, kind: MessageKind) {
  const { on, text } = outlet.settings.messages[kind];
  await tx.query(`delete from messages where party_id = $1 and status in ('todo', 'queued')`, [p.id]);
  if (!on || !p.phone || p.sample) return;
  if (outlet.whatsapp === 'manual' && !MANUAL.includes(kind)) return;
  const params: Record<string, string> = {
    name: p.name,
    restaurant: outlet.name,
    size: p.size === 1 ? '1 person' : `${p.size} people`,
    wait: rangeText(p.quoteLow === null ? null : [p.quoteLow, p.quoteHigh!]),
    table: p.tableLabel,
    minutes: String(outlet.settings.holdMinutes),
    link: guestLink(outlet, p),
  };
  const body = text.replace(/\{(\w+)\}/g, (all, key) => params[key] ?? all);
  await tx.query(
    `insert into messages (outlet_id, party_id, kind, body, params, status) values ($1, $2, $3, $4, $5, $6)`,
    [outlet.id, p.id, kind, body, JSON.stringify({ ...params, path: `${outlet.slug}/${p.token}`, token: p.token }), outlet.whatsapp === 'cloud' ? 'queued' : 'todo'],
  );
}

/** A free-text answer. WhatsApp allows it because the guest wrote to us first. */
export const answer = (tx: Tx, outlet: Outlet, p: Party, body: string) =>
  tx.query(`insert into messages (outlet_id, party_id, kind, body, status) values ($1, $2, 'reply', $3, 'queued')`, [outlet.id, p.id, body]);
