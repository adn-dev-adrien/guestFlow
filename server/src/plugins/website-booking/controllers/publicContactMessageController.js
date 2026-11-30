/**
 * POST /public/v1/contact-messages (specs/site/site-welcome-badges-groups-contact.md rules 28-31).
 *
 * The message is e-mailed to the operator at once and kept nowhere: the answer follows the e-mail, so a
 * visitor is never told « sent » about words that were lost. The only trace is the per-e-mail limit, a
 * keyed hash of the normalised address and a time, deleted after 24 hours.
 */

const crypto = require('crypto');
const sdk = require('../../sdk');
const challenge = require('../challenge');
const store = require('../requestStore');
const contact = require('../contactMessages');

const { ok, fail } = sdk.coreModule('publicHttp');
const { labels, errorMessage, normalisePublicLang } = sdk.coreModule('publicLabels');
const { withFieldMessages } = require('../publicInputValidation');

const MAX_PER_EMAIL = 3;

// The visitor's language: the form says it (`language`), as the e-mail's « Langue » line must follow it; else `lang`, else French.
const langOfBody = (req) => normalisePublicLang(req.body?.language ?? req.query?.lang ?? req.body?.lang);

// A filled honeypot of any shape is a bot: only a person's untouched field (absent, empty, spaces) goes on.
const honeypotFilled = (value) => (typeof value === 'string' ? value.trim() !== '' : Boolean(value));

// The address is never stored: its HMAC under the plugin's secret is the key of the 24-hour count.
function emailKeyOf(email) {
  const secret = sdk.secrets.getOrCreate(challenge.SECRET_NAME, 32);
  return crypto.createHmac('sha256', secret).update(`contact-email:${contact.normalisedEmail(email)}`).digest('hex');
}

async function create(req, res) {
  const body = req.body ?? {};
  if (honeypotFilled(body.website)) return ok(res, { received: true }, 201);

  const lang = langOfBody(req);
  const verdict = contact.validate(body, { todayIso: sdk.coreModule('reservationHelpers').getTodayIsoDate() });
  if (!verdict.ok) {
    const messages = labels(lang).contactErrors;
    const details = withFieldMessages(verdict.errors, messages);
    return fail(res, 422, 'VALIDATION_FAILED', errorMessage(lang, 'requestInvalid'), details);
  }
  const { value } = verdict;

  const emailKey = emailKeyOf(value.email);
  if (store.countContact(emailKey) >= MAX_PER_EMAIL) {
    return fail(res, 429, 'TOO_MANY_REQUESTS', labels(lang).contactTooManyForEmail);
  }
  // Rule 29: the place is taken before the send (count and insert in the same tick), so messages sent at once from
  // several addresses cannot all pass the count while the SMTP round trip runs; a send that fails gives it back.
  const reserved = store.recordContact(emailKey);

  const mail = contact.buildEmail(value, { lang, receivedAtLabel: contact.parisLabel(new Date()) });
  let sent;
  try {
    sent = await sdk.coreModule('notificationService').notifySiteContactMessage(mail);
  } catch {
    sent = { sent: false };
  }
  if (!sent || !sent.sent) {
    store.forgetContact(reserved);
    return fail(res, 503, 'CONTACT_UNAVAILABLE', labels(lang).contactUnavailable);
  }
  return ok(res, { received: true }, 201);
}

module.exports = { create, emailKeyOf, MAX_PER_EMAIL };
