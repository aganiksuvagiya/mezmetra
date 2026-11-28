import nodemailer from 'nodemailer';
import { config } from '../config.js';

/**
 * Sends email through SMTP (SMTP_URL). Any provider works: Gmail with an app password, Brevo, Resend, Amazon SES ...
 * Without SMTP_URL nothing is sent: in development the message is printed to the console so it can be read
 * locally; in production only a warning is logged.
 * `send({ to, subject, text, html })` resolves when the mail was handed to the server.
 */
export function createMailer() {
  const unconfigured = {
    configured: false,
    async send({ to, subject, text }) {
      if (config.isProd) {
        console.warn(`[mail] SMTP is not set up, so "${subject}" to ${to} was not sent.`);
        return;
      }
      console.log(`[mail] SMTP is not set up, so this email was NOT sent. It would have been:\n  To: ${to}\n  Subject: ${subject}\n\n${text}\n`);
    },
  };

  // An empty value, or a placeholder such as "none" (some dashboards insist on a value), means "no email".
  const url = config.smtpUrl.trim();
  if (!url || ['none', 'no', 'off', '-'].includes(url.toLowerCase())) return unconfigured;
  try {
    const transport = nodemailer.createTransport(url);
    return { configured: true, send: (message) => transport.sendMail({ from: config.mailFrom, ...message }) };
  } catch (err) {
    // A mistyped SMTP_URL must not stop the whole API from starting.
    console.warn(`[mail] SMTP_URL is not valid (${err.message}); emails will not be sent.`);
    return unconfigured;
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Tells the restaurant that somebody changed where its money goes. */
export function paymentKeysChangedEmail({ to, name }) {
  const text = [
    `Hi ${name},`,
    '',
    'The payment keys or webhook settings of your MezMitra account were just changed.',
    'If this was you, there is nothing to do. If it was not, change your password at once, check Payments in the admin, and tell us.',
    '',
    'MezMitra',
  ].join('\n');
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;line-height:1.5;color:#1e293b"><p>Hi ${escapeHtml(name)},</p><p>The payment keys or webhook settings of your MezMitra account were just changed.</p><p>If this was you, there is nothing to do. If it was not, change your password at once, check Payments in the admin, and tell us.</p></div>`;
  return { to, subject: 'Your MezMitra payment settings changed', text, html };
}
