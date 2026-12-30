/**
 * Dashboard routes.
 *
 * Mounted at /api/dashboard. Auth + role gating come from the global pipeline in index.js.
 * Domain links:
 *  - specs/platforms/ical-sync-override-locked-dates.md §4.3 (ical-date-drift)
 */

const router = require('express').Router();
const controller = require('../controllers/dashboardController');
const db = require('../../../database');
const vatRegimeModel = require('../../finance/models/vatRegimeModel');
const { franchiseApplies } = require('../../settings/utils/vatFranchise');
const { guardReadOnly } = require('../../reservations/utils/reservationReadOnly');

// specs/planning/dashboard-day-strip-and-key-figures.md rule 10 — the home's two month figures, read from the finance dashboard.
// Admin only: the reception allowlist is deny-by-default, so this read is already out of that role's reach.
router.get('/key-figures', require('../controllers/keyFiguresController').get);

router.get('/ical-date-drift', controller.icalDateDrift);
router.post('/ical-date-drift/:id/approve', controller.approveIcalDateDrift);
router.post('/ical-date-drift/:id/reject', controller.rejectIcalDateDrift);

// specs/platforms/ical-date-change-auto-approval.md rule 11 — the platform amounts to update after a date change.
router.get('/amounts-to-update', controller.amountsToUpdate);
router.post('/amounts-to-update/:reservationId/done', controller.markAmountsToUpdateDone);

router.get('/ical-cancellation', controller.icalCancellation);
router.post('/ical-cancellation/:id/approve', controller.approveIcalCancellation);
router.post('/ical-cancellation/:id/reject', controller.rejectIcalCancellation);

// specs/planning/dashboard-ical-new-reservations.md — read-only card listing the last 24 hours' reservations.
router.get('/new-reservations', controller.newReservations);

// specs/payments/online-payment-notices.md rule 5 — read-only card listing the last 24 hours' online payments.
router.get('/payments-received', controller.paymentsReceived);

// specs/payments/quote-full-or-installments.md rules 18-20 — the devis a payment confirmed, and the transfers to attach to a devis.
router.get('/devis-confirmed', controller.devisConfirmed);
router.get('/devis-transfer-to-link', controller.devisTransferToLink);

// specs/reservations/reservation-number-and-search.md rule 15 — stays numbered by the boot repair, until checked.
router.get('/repaired-reservation-numbers', controller.repairedReservationNumbers);
router.post('/repaired-reservation-numbers/:id/acknowledge', controller.acknowledgeRepairedReservationNumber);

// specs/payments/payment-link-lifecycle.md rule 43 — the stays whose dates another stay took, until « Vu ».
router.get('/dates-taken', controller.datesTaken);
router.post('/dates-taken/:id/acknowledge', controller.acknowledgeDatesTaken);

// Échéances de paiement (specs/payments/payment-schedule-and-cancellation.md §3.4). Admin-only: the reception
// allowlist is deny-by-default, so these three are already out of that role's reach.
router.get('/payment-deadlines', controller.paymentDeadlines);
// A duplicate set aside is never snoozed nor reminded; a cancelled stay is not reminded either
// (specs/planning/calendar-property-parity.md rule 25).
router.post('/payment-deadlines/:id/snooze', guardReadOnly(db, { cancelled: false }), controller.snoozePaymentDeadline);
router.post('/payment-deadlines/:id/remind', guardReadOnly(db, { cancelled: true }), controller.remindPaymentDeadline);

// specs/payments/cheque-planned-bank-date.md rule 25 — the cheques to take to the bank: the home card reads its list here, and « À traiter »
// its count. Admin only, like the sibling payment cards: the reception allowlist is deny-by-default.
const chequesToDeposit = require('../controllers/chequesToDepositController');
router.get('/cheques-to-deposit', chequesToDeposit.get);

// specs/platforms/mail-intake-on-ical-arrival.md rules 7-10 — the iCal stays nobody filled. Admin only.
const unfilledStays = require('../controllers/unfilledStaysController');
router.get('/unfilled-stays', unfilledStays.get);
router.post('/unfilled-stays/:reservationId/acknowledge', unfilledStays.acknowledge);

