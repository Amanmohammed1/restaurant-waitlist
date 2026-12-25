/** WhatsApp Cloud API: sends queued messages and reads replies and delivery updates. */
import { config } from './config.ts';
import { decrypt } from './crypto.ts';
import type { Db, Row } from './db.ts';
import { AppError } from './errors.ts';
import { answer } from './messages.ts';
import { loadOutlet, toParty } from './store.ts';
import * as waitlist from './waitlist.ts';

/** The approved template for each message, its text fields in order, and its reply buttons. See docs/whatsapp.md. */
export const TEMPLATES: Record<string, { name: string; fields: string[]; buttons: string[]; link: boolean }> = {
  joined: { name: 'waitlist_joined', fields: ['name', 'restaurant', 'size', 'wait'], buttons: ['cancel'], link: true },
  nearly: { name: 'waitlist_nearly', fields: ['name', 'restaurant'], buttons: ['omw', 'more'], link: false },
  ready: { name: 'waitlist_ready', fields: ['name', 'table', 'restaurant', 'minutes'], buttons: ['omw', 'more', 'cancel'], link: true },
  reminder: { name: 'waitlist_reminder', fields: ['name'], buttons: ['omw', 'more'], link: false },
};
const MAX_ATTEMPTS = 4;

async function graph(path: string, token: string, body?: unknown) {
  const res = await fetch(`${config.whatsapp.baseUrl}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error?.message ?? `WhatsApp answered ${res.status}`), { retry: res.status >= 500 || res.status === 429 });
  return json;
}

export async function checkConnection(phoneId: string, token: string): Promise<{ number: string; name: string }> {
  try {
    const r = await graph(`${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name`, token);
    return { number: r.display_phone_number, name: r.verified_name };
  } catch (e: any) {
    throw new AppError(400, `WhatsApp did not accept these details: ${e.message}`);
  }
}

export function payload(m: Row) {
  const base = { messaging_product: 'whatsapp', to: m.phone };
  if (m.kind === 'reply') return { ...base, type: 'text', text: { body: m.body } };
  const t = TEMPLATES[m.kind];
  const buttons: unknown[] = t.buttons.map((b, i) => ({
    type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload: `${b}:${m.params.token}` }],
  }));
  if (t.link) buttons.push({ type: 'button', sub_type: 'url', index: String(t.buttons.length), parameters: [{ type: 'text', text: m.params.path }] });
  return {
    ...base,
    type: 'template',
    template: {
      name: t.name,
      language: { code: m.language },
      components: [{ type: 'body', parameters: t.fields.map(f => ({ type: 'text', text: m.params[f] })) }, ...buttons],
    },
  };
}

/** Sends everything that is due. Rows are claimed first, so two app instances never send the same message. */
export async function sendQueued(db: Db): Promise<number> {
  const due = await db.system(async tx => {
    const rows = await tx.query(
      `select m.*, p.phone, w.token as secret, w.language, o.whatsapp_phone_id from messages m
       join parties p on p.id = m.party_id join outlets o on o.id = m.outlet_id join whatsapp_tokens w on w.outlet_id = m.outlet_id
       where m.status = 'queued' and m.next_try <= now() order by m.at limit 20 for update of m skip locked`,
    );
    if (rows.length)
      await tx.query(
        `update messages set attempts = attempts + 1, next_try = now() + make_interval(secs => 15 * (attempts + 1)) where id = any($1)`,
        [rows.map(r => r.id)],
      );
    return rows;
  });
  await Promise.all(
    due.map(async m => {
      let status = 'sent';
      let error: string | null = null;
      let id: string | null = null;
      try {
        id = (await graph(`${m.whatsapp_phone_id}/messages`, decrypt(m.secret), payload(m))).messages?.[0]?.id ?? null;
      } catch (e: any) {
        error = e.message;
        status = e.retry !== false && m.attempts + 1 < MAX_ATTEMPTS ? 'queued' : 'failed';
      }
      await db.tenant(m.outlet_id, async tx => {
        await tx.query('update messages set status = $2, provider_id = $3, error = $4 where id = $1', [m.id, status, id, error]);
        await tx.query(`select pg_notify('outlet', $1)`, [m.outlet_id]);
      });
    }),
  );
  return due.length;
}

const WORDS: Record<string, string> = { omw: 'On my way', more: 'Need more time', cancel: 'Cancel' };
const ORDER = ['sent', 'delivered', 'read', 'failed'];

export async function receive(db: Db, body: any) {
  for (const change of (body.entry ?? []).flatMap((e: any) => e.changes ?? [])) {
    const phoneId = change.value?.metadata?.phone_number_id;
    if (!phoneId) continue;
    const [outlet] = await db.query('select id from outlets where whatsapp_phone_id = $1', [phoneId]);
    if (!outlet) continue;

    for (const s of change.value.statuses ?? []) {
      if (!ORDER.includes(s.status)) continue;
      await db.tenant(outlet.id, async tx => {
        // Updates can arrive out of order, so a status only moves forward.
        const rows = await tx.query(
          `update messages set status = $2, error = $3 where provider_id = $1 and coalesce(array_position($4::text[], status), 0) < array_position($4::text[], $2) returning id`,
          [s.id, s.status, s.errors?.[0]?.title ?? null, ORDER],
        );
        if (rows.length) await tx.query(`select pg_notify('outlet', $1)`, [outlet.id]);
      });
    }
    for (const m of change.value.messages ?? []) await reply(db, outlet.id, m);
  }
}

async function reply(db: Db, outletId: string, m: any) {
  const [action, token] = String(m.button?.payload ?? '').split(':');
  await waitlist
    .change(db, outletId, 'guest', async w => {
      const [row] = token
        ? await w.tx.query('select * from parties where token = $1 and phone = $2', [token, m.from])
        : await w.tx.query(`select * from parties where phone = $1 and status in ('waiting', 'notified') order by joined_at desc limit 1`, [m.from]);
      if (!row) return;
      const p = toParty(row);
      // Meta repeats a webhook when it gets no answer in time; the unique id makes the repeat a no-op.
      const [fresh] = await w.tx.query(
        `insert into messages (outlet_id, party_id, kind, body, direction, status, provider_id) values ($1, $2, 'reply', $3, 'in', 'received', $4)
         on conflict (provider_id) where provider_id is not null do nothing returning id`,
        [outletId, p.id, WORDS[action] ?? m.text?.body ?? m.button?.text ?? 'Message', m.id],
      );
      if (!fresh) return;
      if (action === 'omw') {
        await waitlist.onMyWay(w, p.id);
        await answer(w.tx, w.outlet, p, 'Thank you. See you soon.');
      } else if (action === 'more') {
        await waitlist.delay(w, p.id, 10, true);
        await answer(w.tx, w.outlet, p, 'No problem. You keep your place, and we will skip you for the next 10 minutes.');
      } else if (action === 'cancel') {
        await waitlist.leave(w, p.id);
        await answer(w.tx, w.outlet, p, 'You are off the waitlist. We hope to see you another day.');
      }
    })
    .catch(async e => {
      if (!(e instanceof AppError)) throw e;
      await db.tenant(outletId, async tx => {
        const [row] = await tx.query('select * from parties where token = $1 and phone = $2', [token, m.from]);
        if (row) await answer(tx, await loadOutlet(tx, outletId), toParty(row), e.message);
      });
    });
}
