/**
 * The two mails of the installments (specs/payments/quote-full-or-installments.md rules 24-29): `installment_upcoming` 7 days before each unpaid installment
 * but the Acompte, `installment_overdue` 3 days after the due date of one still unpaid. Run by the 08:00 pass, AFTER the morning bank read and the automatic
 * reconciliation (a transfer that arrived overnight must not be chased).
 *
 *   planNotices({ database, today })        pure-ish: what is due today, from the plan's rows — no send, no write
 *   runInstallmentNotices(deps, { today })  `auto` template: sends once per installment (the reminder: per due date) (ledger), the Qonto link made at the send
 *                                           (`ensureInstallmentLink`) beside the transfer block; `manual` template: the entry waits in « à valider »
 *   syncQueue(deps, { today })              the « Manuel » half alone (the pending list calls it, so the queue fills without the 08:00 timer)
 *
 * Not sent: the installment is paid, the stay cancelled or not direct, the guest has arrived, the plan was removed. The notice is sent once per installment
 * whatever becomes of its date (a moved date past today+7 is simply not yet due); the reminder is armed again by a new due date. A mail the operator sent by hand
 * from « à valider » counts as sent, in the pass and in the queue.
 */

const { INSTALLMENT_NOTICE_KEYS } = require('../../emails/utils/defaultEmailTemplatesRegistry');
const { templateAutoSends } = require('../../emails/utils/autoSendPolicy');
const { addDaysToIsoDate } = require('../../devis/utils/devisHelpers');
const { todayIso } = require('../../../shared/localDate');
const { registerDirectChannelSql } = require('../../calendar/utils/platformNameFormat');

const UPCOMING_DAYS = 7;
const OVERDUE_DAYS = 3;
// A reminder is for the days that follow the 3rd day: a server that was down catches up for 3 days, never chases an old plan.
const OVERDUE_CATCH_UP_DAYS = 3;

const occurrenceKeyOf = (installmentId) => `installment:${installmentId}`;
// Rule 27 — the notice is once per installment, whatever becomes of its date; the reminder re-arms on a new due date.
const dedupKeyOf = (stableKey, installmentId, dueDate) => (stableKey === 'installment_upcoming'
  ? `installment-${installmentId}:${stableKey}`
  : `installment-${installmentId}:${stableKey}:${dueDate}`);

/**
 * Was this entry already mailed — by the pass or by hand from « à valider » (an `email_log` row of the same template and installment)? The notice: ever.
 * The reminder: since its day (`due + 3`), so a due date moved later asks for a new one while the one already sent stays sent.
 */
function alreadyMailed(database, template, entry) {
  const since = entry.stableKey === 'installment_overdue' ? addDaysToIsoDate(entry.dueDate, OVERDUE_DAYS) : null;
  return Boolean(database.prepare(
    `SELECT 1 FROM email_log WHERE templateId = ? AND reservationId = ? AND occurrenceKey = ? AND status IN ('sent', 'acknowledged-skip')${since ? ' AND date(sentAt) >= date(?)' : ''} LIMIT 1`,
  ).get(...[template.id, entry.reservationId, entry.occurrenceKey, ...(since ? [since] : [])]));
}

/** @returns {Array<{ stableKey, reservationId, installmentId, number, dueDate, dedupKey, occurrenceKey }>} */
function planNotices({ database, today }) {
  registerDirectChannelSql(database);
  const rows = database.prepare(`
    SELECT i.id, i.reservationId, i.number, i.dueDate
      FROM reservation_installments i
      JOIN reservations r ON r.id = i.reservationId
     WHERE i.paid = 0 AND COALESCE(r.kind, 'reservation') = 'reservation' AND r.cancelledAt IS NULL
       AND is_direct_channel(r.platform) = 1 AND date(r.startDate) > date(?)
     ORDER BY i.reservationId, i.number`).all(today);
  const out = [];
  rows.forEach((row) => {
    const due = String(row.dueDate).slice(0, 10);
    const base = { reservationId: row.reservationId, installmentId: row.id, number: row.number, dueDate: due, occurrenceKey: occurrenceKeyOf(row.id) };
    if (row.number >= 2 && addDaysToIsoDate(due, -UPCOMING_DAYS) <= today && today < due) {
      out.push({ ...base, stableKey: 'installment_upcoming', dedupKey: dedupKeyOf('installment_upcoming', row.id, due) });
    }
    const overdueFrom = addDaysToIsoDate(due, OVERDUE_DAYS);
    if (overdueFrom <= today && today <= addDaysToIsoDate(overdueFrom, OVERDUE_CATCH_UP_DAYS)) {
      out.push({ ...base, stableKey: 'installment_overdue', dedupKey: dedupKeyOf('installment_overdue', row.id, due) });
    }
  });
  return out;
}

