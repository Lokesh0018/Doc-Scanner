/**
 * Locked out of every administrator account? Run on the server (or anywhere with DB access):
 *   npm run recovery:admin-password -- admin@example.com
 * Prints a temporary password for that administrator and signs out all of their devices.
 */
import { hashPassword, tempPassword } from './crypto.js';
import { loadConfig } from './config.js';
import { createPool, type Row } from './db.js';

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!email) {
  console.error('Usage: npm run recovery:admin-password -- <admin email>');
  process.exit(2);
}
const cfg = loadConfig();
const db = createPool(cfg);
try {
  const [rows] = await db.query<Row[]>("SELECT id FROM users WHERE email = ? AND role = 'admin'", [email]);
  const u = rows[0];
  if (!u) {
    console.log('No administrator with that email. (Before any admin exists, use the setup key in the app.)');
  } else {
    const temp = `${tempPassword()}7`;
    await db.query(
      "UPDATE users SET password_hash = ?, status = 'approved', failed_logins = 0, locked_until = NULL, password_changed_at = CURRENT_TIMESTAMP(3) WHERE id = ?",
      [await hashPassword(temp), u.id],
    );
    await db.query('UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL', [u.id]);
    await db.query("INSERT INTO audit_events (action) VALUES ('admin.recovery')");
    console.log(`Temporary password for ${email}: ${temp}\nSign in and change it under Settings → Password.`);
  }
} finally {
  await db.end();
}
