/**
 * Shared wiring for the PAID-link effect (specs/site/public-online-payment.md §3/§3bis). Builds the deps
 * object consumed by `processPaidLink` / `runPaymentPoll` — used identically by the cron poll, the
 * on-demand status poll and the Qonto webhook, so the confirmation + conflict behaviour is one code
 * path everywhere. Bound to the real models (the unit tests inject their own stubs instead).
 */

const database = require('../../../database');
const devisModel = require('../../devis/models/devisModel');
const paymentLinksModel = require('../models/paymentLinksModel');
const reservationsModel = require('../../reservations/models/reservationsModel');
const emailTemplatesModel = require('../../emails/models/emailTemplatesModel');
const emailLogModel = require('../../emails/models/emailLogModel');
const settingsModel = require('../../settings/models/settingsModel');
const { createEmailService } = require('../../settings/utils/emailService');
const { buildGatedConfirmationSender, buildGatedStayMailSender } = require('../../reservations/utils/reservationEmailSender');
const emailManualQueueModel = require('../../emails/models/emailManualQueueModel');
const notificationService = require('../../emails/utils/notificationService');
const staySeams = require('../../reservations/utils/staySeams');
const paymentEffectDepsModel = require('../models/paymentEffectDepsModel');

// Confirmation email for a just-paid reservation. Gated by the master switch: when automatic
// sending is off it is queued for the operator instead of mailed
// (specs/emails/no-automatic-email-without-approval.md §3 rule 4).
const sendConfirmation = buildGatedConfirmationSender({
  database, templatesModel: emailTemplatesModel, logModel: emailLogModel,
  settingsModel, emailServiceFactory: createEmailService,
  queueModel: emailManualQueueModel,
  onQueueError: (err) => console.error('[payments] could not queue the confirmation email:', err && err.message ? err.message : err),
});

// specs/payments/online-payment-notices.md rule 7 — the receipt of an online balance, gated by its own template's mode.
const sendBalanceReceived = buildGatedStayMailSender({
  database, templatesModel: emailTemplatesModel, logModel: emailLogModel,
  settingsModel, emailServiceFactory: createEmailService,
  queueModel: emailManualQueueModel,
  stableKey: 'balance_received',
  onQueueError: (err) => console.error('[payments] could not send or queue the balance receipt:', err && err.message ? err.message : err),
});

// specs/payments/online-payment-notices.md rules 1-3 — the operator learns an online payment without opening the fiche.
const notifyPaymentReceived = async (link) => {
  const found = require('./paymentsReceived').noticeOf(database, link);
  if (found) await notificationService.notifyOperator(found.notice);
};

// Dates no longer free for a just-confirmed reservation? Re-uses the authoritative availability check,
// excluding the reservation itself; `allowPastDates` so only the OVERLAP rule (not the past guard) flags.
// A composed stay (domain-privatization rule 29) is also judged on its non-lead properties.
// `conflictCheckerFor(db)` builds the same check on another database (the unit suites' in-memory one).
function conflictCheckerFor(db, model = reservationsModel.create(db)) {
  return function check({ reservationId }) {
    const r = paymentEffectDepsModel.findReservationsById(db, Number(reservationId));
    if (!r) return false;
    const res = model.validateAvailability(
      r.propertyId, r.startDate, r.endDate, r.checkInTime, r.checkOutTime, Number(reservationId), {}, { allowPastDates: true },
    );
    return Boolean(res && res.error) || Boolean(staySeams.storedConflictOf(r));
  };
}
const checkConflict = conflictCheckerFor(database, reservationsModel);

function buildPaymentEffectDeps() {
  return {
    database,
    devisModel,
    paymentLinksModel,
    sendConfirmation,
    checkConflict,
    notifyConflict: (reservationId) => notificationService.notifyBookingConflict(reservationId),
    notifyPaymentReceived,
    sendBalanceReceived,
    notifyPaidAfterCancel: (link, options) => notificationService.notifyPaidAfterCancel(link, options),
    notifyDeactivationStuck: (link, options) => notificationService.notifyDeactivationStuck(link, options),
    notifyPaymentInFlight: (link) => notificationService.notifyPaymentInFlight(link),
  };
}

module.exports = { buildPaymentEffectDeps, checkConflict, conflictCheckerFor };
