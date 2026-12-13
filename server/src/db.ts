import mysql, { type Pool, type PoolConnection, type RowDataPacket } from 'mysql2/promise';
import type { Config } from './config.js';

export type Db = Pool;
export type Tx = PoolConnection;
export type Row = RowDataPacket;

export function createPool(c: Pick<Config, 'DATABASE_URL' | 'DB_HOST' | 'DB_PORT' | 'DB_NAME' | 'DB_USER' | 'DB_PASSWORD'>, extra: mysql.PoolOptions = {}): Pool {
  const base: mysql.PoolOptions = {
    connectionLimit: 8,
    timezone: 'Z',
    dateStrings: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
    ...extra,
  };
  const pool = c.DATABASE_URL
    ? mysql.createPool({ uri: c.DATABASE_URL, ...base })
    : mysql.createPool({
    host: c.DB_HOST,
    port: c.DB_PORT ?? 3306,
    database: c.DB_NAME,
    user: c.DB_USER,
        password: c.DB_PASSWORD,
        ...base,
      });
  // Every session runs in UTC so CURRENT_TIMESTAMP and JS-written times agree regardless of the
  // database server's own time zone (Hostinger or local). Found by the expiry integration test.
  pool.on('connection', conn => {
    conn.query("SET time_zone = '+00:00'");
  });
  return pool;
}

/** Runs `fn` in a transaction; commits on success, rolls back on any error. */
export async function tx<T>(db: Db, fn: (t: Tx) => Promise<T>): Promise<T> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

// UUIDs are stored as BINARY(16); conversion happens here (portable to MySQL 8 and MariaDB).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID_RE.test(s);
export const uuidToBin = (s: string): Buffer => Buffer.from(s.replace(/-/g, ''), 'hex');
export function binToUuid(b: Buffer | null | undefined): string | null {
  if (!b) {
    return null;
  }
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
