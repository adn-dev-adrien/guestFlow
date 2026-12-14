/**
 * Send a single templated email for a reservation, by `stableKey` (specs/payments/online-payments-qonto.md
 * §3.4). Event-triggered counterpart of the dayOffset cron — used to send the « Confirmation de
 * réservation » email the moment an online payment confirms a stay. Mirrors emailAutoSendRunner's
 * load → context → render → send → log pipeline; every dependency is injected for testability.
 *
 * Returns `{ sent, reason?, emailLogId? }`. Never throws — a misconfigured SMTP is logged as `failed`
 * so the payment flow that calls it is never broken by an email error.
 */

const { renderTemplate } = require('../../emails/utils/emailTemplateRenderer');
const { buildContext } = require('../../emails/utils/emailContextBuilder');
const { loadTermsVersion } = require('./reservationEmailGraph');
const { normaliseLang, pickTemplateSide, englishMissing, ENGLISH_VERSION_MISSING } = require('../../emails/utils/emailTemplateLanguage');
const { stableKeyAutoSends } = require('../../emails/utils/autoSendPolicy');
const { MAIL, planStayMails } = require('../../emails/utils/guestEmailSequence');
const { sendSequenceMail } = require('../../emails/utils/guestEmailSequenceRunner');
const { emailContext: pluginEmailContext } = require('../../../plugins/sdk/eventBus');
const { guestEmailMessage } = require('../../emails/utils/guestEmailHtml');
const { emailAmount } = require('../../emails/utils/emailMoney');
const { formatMomentLong } = require('../../../shared/dateFr');
const { notDepartureCharge } = require('./departureChargeLines');
const { stayCalendarPartFor } = require('./stayInvitation');