// « À traiter » and the pinned cards of the home (specs/planning/shell-and-home-day-first.md §3.B). Each core
// subject is read through the handler of its own card; the plugins add theirs with ctx.attention.
function coreAttentionSources() {
  const { ADMIN, userHasRole } = require('../../settings/constants/roles');
  const today = new Date();
  return [
    { key: 'payment-deadlines', rank: 20, handler: controller.paymentDeadlines },
    {
      key: 'vat-franchise',
      rank: 25,
      handler: require('../../finance/controllers/financeController').getVatFranchise,
      // Outside the franchise the subject does not exist: not even declared (specs/accounting/vat-optional-mode.md rule 44).
      skip: () => !franchiseApplies(vatRegimeModel.inForceBlock(db)),
    },
    { key: 'tourist-tax-declaration', rank: 30, handler: require('../../finance/controllers/touristTaxReportController').getDeclarationsDue },
    { key: 'cheques-to-deposit', rank: 22, handler: chequesToDeposit.get },
    { key: 'ical-date-drift', rank: 10, handler: controller.icalDateDrift },
    { key: 'amounts-to-update', rank: 15, handler: controller.amountsToUpdate },
    { key: 'unfilled-stays', rank: 17, handler: unfilledStays.get },
    { key: 'ical-cancellation', rank: 20, handler: controller.icalCancellation },
    {
      key: 'cancellation-compensations',
      rank: 30,
      handler: require('../../reservations/controllers/cancellationCompensationsController').list,
      // The pending list is global; the endpoint only needs a month for the received ones.
      query: () => ({ month: String(today.getMonth() + 1), year: String(today.getFullYear()) }),
    },
    {
      key: 'payment-deactivations',
      rank: 35,
      handler: require('../../payments/controllers/paymentDeactivationsAttentionController').handler(require('../../payments/models/paymentLinksModel')),
      skip: (req) => !userHasRole(req.user, ADMIN),
    },
    { key: 'repaired-reservation-numbers', rank: 40, handler: controller.repairedReservationNumbers },
    { key: 'dates-taken', rank: 25, handler: controller.datesTaken },
    { key: 'email-readiness', rank: 80, handler: require('../../emails/routes/emailReadiness').controller.get },
    { key: 'new-reservations', rank: 10, handler: controller.newReservations },
    { key: 'payments-received', rank: 12, handler: controller.paymentsReceived },
    { key: 'devis-confirmed', rank: 11, handler: controller.devisConfirmed },
    { key: 'devis-transfer-to-link', rank: 14, handler: controller.devisTransferToLink },
    { key: 'email-pending', rank: 30, handler: require('../../emails/routes/emails').controller.pending },
    {
      key: 'update-failed',
      rank: 38,
      handler: require('../../settings/controllers/systemController').getVersion,
      skip: (req) => !userHasRole(req.user, ADMIN),
    },
    { key: 'update-available', rank: 40, handler: require('../../settings/controllers/systemController').getVersion },
    {
      key: 'plugin-updates',
      rank: 41,
      handler: require('../../settings/controllers/systemController').getPluginUpdatesAttention,
      skip: (req) => !userHasRole(req.user, ADMIN),
    },
    {
      key: 'plugins-switched-off',
      rank: 45,
      handler: require('../../settings/controllers/pluginsAttentionController').handler(require('../../settings/models/pluginsModel'), require('../../settings/utils/pluginGovernance').isOperatorManaged),
      // Whoever cannot switch a plugin on has nothing to do with this line.
      skip: (req) => !userHasRole(req.user, ADMIN),
    },
    {
      key: 'two-factor',
      rank: 50,
      handler: require('../../settings/controllers/authController').twoFactorStatus,
      // A support session never sees the nudge (specs/hosting/hosting-h2-account-security.md rule 10).
      skip: (req) => Boolean(req.session && req.session.user && req.session.user.isSupport),
    },
  ];
}
// specs/payments/payment-link-lifecycle.md rule 67 — the owed deactivations the home's card lists, one row per link.
router.get('/payment-deactivations', require('../../payments/controllers/paymentDeactivationsAttentionController').handler(require('../../payments/models/paymentLinksModel')));
const attention = require('../controllers/dashboardAttentionController').buildController({ coreSources: coreAttentionSources });
router.get('/attention', attention.attention);

module.exports = router;
// Every core key must have a server summary and a client component (dashboard-attention-routes test).
module.exports.coreAttentionSources = coreAttentionSources;
