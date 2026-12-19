/**
 * Automatic-send policy — the single place that answers « may GuestFlow mail a guest with nobody in
 * the loop? » (specs/emails/no-automatic-email-without-approval.md §3 rule 1).
 *
 * Since specs/settings/settings-rationalization.md rule 17b there is no master switch any more: each template
 * decides with its own mode. A template sends by itself only when it is enabled AND in « auto »
 * mode; everything else is proposed in « E-mails à envoyer » and leaves on the operator's click.
 *
 * Callers, none of which re-reads a template's mode themselves:
 *   - `utils/emailAutoSendScheduler` — schedules the daily 08:00 pass only while one template is auto;
 *   - `utils/emailAutoSendRunner` / `utils/guestEmailSequenceRunner` — send the auto templates only;
 *   - `utils/reservationEmailSender` — the confirmation fired by a confirmed online payment.
 *
 * Operator-triggered sends (the « Envoyer » button, a payment request, a cancellation notice) never
 * consult this module: an explicit click IS the approval.
 *
 * Fails closed on purpose. A missing template, a partially-migrated row, a read that throws — all
 * resolve to `false`. The safe default is « ask me », never « mail the guest ».
 *
 * Named exceptions, all granted by Adrien (specs/emails/no-automatic-email-without-approval.md rule 11): the gift-voucher
 * receipt, `dates_unavailable_notice` (below), `balance_received` (specs/payments/online-payment-notices.md rule 7),
 * `site_quote` (specs/emails/site-quote-email.md rules 9, 14f: the devis PDF and payment link of a website request) and the two
 * installment mails `installment_upcoming` / `installment_overdue` (specs/payments/quote-full-or-installments.md rules 24-27, 2026-12-13) —
 * real `auto` modes, event-triggered, never sent by the date-driven pass; `site_quote` leaves from the website-booking plugin's
 * tick through `utils/siteQuoteMail`, the installment mails from the 08:00 pass through `utils/installmentNoticeRunner` (operator can set them « Manuel »).
 *
 * The exception of 2026-10-30 (specs/payments/payment-link-lifecycle.md rule 44): the guest whose
 * payment request lost its dates to another stay is told at once, without validation. It is not a mode:
 * the template stays `manual` in the database, this policy still answers `false` for it, and its only sender
 * is `utils/datesTakenNotice.js`, the one module that reads `AUTO_SEND_EXCEPTIONS` (a test pins it).
 */

const { PAYMENT_STABLE_KEYS, EVENT_TRIGGERED_STABLE_KEYS, INSTALLMENT_NOTICE_KEYS } = require('./defaultEmailTemplatesRegistry');

const AUTO_SEND_EXCEPTIONS = Object.freeze(['dates_unavailable_notice']);

function templateAutoSends(template) {
  try {
    if (!template) return false;
    // Rule 44 — whatever its stored mode, a template that asks for money is never sent by a cron.
    if (PAYMENT_STABLE_KEYS.includes(template.stableKey)) return false;
    // Rule 44 — the exception never sends through a cron either: its sender calls it by name.
    if (AUTO_SEND_EXCEPTIONS.includes(template.stableKey)) return false;
    const enabled = template.enabled === true || Number(template.enabled) === 1;
    return enabled && String(template.sendMode) === 'auto';
  } catch {
    return false;
  }
}

/** True when the template stored under `stableKey` sends by itself. */
function stableKeyAutoSends(templatesModel, stableKey) {
  try {
    return templateAutoSends(templatesModel.findByStableKey(stableKey));
  } catch {
    return false;
  }
}

/** True when at least one enabled template is in « auto » mode — the daily pass has work to do. */
function anyTemplateAutoSends(templatesModel) {
  try {
    // An event-triggered template leaves from its own sender, never from the daily pass: it does not arm it.
    // The installment mails are event-triggered for the date-driven pass but ride the 08:00 pass through their own runner: they arm it.
    return templatesModel.listEnabled().some((t) => templateAutoSends(t) && (!EVENT_TRIGGERED_STABLE_KEYS.includes(t.stableKey) || INSTALLMENT_NOTICE_KEYS.includes(t.stableKey)));
  } catch {
    return false;
  }
}

/** Rule 45 — the exception's mode is shown, never edited. */
function sendModeLocked(stableKey) {
  return AUTO_SEND_EXCEPTIONS.includes(String(stableKey || ''));
}

/** The keys the reservations' dates-taken sender may send without validation, read through `reservations/ports/emails.js`. */
const autoSendExceptions = () => AUTO_SEND_EXCEPTIONS;

module.exports = { templateAutoSends, stableKeyAutoSends, anyTemplateAutoSends, sendModeLocked, autoSendExceptions, AUTO_SEND_EXCEPTIONS };