// `installment` (the plan context of utils/installmentPlan.requestContext) and `occurrenceKey` make this the
// request of ONE installment (specs/payments/direct-installments.md rules 19-21). `onAccepted(logRow)` runs in the transaction
// that writes the `sent` history row, once SMTP accepted the message (specs/payments/payment-link-lifecycle.md rule 64); a
// failure after that acceptance answers `accepted: true` (the guest may have it) and writes no `failed` row; without
// `onAccepted`, such a failure is logged `failed` as any other. `attachments` are files sent with the message ([{ filename, content, contentType }]).
async function sendReservationTemplateEmail({ database, templatesModel, logModel, settingsModel, emailServiceFactory, reservationId, stableKey, extraContext, installment = null, occurrenceKey = '', onAccepted = null, attachments = [], lang: langOverride = null }) {
  const template = templatesModel.findByStableKey(stableKey);
  if (!template || !template.enabled) return { sent: false, reason: 'no-template' };

  const reservation = database.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(reservationId));
  if (!reservation) return { sent: false, reason: 'no-reservation' };

  const client = reservation.clientId ? database.prepare('SELECT * FROM clients WHERE id = ?').get(reservation.clientId) : null;
  const property = reservation.propertyId ? database.prepare('SELECT * FROM properties WHERE id = ?').get(reservation.propertyId) : null;
  const options = database.prepare(`
    SELECT ro.*, o.title, o.autoOptionType
    FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ?
  `).all(reservation.id);
  const resources = database.prepare(`
    SELECT rr.*, res.name
    FROM reservation_resources rr JOIN resources res ON res.id = rr.resourceId WHERE rr.reservationId = ?
  `).all(reservation.id);
  // The English names come from the translation catalogue (specs/site/translation-catalogue.md rule 2).
  require('../../emails/utils/translationResolver').attachEnglishNames(database, { options, resources });
  require('../models/stayFactsModel').attachResourceSentences(database, resources);
  const customOptions = database.prepare(`SELECT * FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).all(reservation.id);
  const bedLinenProvidedByDefault = reservation.propertyId
    ? Boolean(database.prepare(`
        SELECT 1 FROM property_option_defaults d JOIN options o ON o.id = d.optionId
        WHERE d.propertyId = ? AND o.autoOptionType = 'bed_linen' AND d.offered = 1 LIMIT 1
      `).get(reservation.propertyId))
    : false;

  const to = String((client && client.email) || '').trim();
  if (!to) return { sent: false, reason: 'no-email' };

  const settings = settingsModel.read();
  const lang = normaliseLang(langOverride || (client && client.emailLanguage) || reservation.emailLanguage);
  const termsVersion = loadTermsVersion(database, reservation.id);
  const context = buildContext({
    reservation, client, property, options, resources, customOptions,
    bedLinenProvidedByDefault, settings, lang, termsVersion, installment,
    // specs/payments/payment-schedule-and-cancellation.md rule 61 — the sum a cancellation keeps, its own figure.
    cancellationKept: require('../../emails/utils/cancellationKeptForEmail').cancellationKeptForEmail(database, reservation),
    // The local copy of the gate-access result — nothing to reach, nothing to wait for.
    pluginContext: pluginEmailContext(reservation.id),
  });
  // Per-send overrides (e.g. the payment link, which isn't a reservation column) are merged over the
  // built context's vars/flags so callers can inject values without touching emailContextBuilder.
  // `amounts` carries euros, written here like every other amount of the mail, in the guest's language
  // (specs/emails/email-language-fr-en.md rule 10): a caller never pre-formats money.
  // `dates` carries instants (ISO), written the same way: « lundi 2 novembre à 18 h 00 » / « Monday 2 November
  // at 6:00 pm », Paris time (specs/payments/payment-link-lifecycle.md rule 36).
  const extra = extraContext || {};
  const amounts = Object.fromEntries(Object.entries(extra.amounts || {}).map(([k, v]) => [k, emailAmount(Number(v || 0), lang)]));
  const dates = Object.fromEntries(Object.entries(extra.dates || {}).map(([k, v]) => [k, formatMomentLong(v, lang)]));
  const merged = {
    vars:  { ...context.vars,  ...(extra.vars || {}), ...amounts, ...dates },
    flags: { ...context.flags, ...(extra.flags || {}) },
  };
  const side = pickTemplateSide(template, lang);
  const { subject, body } = renderTemplate({ subject: side.subject, body: side.body }, merged);

  // specs/emails/email-language-fr-en.md rule 9 — no English version, no e-mail to an English-speaking guest.
  if (englishMissing(template, lang)) {
    logModel.insert({
      templateId: template.id, reservationId: reservation.id, status: 'failed',
      errorMessage: ENGLISH_VERSION_MISSING, renderedSubject: subject, renderedBody: body, recipientEmail: to, occurrenceKey,
    });
    return { sent: false, reason: ENGLISH_VERSION_MISSING };
  }

  let accepted = false;
  try {
    const svc = emailServiceFactory(settingsModel.decryptedSmtpSettings());
    const icalEvent = stayCalendarPartFor({ database, logModel, stableKey, reservationId: reservation.id, lang, vars: merged.vars, settings, to });
    await svc.send(await guestEmailMessage({ to, subject, text: body, settings, lang, attachments, icalEvent }));
    accepted = true;
    const record = () => {
      const logged = logModel.insert({
        templateId: template.id, reservationId: reservation.id, status: 'sent', channel: 'smtp',
        errorMessage: '', renderedSubject: subject, renderedBody: body, recipientEmail: to, occurrenceKey,
      });
      if (onAccepted) onAccepted(logged);
      return logged;
    };
    const row = onAccepted ? database.transaction(record)() : record();
    return { sent: true, emailLogId: row && row.id, recipientEmail: to };
  } catch (err) {
    const errMsg = err && err.code === 'EMAIL_NOT_CONFIGURED' ? 'EMAIL_NOT_CONFIGURED' : String((err && err.message) || 'unknown');
    // Re-review of #912 (n4) — only the caller that watches the acceptance (the dates-taken notice) gets it; every
    // other send keeps its `failed` trace, as before.
    if (accepted && onAccepted) return { sent: false, accepted: true, reason: errMsg };
    logModel.insert({
      templateId: template.id, reservationId: reservation.id, status: 'failed',
      errorMessage: errMsg, renderedSubject: subject, renderedBody: body, recipientEmail: to, occurrenceKey,
    });
    return { sent: false, reason: errMsg };
  }
}

/**
 * Curry the dependencies into a `sendConfirmation(reservationId)` function suitable for
 * `runPaymentPoll({ sendConfirmation })`.
 *
 * The confirmation is mail 1 of the guest email sequence (specs/emails/guest-email-sequence.md rule 2): it
 * goes through the same eligibility (direct channels, start date) and the same ledger as the daily
 * pass, so the webhook, the poll and the 08:00 pass racing on one payment send it once.
 * `ledger` / `preferences` are injectable for tests; production uses the default models.
 */
function buildConfirmationSender({ database, templatesModel, logModel, settingsModel, emailServiceFactory, ledger, preferences }) {
  return async (reservationId) => {
    const reservation = database.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(reservationId));
    if (!reservation) return { sent: false, reason: 'no-reservation' };
    const client = reservation.clientId ? database.prepare('SELECT * FROM clients WHERE id = ?').get(reservation.clientId) : null;
    const startDate = settingsModel.read().guestSequenceStartDate || null;
    const plan = planStayMails({ reservation, client, startDate }).find((p) => p.stableKey === MAIL.CONFIRMATION);
    if (plan.blocked) return { sent: false, reason: plan.blocked };
    return sendSequenceMail({
      database, templatesModel, logModel, settingsModel, emailServiceFactory,
      ledger: ledger || require('../../emails/models/guestEmailSendsModel'),
      preferences: preferences || require('../../emails/models/emailPreferencesModel'),
    }, plan);
  };
}

/**
 * Same confirmation sender, gated by the confirmation template's own mode
 * (specs/emails/no-automatic-email-without-approval.md §3 rule 4, specs/settings/settings-rationalization.md rule 17b).
 *
 * A confirmed online payment is not an operator action — nobody read that email before it left. So:
 *   template « auto »   → send immediately;
 *   template « manual » → send nothing and queue the (template, reservation) pair, which puts the
 *                         confirmation in « Emails à envoyer » for the operator to review and send.
 *
 * `queueModel.add` is idempotent (INSERT OR IGNORE), so the webhook and the poll cron racing on the
 * same payment propose it once. Never throws: an email must not break a payment flow.
 */
function buildGatedConfirmationSender({
  database, templatesModel, logModel, settingsModel, emailServiceFactory, queueModel,
  stableKey = 'reservation_confirmation', onQueueError, ledger, preferences,
}) {
  const send = buildConfirmationSender({
    database, templatesModel, logModel, settingsModel, emailServiceFactory, ledger, preferences,
  });
  return async (reservationId) => {
    if (stableKeyAutoSends(templatesModel, stableKey)) {
      try {
        return await send(reservationId);
      } catch (err) {
        if (onQueueError) onQueueError(err);
        return { sent: false, reason: 'send-failed' };
      }
    }
    try {
      const template = templatesModel.findByStableKey(stableKey);
      // No template, or the operator disabled it → nothing to propose. Mirrors the `no-template`
      // early return of the sender: a disabled template is a deliberate « don't send this ».
      if (!template || !template.enabled) return { sent: false, reason: 'no-template' };
      queueModel.add(template.id, Number(reservationId));
      return { sent: false, reason: 'template-manual', queued: true };
    } catch (err) {
      if (onQueueError) onQueueError(err);
      return { sent: false, reason: 'queue-failed' };
    }
  };
}

/**
 * The gated sender of a stay's event e-mail that is not part of the guest sequence — « Solde reçu » after an online
 * balance (specs/payments/online-payment-notices.md rule 7), the confirmation of a devis converted by hand (rule 8
 * goes through `buildGatedConfirmationSender` instead). Same gate as the confirmation: sent at once when the template
 * is `auto`, otherwise proposed in « Emails à envoyer » (idempotent). Never throws.
 */
function buildGatedStayMailSender({
  database, templatesModel, logModel, settingsModel, emailServiceFactory, queueModel, stableKey, onQueueError,
}) {
  // One receipt per stay: two payments settling it at once (a webhook and a poll) must not both mail the guest.
  const inFlight = new Set();
  return async (reservationId) => {
    const key = Number(reservationId);
    try {
      if (stableKeyAutoSends(templatesModel, stableKey)) {
        const template = templatesModel.findByStableKey(stableKey);
        if (inFlight.has(key)) return { sent: false, reason: 'already-sending' };
        if (logModel.existsFor && logModel.existsFor(template.id, key, ['sent'])) return { sent: false, reason: 'already-sent' };
        inFlight.add(key);
        try {
          return await sendReservationTemplateEmail({
            database, templatesModel, logModel, settingsModel, emailServiceFactory, reservationId, stableKey,
          });
        } finally {
          inFlight.delete(key);
        }
      }
      const template = templatesModel.findByStableKey(stableKey);
      if (!template || !template.enabled) return { sent: false, reason: 'no-template' };
      queueModel.add(template.id, key);
      return { sent: false, reason: 'template-manual', queued: true };
    } catch (err) {
      if (onQueueError) onQueueError(err);
      return { sent: false, reason: 'send-failed' };
    }
  };
}

module.exports = { sendReservationTemplateEmail, buildConfirmationSender, buildGatedConfirmationSender, buildGatedStayMailSender };
