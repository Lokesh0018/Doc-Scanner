import nodemailer, { type Transporter } from 'nodemailer';
import type { Config } from './config.js';

export type Mail = { to: string; subject: string; text: string };
export type Mailer = { enabled: boolean; send: (m: Mail) => Promise<void> };

/** SMTP mailer (password-reset codes, approval notices). Tests inject an in-memory mailer instead. */
export function createMailer(cfg: Config): Mailer {
  if (!cfg.mailEnabled) {
    return { enabled: false, send: async () => { throw new Error('Mail is not configured'); } };
  }
  let t: Transporter | null = null;
  return {
    enabled: true,
    async send(m) {
      t ??= nodemailer.createTransport({
        host: cfg.SMTP_HOST,
        port: cfg.SMTP_PORT,
        secure: cfg.SMTP_PORT === 465,
        auth: { user: cfg.SMTP_USER!, pass: cfg.SMTP_PASS! },
      });
      await t.sendMail({ from: cfg.MAIL_FROM ?? `My Doc Scanner <${cfg.SMTP_USER}>`, to: m.to, subject: m.subject, text: m.text });
    },
  };
}
