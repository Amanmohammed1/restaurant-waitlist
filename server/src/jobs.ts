/** Background work: timed messages, sending, and removing old demo restaurants. */
import { forecast, isAway } from '../../shared/engine.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { say } from './messages.ts';
import { loadWorld } from './store.ts';
import { sendQueued } from './whatsapp.ts';

const MIN = 60_000;

/** "Nearly your turn" and "we release your table soon". Only for restaurants with automatic WhatsApp. */
export async function timedMessages(db: Db) {
  const outlets = await db.system(tx =>
    tx.query(
      `select distinct o.id from outlets o join parties p on p.outlet_id = o.id
       where o.whatsapp = 'cloud' and p.status in ('waiting', 'notified') and p.phone is not null and not p.sample`,
    ),
  );
  for (const { id } of outlets)
    await db.tenant(id, async tx => {
      const w = await loadWorld(tx, id, true);
      const sent = await tx.query(`select party_id, kind, at from messages where outlet_id = $1 and kind in ('nearly', 'reminder')`, [id]);
      const has = (party: string, kind: string, since: number) => sent.some(m => m.party_id === party && m.kind === kind && +m.at >= since);
      const waits = forecast(w);
      let any = false;
      for (const p of w.parties) {
        const wait = waits.get(p.id);
        if (p.status === 'waiting' && !isAway(p, w.now) && w.now - p.joinedAt > 3 * MIN && wait != null && wait <= 10 * MIN && !has(p.id, 'nearly', 0)) {
          await say(tx, w.outlet, p, 'nearly');
          any = true;
        }
        if (p.status === 'notified' && !p.onWay && p.holdUntil! - w.now <= 3 * MIN && p.holdUntil! > w.now && !has(p.id, 'reminder', p.notifiedAt!)) {
          await say(tx, w.outlet, p, 'reminder');
          any = true;
        }
      }
      if (any) await tx.query(`select pg_notify('outlet', $1)`, [id]);
    });
}

const cleanUp = async (db: Db) => {
  await db.system(tx => tx.query(`delete from outlets where is_demo and created_at < now() - make_interval(days => $1)`, [config.demoDays]));
  await db.query('delete from sessions where expires_at < now()');
  await db.query('delete from pair_codes where expires_at < now()');
};

export function startJobs(db: Db) {
  const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
    let busy = false;
    return setInterval(async () => {
      if (busy) return;
      busy = true;
      await fn().catch(e => console.error(`${name} failed:`, e.message));
      busy = false;
    }, ms);
  };
  const timers = [
    every(2_000, 'Sending messages', () => sendQueued(db)),
    every(15_000, 'Timed messages', () => timedMessages(db)),
    every(3_600_000, 'Clean-up', () => cleanUp(db)),
  ];
  return () => timers.forEach(clearInterval);
}
