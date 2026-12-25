import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { config } from './config.ts';
import { schema } from './schema.ts';

export type Row = Record<string, any>;
export interface Tx {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

interface Driver extends Tx {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  listen(channel: string, onMessage: (payload: string) => void): Promise<void>;
  close(): Promise<void>;
}

/** External Postgres, for production and for more than one app instance. */
function postgres(address: string): Driver {
  // Neon shows a pooled address first. Live updates (LISTEN) need the direct one.
  const url = address.replace(/-pooler(?=\.[^/@]*neon\.tech)/, '');
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on('error', e => console.error('Database connection error:', e.message));
  const wrap = (c: pg.Pool | pg.PoolClient): Tx => ({ query: async (sql, params) => (await c.query(sql, params as any[])).rows });
  const closers: (() => Promise<unknown> | undefined)[] = [];
  let closed = false;
  return {
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn(wrap(client));
        await client.query('commit');
        return result;
      } catch (e) {
        await client.query('rollback').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async listen(channel, onMessage) {
      let listener: pg.Client | undefined;
      const connect = async () => {
        const client = new pg.Client({ connectionString: url });
        client.on('error', () => {});
        await client.connect();
        await client.query(`listen ${channel}`);
        client.on('notification', n => onMessage(n.payload ?? ''));
        client.on('end', reconnect);
        listener = client;
      };
      // Hosted databases restart now and then, so this keeps trying.
      const reconnect = () => void (!closed && setTimeout(() => connect().catch(reconnect), 1000));
      await connect();
      closers.push(async () => listener?.end());
    },
    async close() {
      closed = true;
      await Promise.all(closers.map(c => c()));
      await pool.end();
    },
  };
}
/** Postgres inside this process. Used when DATABASE_URL is not set, so a demo needs no database server. */
async function embedded(dir: string | null): Promise<Driver> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const db: PGlite = await PGlite.create(dir ?? undefined);
  const wrap = (c: Pick<PGlite, 'query' | 'exec'>): Tx => ({
    query: async (sql, params) => (params ? (await c.query<any>(sql, params as any[])).rows : ((await c.exec(sql)).at(-1)?.rows as any) ?? []),
  });
  return {
    ...wrap(db),
    transaction: fn => db.transaction(tx => fn(wrap(tx as any))),
    listen: async (channel, onMessage) => void (await db.listen(channel, onMessage)),
    close: () => db.close(),
  };
}

export type Db = Awaited<ReturnType<typeof openDb>>;

export async function openDb(url = config.databaseUrl, dir: string | null = join(config.dataDir, 'db')) {
  const driver = url ? postgres(url) : await embedded(dir);

  await driver.transaction(async tx => {
    await tx.query('select pg_advisory_xact_lock(724011)');
    await tx.query(schema);
  });

  // Superusers ignore row-level security, so tenant queries step down to a plain role.
  const [{ bypass }] = await driver.query('select (rolsuper or rolbypassrls) as bypass from pg_roles where rolname = current_user');
  if (bypass)
    await driver.transaction(async tx => {
      await tx.query('select pg_advisory_xact_lock(724011)');
      const [role] = await tx.query(`select 1 from pg_roles where rolname = 'waitlist_app'`);
      if (!role) await tx.query('create role waitlist_app nologin');
      // From Postgres 16 on, a role that is not a superuser needs this to switch to a role it made.
      await tx.query('grant waitlist_app to current_user');
      await tx.query('grant usage on schema public to waitlist_app');
      await tx.query('grant select, insert, update, delete on all tables in schema public to waitlist_app');
      await tx.query('revoke all on users, members, sessions, pair_codes from waitlist_app');
      await tx.query('grant usage on all sequences in schema public to waitlist_app');
    });
  const enter = async (tx: Tx) => {
    if (bypass) await tx.query('set local role waitlist_app');
  };

  return {
    query: driver.query,
    transaction: driver.transaction,
    listen: driver.listen,
    close: driver.close,
    /** Runs `fn` with access to one restaurant only. */
    tenant: <T>(outletId: string, fn: (tx: Tx) => Promise<T>) =>
      driver.transaction(async tx => {
        await enter(tx);
        await tx.query(`select set_config('app.outlet', $1, true)`, [outletId]);
        return fn(tx);
      }),
    /** Runs `fn` across restaurants. Only for background jobs and webhooks. */
    system: <T>(fn: (tx: Tx) => Promise<T>) =>
      driver.transaction(async tx => {
        await enter(tx);
        await tx.query(`select set_config('app.system', 'on', true)`);
        return fn(tx);
      }),
  };
}
