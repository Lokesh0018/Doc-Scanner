import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform(v => v === '1' || v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  PUBLIC_URL: z.url(),
  TRUST_PROXY: bool,
  DATABASE_URL: z.string().optional(),
  DB_HOST: z.string().optional(),
  DB_PORT: z.coerce.number().int().optional(),
  DB_NAME: z.string().optional(),
  DB_USER: z.string().optional(),
  DB_PASSWORD: z.string().optional(),
  STORAGE_DIR: z.string().min(1),
  STORAGE_KEY: z
    .string()
    .refine(v => Buffer.from(v, 'base64').length === 32, 'STORAGE_KEY must be 32 bytes, base64'),
  SETUP_KEY_HASH: z.string().regex(/^[0-9a-f]{64}$/, 'SETUP_KEY_HASH must be a SHA-256 hex digest'),
  AUDIT_SALT: z.string().min(16),
  STORAGE_QUOTA_BYTES: z.coerce.number().int().positive().default(10 * 1024 ** 3),
  MAX_FILE_BYTES: z.coerce.number().int().positive().default(50 * 1024 ** 2),
  /** Default storage for a newly approved user (admin can change it per user). */
  DEFAULT_USER_QUOTA_BYTES: z.coerce.number().int().positive().default(2 * 1024 ** 3),
  /** Outgoing mail for password-reset codes (e.g. smtp.hostinger.com:465). Optional: without it, resets go through the admin. */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().optional(),
});

export type Config = z.infer<typeof schema> & { storageKey: Buffer; isProd: boolean; mailEnabled: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    // Report variable names only — never values.
    const names = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${names}`);
  }
  const c = parsed.data;
  const isProd = c.NODE_ENV === 'production';
  if (isProd && !c.PUBLIC_URL.startsWith('https://')) {
    throw new Error('PUBLIC_URL must be https in production');
  }
  if (!c.DATABASE_URL && !(c.DB_HOST && c.DB_NAME && c.DB_USER)) {
    throw new Error('Database configuration missing (DATABASE_URL or DB_HOST/DB_NAME/DB_USER)');
  }
  const mailEnabled = !!(c.SMTP_HOST && c.SMTP_USER && c.SMTP_PASS);
  return { ...c, storageKey: Buffer.from(c.STORAGE_KEY, 'base64'), isProd, mailEnabled };
}
