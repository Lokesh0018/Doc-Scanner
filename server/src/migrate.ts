import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Pool } from 'mysql2/promise';
import { loadConfig } from './config.js';
import { createPool } from './db.js';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

/** Applies pending *.sql migrations in filename order; each file runs once (schema_migrations). */
export async function migrate(db: Pool, log: (m: string) => void = () => {}): Promise<string[]> {
  await db.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version VARCHAR(64) NOT NULL PRIMARY KEY,
       applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  const [rows] = await db.query('SELECT version FROM schema_migrations');
  const done = new Set((rows as { version: string }[]).map(r => r.version));
  const files = (await readdir(MIGRATIONS_DIR)).filter(f => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const f of files) {
    const version = f.replace(/\.sql$/, '');
    if (done.has(version)) {
      continue;
    }
    const sql = await readFile(path.join(MIGRATIONS_DIR, f), 'utf8');
    // Statements are separated by ";" at end of line. DDL auto-commits in MySQL, so a failed
    // migration is reported and must be fixed forward; it is never silently marked as applied.
    const statements = sql
      .split(/;\s*(?:\r?\n|$)/)
      .map(s => s.replace(/^\s*--.*$/gm, '').trim())
      .filter(Boolean);
    for (const st of statements) {
      await db.query(st);
    }
    await db.query('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
    log(`applied ${version}`);
    applied.push(version);
  }
  return applied;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const cfg = loadConfig();
  const db = createPool(cfg);
  migrate(db, m => console.log(m))
    .then(a => console.log(a.length ? `migrations applied: ${a.length}` : 'schema up to date'))
    .catch(e => {
      console.error('migration failed:', (e as Error).message);
      process.exitCode = 1;
    })
    .finally(() => db.end());
}
