/**
 * Shared wiring for the PAID-link effect (specs/site/public-online-payment.md §3/§3bis). Builds the deps
 * object consumed by `processPaidLink` / `runPaymentPoll` — used identically by the cron poll, the
 * on-demand status poll and the Qonto webhook, so the confirmation + conflict behaviour is one code
 * path everywhere. Bound to the real models (the unit tests inject their own stubs instead).
 */

const database = require('../../../database');
const devis = require('../ports/devis');
const emails = require('../ports/emails');
const paymentLinksModel = require('../models/paymentLinksModel');
const reservationsModel = require('../../reservations/models/reservationsModel');
const staySeams = require('../../reservations/utils/staySeams');
const { getNightBlocksFromTimes } = require('../../reservations/utils/occupancy');
const paymentEffectDepsModel = require('../models/paymentEffectDepsModel');

// Confirmation email for a just-paid reservation. Gated by the master switch: when automatic
// sending is off it is queued for the operator instead of mailed
// (specs/emails/no-automatic-email-without-approval.md §3 rule 4). Built once by the composition root (`ports/emails`).
const sendConfirmation = (reservationId) => emails.sendPaidConfirmation(reservationId);

// specs/payments/online-payment-notices.md rule 7 — the receipt of an online balance, gated by its own template's mode.
const sendBalanceReceived = (reservationId) => emails.sendBalanceReceived(reservationId);

// specs/payments/online-payment-notices.md rules 1-3 — the operator learns an online payment without opening the fiche.
const notifyPaymentReceived = async (link) => {
  const found = require('./paymentsReceived').noticeOf(database, link);
  if (found) await emails.notifyOperator(found.notice);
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
      r.propertyId, r.startDate, r.endDate, r.checkInTime, r.checkOutTime, Number(reservationId), getNightBlocksFromTimes(r.checkInTime, r.checkOutTime), { allowPastDates: true },
    );
    return Boolean(res && res.error) || Boolean(staySeams.storedConflictOf(r));
  };
}
const checkConflict = conflictCheckerFor(database, reservationsModel);

function buildPaymentEffectDeps() {
  return {
    database,
    devisModel: { convertToReservation: devis.convertToReservation },
    paymentLinksModel,
    sendConfirmation,
    checkConflict,
    notifyConflict: (reservationId) => emails.notifyBookingConflict(reservationId),
    notifyPaymentReceived,
    sendBalanceReceived,
    notifyPaidAfterCancel: (link, options) => emails.notifyPaidAfterCancel(link, options),
    notifyDeactivationStuck: (link, options) => emails.notifyDeactivationStuck(link, options),
    notifyPaymentInFlight: (link) => emails.notifyPaymentInFlight(link),
  };
}

module.exports = { buildPaymentEffectDeps, checkConflict, conflictCheckerFor };
