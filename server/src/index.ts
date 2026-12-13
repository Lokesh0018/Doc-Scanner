import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { migrate } from './migrate.js';
import { createApp } from './app.js';
import { EncryptedStore } from './storage.js';
import { createMailer } from './mailer.js';
import { scheduleHousekeeping } from './housekeeping.js';

const cfg = loadConfig();
const db = createPool(cfg);
const store = new EncryptedStore(cfg.STORAGE_DIR, cfg.storageKey);

async function main() {
  await store.init();
  // Apply pending migrations on boot (idempotent) so a fresh deploy is ready without shell access.
  const applied = await migrate(db, m => console.log(m));
  if (applied.length) {
    console.log(`migrations applied: ${applied.length}`);
  }
  const app = createApp({ cfg, db, store, mailer: createMailer(cfg) });
  const server = app.listen(cfg.PORT, () => console.log(`listening on ${cfg.PORT}`));
  // Uploads arrive in 4 MB chunks; keep request timeouts generous but finite.
  server.requestTimeout = 120_000;
  scheduleHousekeeping(db, store, m => console.log(m));
  const stop = () => server.close(() => db.end().finally(() => process.exit(0)));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch(e => {
  console.error('startup failed:', (e as Error).message);
  process.exit(1);
});
