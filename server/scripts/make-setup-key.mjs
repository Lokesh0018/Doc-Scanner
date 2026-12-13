// Generates fresh secrets for a new deployment. Prints values ONCE; store them in a password manager.
import { createHash, randomBytes } from 'node:crypto';

const setupKey = randomBytes(24).toString('base64url');
console.log('SETUP KEY (give to the first device, then it is no longer accepted):');
console.log(`  ${setupKey}\n`);
console.log('Server environment variables:');
console.log(`  SETUP_KEY_HASH=${createHash('sha256').update(setupKey).digest('hex')}`);
console.log(`  STORAGE_KEY=${randomBytes(32).toString('base64')}   <- back this up; without it files are unrecoverable`);
console.log(`  AUDIT_SALT=${randomBytes(24).toString('base64url')}`);
