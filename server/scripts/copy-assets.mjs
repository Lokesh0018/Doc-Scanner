// Copies the built web app (../web/dist) into dist/public, or the placeholder page if not built yet.
import { cp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const target = new URL('../dist/public/', import.meta.url);
await rm(target, { recursive: true, force: true });
const web = new URL('../../web/dist/', import.meta.url);
const placeholder = new URL('../public/', import.meta.url);
const source = existsSync(web) ? web : placeholder;
await cp(source, target, { recursive: true });
console.log(`web assets: ${existsSync(web) ? 'web/dist' : 'placeholder'}`);
