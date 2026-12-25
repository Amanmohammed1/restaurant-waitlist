/** Pushes the current state to every open screen with Server-Sent Events. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { forecast } from '../../shared/engine.ts';
import type { HostState, Role } from '../../shared/types.ts';
import type { Db, Tx } from './db.ts';
import { guestView } from './guest.ts';
import { loadWorld, toMessage, toParty } from './store.ts';

interface Listener {
  outletId: string;
  role?: Role;
  sessionId?: string;
  token?: string;
  send: (event: unknown) => void;
  close: () => void;
}

export async function hostState(tx: Tx, outletId: string): Promise<Omit<HostState, 'role'>> {
  const { settings: _, ...world } = await loadWorld(tx, outletId);
  const rows = await tx.query(
    `select distinct on (party_id) m.* from messages m join parties p on p.id = m.party_id
     where p.outlet_id = $1 and p.status in ('waiting', 'notified') and m.direction = 'out' order by party_id, m.at desc`,
    [outletId],
  );
  return { ...world, messages: Object.fromEntries(rows.map(r => [r.party_id, toMessage(r)])) };
}

export class Live {
  private listeners = new Set<Listener>();
  private pending = new Map<string, NodeJS.Timeout>();
  private timers: NodeJS.Timeout[];

  constructor(private db: Db) {
    this.timers = [
      // Keeps connections open through proxies.
      setInterval(() => this.listeners.forEach(l => l.send(null)), 20_000),
      // Waiting times change even when nobody taps anything.
      setInterval(() => new Set([...this.listeners].filter(l => l.token).map(l => l.outletId)).forEach(id => this.changed(id)), 30_000),
    ];
  }

  async start() {
    await this.db.listen('outlet', id => this.changed(id));
  }

  /** Groups changes that arrive together into one update. */
  changed(outletId: string) {
    if (this.pending.has(outletId)) return;
    this.pending.set(
      outletId,
      setTimeout(() => {
        this.pending.delete(outletId);
        this.push(outletId, [...this.listeners].filter(l => l.outletId === outletId)).catch(e => console.error('Live update failed:', e.message));
      }, 30),
    );
  }

  private async push(outletId: string, targets: Listener[]) {
    if (!targets.length) return;
    await this.db.tenant(outletId, async tx => {
      const staff = targets.filter(l => l.role);
      if (staff.length) {
        const state = await hostState(tx, outletId);
        staff.forEach(l => l.send({ ...state, role: l.role }));
      }
      const guests = targets.filter(l => l.token);
      if (guests.length) {
        const world = await loadWorld(tx, outletId);
        const waits = forecast(world);
        const rows = await tx.query('select * from parties where token = any($1)', [guests.map(l => l.token)]);
        const views = new Map(rows.map(r => [r.token, guestView(world, toParty(r), waits)]));
        guests.forEach(l => (views.has(l.token) ? l.send(views.get(l.token)) : l.close()));
      }
    });
  }

  async connect(req: FastifyRequest, reply: FastifyReply, who: Pick<Listener, 'outletId' | 'role' | 'sessionId' | 'token'>) {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    const listener: Listener = {
      ...who,
      send: data => void res.write(data === null ? ': ping\n\n' : `data: ${JSON.stringify(data)}\n\n`),
      close: () => void res.end(),
    };
    this.listeners.add(listener);
    req.raw.on('close', () => this.listeners.delete(listener));
    await this.push(who.outletId, [listener]).catch(() => res.end());
  }

  /** Disconnects a device after it was removed or signed out. */
  drop(sessionId: string) {
    this.listeners.forEach(l => l.sessionId === sessionId && l.close());
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.pending.forEach(clearTimeout);
    this.listeners.forEach(l => l.close());
  }
}
