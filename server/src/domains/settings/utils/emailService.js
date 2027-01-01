// SMTP transport wrapper used by the account-management flow
// (specs/hosting/admin-account-management.md §3.4). The caller passes a fully-decrypted settings object;
// this module never touches `app_settings` or the encryption util — it just builds a nodemailer
// transport and ships the mail. Lazy transport build so unit tests can stub `transportFactory`
// and so a misconfigured SMTP never crashes the server at boot.
//
// A hosted instance without its own SMTP sends through the platform (specs/hosting/hosting-h1-fleet-runtime.md
// rules 18–20): From the company's name at the platform's noreply address, Reply-To the company, and
// at most the day's quota. A configured SMTP always wins — a host typed in Paramètres is « own ».
//
// `GUESTFLOW_MAIL_OUTBOX` outside production (utils/mailOutbox.js): whatever this service would send
// lands in that folder instead — guest emails included (specs/emails/guest-email-texts-made-simple.md
// rule 26). It changes no answer: an unconfigured SMTP is still refused, so a recette behaves as the
// real instance would, minus the emails leaving.

const nodemailer = require('nodemailer');
const { testEmailBody } = require('./emailTemplates');
const platformMail = require('./platformMail');
const { outboxDir, writeMessageToOutbox } = require('./mailOutbox');
const { ehloName } = require('./smtpEhloName');
const { isDemo, DEMO_CREDENTIALS } = require('../../../shared/demoMode');

// A login on a transport without implicit TLS requires STARTTLS: the UI promises it, and nodemailer would
// otherwise send the password in clear to a server, or an on-path attacker, not offering the upgrade
// (specs/hosting/admin-account-management.md rule 16, reading of 2026-11-04). A relay without a login is left alone.
//
// The client greets the server with the sender's domain (specs/hosting/admin-account-management.md rule 21):
// nodemailer's default is the machine's hostname, `[127.0.0.1]` on the production VM, which receiving
// filters read in the `Received` header as a sender that does not know its own name.
function transportOptions({ host, port, secure, auth, fromAddress }) {
  const name = ehloName(fromAddress);
  return {
    host, port, secure, auth,
    ...(auth && !secure ? { requireTLS: true } : {}),
    ...(name ? { name } : {}),
  };
}

function createEmailService(settings, {
  transportFactory = nodemailer.createTransport,
  env = process.env,
  counterFile = null,
  now = () => new Date(),
} = {}) {
  // A public demo never sends (specs/hosting/public-demo-mode.md rule 4): nodemailer's JSON transport
  // renders the message and opens no socket, so every flow runs to its end.
  const demo = isDemo(env);
  const host = String(settings && settings.host || '').trim();
  const fromEmail = String(settings && settings.fromEmail || '').trim() || (demo ? DEMO_CREDENTIALS.email : '');
  const fromName = String(settings && settings.fromName || '').trim() || 'GuestFlow';
  // `passwordDecryptFailed` (set by settingsModel.decryptedSmtpSettings) signals that an
  // SMTP password IS persisted in the DB but the current `GUESTFLOW_ENCRYPTION_KEY` can't
  // unlock it (typical cause: a deploy regenerated `.env.local` — fixed at the workflow
  // level by PR #96). Treating the service as not-configured surfaces the actionable
  // `EMAIL_NOT_CONFIGURED` code to the caller, instead of letting nodemailer try to auth
  // with an empty password and crash with an opaque transport error.
  const passwordDecryptFailed = Boolean(settings && settings.passwordDecryptFailed);
  const platform = host || demo ? null : platformMail.config(env);
  const isConfigured = platform || demo ? true : Boolean(host) && Boolean(fromEmail) && !passwordDecryptFailed;

  let transport = null;
  const outbox = outboxDir(env);

  function getTransport() {
    if (demo) {
      if (!transport) transport = nodemailer.createTransport({ jsonTransport: true });
      return transport;
    }
    if (outbox && isConfigured) {
      if (!transport) transport = { sendMail: async (message) => ({ messageId: await writeMessageToOutbox(outbox, message, now()), outbox: true }) };
      return transport;
    }
    if (platform) {
      if (!transport) {
        transport = platform.outbox
          ? platformMail.outboxTransport(platform.outbox)
          : transportFactory(transportOptions({
            host: platform.host,
            port: platform.port,
            secure: platform.port === 465,
            auth: platform.user ? { user: platform.user, pass: platform.pass } : undefined,
            fromAddress: platform.from,
          }));
      }
      return transport;
    }
    if (!isConfigured) {
      const err = new Error('EMAIL_NOT_CONFIGURED');
      err.code = 'EMAIL_NOT_CONFIGURED';
      throw err;
    }
    if (transport) return transport;
    transport = transportFactory(transportOptions({
      host,
      port: Number(settings.port) || 587,
      secure: Boolean(settings.secure),
      auth: settings.user ? { user: settings.user, pass: settings.password || '' } : undefined,
      fromAddress: fromEmail,
    }));
    return transport;
  }

  function fromHeader() {
    return { name: fromName, address: fromEmail };
  }

  // `html` is the optional HTML alternative of a guest email (utils/guestEmailHtml.js): given, the
  // message leaves as multipart/alternative with `text` unchanged; absent, as plain text as before.
  // `attachments` is `[{ filename, content (Buffer), contentType }]`, handed to nodemailer as is.
  // `replyTo` is where « Répondre » writes to (the contact form's visitor): own SMTP sets it, the shared
  // platform sender uses it in place of its default (the company).
  // `icalEvent` is nodemailer's `{ method, filename, content }`: a calendar invitation sent as the `text/calendar` alternative and as an attachment
  // (specs/emails/session-confirmation-warm-and-calendar.md rule 8).
  async function send({ to, subject, text, html, attachments, replyTo, icalEvent }) {
    if (!to) throw new Error('EMAIL_RECIPIENT_REQUIRED');
    const tx = getTransport();
    const alternative = {
      ...(html ? { html } : {}),
      ...(Array.isArray(attachments) && attachments.length ? { attachments } : {}),
      ...(icalEvent && icalEvent.content ? { icalEvent } : {}),
    };
    if (!platform) {
      return tx.sendMail({
        from: fromHeader(),
        to,
        subject,
        text,
        ...(replyTo ? { replyTo } : {}),
        ...alternative,
      });
    }
    // Rule 20: the shared sender's reputation is protected by a daily quota per instance.
    // The slot is reserved before the send — read and written in the same tick — so sends running
    // at once never pass the quota together; a send that fails gives its slot back.
    const file = counterFile || platformMail.counterFile(env);
    const sentToday = platformMail.readCount({ file, now: now() });
    if (sentToday >= platform.dailyLimit) throw platformMail.limitError(platform.dailyLimit);
    platformMail.writeCount({ file, count: sentToday + 1, now: now() });
    try {
      const headers = platformMail.headers({ cfg: platform, fromName, replyTo: replyTo || fromEmail });
      return await tx.sendMail({ from: headers.from, replyTo: headers.replyTo, to, subject, text, ...alternative });
    } catch (err) {
      const current = platformMail.readCount({ file, now: now() });
      if (current > 0) platformMail.writeCount({ file, count: current - 1, now: now() });
      throw err;
    }
  }

  async function sendTest(to) {
    const { subject, text } = testEmailBody({ fromName });
    return send({ to, subject, text });
  }

  return {
    isConfigured,
    viaPlatform: Boolean(platform),
    send,
    sendTest,
  };
}

module.exports = {
  createEmailService,
};
