/**
 * Lost every paired device? Run on the server: `npm run recovery:pairing-code`.
 * Prints a one-time pairing code valid for 5 minutes. Requires shell access to the server.
 */
import { loadConfig } from './config.js';
import { formatShortCode, newShortCode, randomToken, sha256, uuidv7 } from './crypto.js';
import { createPool, uuidToBin, type Row } from './db.js';

const cfg = loadConfig();
const db = createPool(cfg);
try {
  const [rows] = await db.query<Row[]>('SELECT id FROM workspaces LIMIT 1');
  const ws = rows[0]?.id as Buffer | undefined;
  if (!ws) {
    console.log('No workspace exists yet. Use the setup key in the app instead.');
  } else {
    const code = newShortCode();
    await db.query(
      `INSERT INTO pairing_sessions (id, workspace_id, created_by, secret_hash, short_code_hash, expires_at)
       VALUES (?, ?, NULL, ?, ?, ?)`,
      [uuidToBin(uuidv7()), ws, sha256(randomToken(16)), sha256(code), new Date(Date.now() + 5 * 60 * 1000)],
    );
    await db.query("INSERT INTO audit_events (workspace_id, action) VALUES (?, 'pair.recovery')", [ws]);
    console.log(`One-time pairing code (valid 5 minutes): ${formatShortCode(code)}`);
  }
} finally {
  await db.end();
}