/** The manual half: entries waiting in « à valider », and the ones that no longer stand (paid, plan removed, arrived) leaving it. */
function syncQueue({ database, templatesModel, logModel, queueModel }, { today = todayIso() } = {}) {
  const templates = INSTALLMENT_NOTICE_KEYS.map((key) => templatesModel.findByStableKey(key)).filter(Boolean);
  const manual = templates.filter((t) => t.enabled && !templateAutoSends(t));
  const planned = planNotices({ database, today });
  let queued = 0;
  manual.forEach((template) => {
    planned.filter((e) => e.stableKey === template.stableKey).forEach((entry) => {
      if (alreadyMailed(database, template, entry)) return;
      if (queueModel.add(template.id, entry.reservationId, entry.occurrenceKey)) queued += 1;
    });
  });
  // An entry whose installment is paid, gone, or whose guest arrived leaves the queue (an automatic template has none).
  const standing = new Set(planned.map((e) => `${e.stableKey}|${e.reservationId}|${e.occurrenceKey}`));
  let pruned = 0;
  templates.forEach((template) => {
    database.prepare('SELECT reservationId, occurrenceKey FROM email_manual_queue WHERE templateId = ?').all(template.id).forEach((row) => {
      if (!/^installment:\d+$/.test(row.occurrenceKey)) return;
      const keep = manual.includes(template) && standing.has(`${template.stableKey}|${row.reservationId}|${row.occurrenceKey}`);
      if (!keep && queueModel.remove(template.id, row.reservationId, row.occurrenceKey)) pruned += 1;
    });
  });
  return { queued, pruned };
}

/**
 * @param {object} deps { database, templatesModel, logModel, ledger, queueModel, sendNotice }
 *   `sendNotice(entry) → Promise<{ sent, reason?, emailLogId?, recipientEmail? }>` makes the link and sends the template (default: `defaultSendNotice`, whose `ensureLink` is injectable)
 */
async function runInstallmentNotices(deps, { today = todayIso() } = {}) {
  const { database, templatesModel, ledger } = deps;
  const sendNotice = deps.sendNotice || defaultSendNotice(deps);
  const queue = syncQueue(deps, { today });
  const auto = new Set(INSTALLMENT_NOTICE_KEYS.filter((key) => {
    const template = templatesModel.findByStableKey(key);
    return template && template.enabled && templateAutoSends(template);
  }));
  const results = [];
  let sent = 0;
  let failed = 0;
  for (const entry of planNotices({ database, today }).filter((e) => auto.has(e.stableKey))) {
    if (alreadyMailed(database, templatesModel.findByStableKey(entry.stableKey), entry)) continue;
    if (!ledger.claim({ dedupKey: entry.dedupKey, stableKey: entry.stableKey, reservationId: entry.reservationId })) continue;
    let outcome;
    try { outcome = await sendNotice(entry); } catch (err) { outcome = { sent: false, reason: String((err && (err.message || err.error)) || 'unknown') }; }
    if (outcome.sent) {
      ledger.markSent(entry.dedupKey, { recipientEmail: outcome.recipientEmail || '', emailLogId: outcome.emailLogId || null });
      sent += 1;
    } else {
      ledger.markFailed(entry.dedupKey, outcome.reason || 'unknown');
      failed += 1;
    }
    results.push({ dedupKey: entry.dedupKey, ...outcome });
  }
  return { sent, failed, queued: queue.queued, pruned: queue.pruned, results };
}

/** The link of the installment (reused or minted: rule 28), then the template with its transfer block. A refused link never holds the mail back. */
function defaultSendNotice({ database, templatesModel, logModel, settingsModel, emailServiceFactory, ensureLink = null }) {
  return async (entry) => {
    const { sendReservationTemplateEmail } = require('../../reservations/utils/reservationEmailSender');
    const { requestContext } = require('./installmentPlan');
    const installmentsModel = require('../models/installmentsModel');
    let link = null;
    try {
      const mint = ensureLink || (require('./paymentProviders').active()
        ? (reservationId, installmentId) => require('../controllers/paymentsController').ensureInstallmentLinkFor(reservationId, installmentId) : null);
      link = mint ? await mint(entry.reservationId, entry.installmentId) : null;
    } catch (err) {
      console.warn(`[installment-notice] no link for installment ${entry.installmentId}:`, (err && (err.message || err.error)) || err); // eslint-disable-line no-console
    }
    const installment = installmentsModel.findById(entry.installmentId);
    const plan = installmentsModel.listFor(entry.reservationId);
    const result = await sendReservationTemplateEmail({
      database, templatesModel, logModel, settingsModel, emailServiceFactory,
      reservationId: entry.reservationId, stableKey: entry.stableKey,
      installment: requestContext(installment, plan), occurrenceKey: entry.occurrenceKey,
      extraContext: link ? {
        vars: { paymentLink: link.url },
        amounts: { paymentAmount: Number(link.amountCents || 0) / 100 },
        dates: { paymentLinkValidUntil: link.expiresAt },
        flags: { hasPaymentLink: true, hasPaymentLinkValidUntil: Boolean(link.expiresAt) },
      } : { flags: { hasPaymentLink: false } },
    });
    return result;
  };
}

module.exports = {
  planNotices, syncQueue, runInstallmentNotices, defaultSendNotice, UPCOMING_DAYS, OVERDUE_DAYS, OVERDUE_CATCH_UP_DAYS,
};
