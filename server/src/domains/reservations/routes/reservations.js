const router = require('express').Router();
const readController = require('../controllers/reservationsReadController');
const quoteController = require('../controllers/reservationsQuoteController');
const createController = require('../controllers/reservationsCreateController');
const updateController = require('../controllers/reservationsUpdateController');
const paymentController = require('../controllers/reservationsPaymentController');
const arrivalPaymentController = require('../controllers/reservationsArrivalPaymentController');
const lifecycleController = require('../controllers/reservationsLifecycleController');
const cancellationController = require('../controllers/reservationCancellationController');
const upcomingController = require('../controllers/upcomingReservationsController');
const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const { isReceptionOnly } = require('../../settings/constants/roles');
const db = require('../../../database');
const { guardReadOnly, guardNotDevis } = require('../utils/reservationReadOnly');
const { ficheVersionHeaders } = require('../utils/ficheVersionHeaders');

// The handlers of the domains above are the port's functions, which reach them when a request arrives, not when the router is built.
const refundsController = { list: financePort.listRefunds, create: financePort.createRefund, preview: financePort.previewRefund, remove: financePort.removeRefund };
const installmentsController = { put: paymentsPort.putInstallments, remove: paymentsPort.removeInstallments, markPaid: paymentsPort.markInstallmentPaid };
const platformPenalties = {
  list: financePort.listPlatformPenalties,
  preview: financePort.previewPlatformPenalty,
  declare: financePort.declarePlatformPenalty,
  remove: financePort.removePlatformPenalty,
};
const settlementsController = {
  collectRemainder: paymentsPort.collectRemainder, modify: paymentsPort.modifySettlement, takeBackCheque: paymentsPort.takeBackCheque,
};
const platformStatementController = { update: financePort.updatePlatformStatement, preview: financePort.previewPlatformStatement };

// A duplicate set aside takes no write (specs/planning/calendar-property-parity.md rule 22); a cancelled stay keeps the
// writes its history needs (refunds, the plan it was cancelled with).
const noWriteOnDuplicate = guardReadOnly(db, { cancelled: false });
const noWriteOnClosedStay = guardReadOnly(db, { cancelled: true });
// specs/tech/reservations-backend-mvc.md rule 25 — a devis id is not a stay: its writes go through /devis/:id.
const notDevis = guardNotDevis(db);

// specs/tech/reservations-backend-mvc.md rule 20 — a write on /reservations/undefined/… is a stay that does not exist.
const stayId = (req, res, next) => (/^[1-9]\d*$/.test(req.params.id) ? next() : res.status(404).json({ error: 'Réservation non trouvée' }));

// Reception sees no money (specs/sas/reception-role-checkin-only.md): the plan is never theirs to change.
const notReception = (handler) => (req, res) => (isReceptionOnly(req.user)
  ? res.status(403).json({ error: 'FORBIDDEN' })
  : handler(req, res));

// Thin routes: wire HTTP verbs/paths to controller methods. All logic lives in the controller,
// model (DB), and utils (occupancy / audit / bed distribution).
// The open fiche follows its own writes (specs/reservations/reservation-fiche-concurrency.md rule 4).
router.use('/:id', ficheVersionHeaders());

router.post('/suggest-beds', readController.suggestBeds);
router.post('/platform-commission', readController.platformCommission);
// « Nouvelle note » total (specs/sas/mid-stay-notes.md rule 22) — before '/:id'.
router.post('/mid-stay-note/preview', readController.previewMidStayNote);
router.get('/', readController.list);
// MUST stay before '/:id' — otherwise Express matches `:id = 'search'`.
router.get('/search', readController.search);
// « Réservations à venir » in one call (specs/planning/upcoming-reservations-cards.md rule 6) — also before '/:id'.
router.get('/upcoming', upcomingController.upcoming);
router.get('/occupied-dates/:propertyId', readController.occupiedDates);
router.get('/:id', readController.getById);
router.get('/:id/history', readController.getHistory);
// Remboursements (specs/payments/reservation-refunds.md §4.3). Admin-only through the standard role guard;
// deliberately reachable on a past-locked reservation — an early departure is discovered after the stay.
router.get('/:id/refunds', refundsController.list);
router.post('/:id/refunds/preview', stayId, noWriteOnDuplicate, refundsController.preview);
router.post('/:id/refunds', stayId, noWriteOnDuplicate, refundsController.create);
router.delete('/:id/refunds/:refundId', stayId, noWriteOnDuplicate, refundsController.remove);
// Vente d'un produit sur un séjour existant (specs/pricing/pricing-components.md §4.3, rules 27-31, 37, 39).
const extraSalesController = require('../controllers/extraSalesController');
router.get('/:id/sale-detail', stayId, extraSalesController.saleDetail);
router.post('/:id/extras/quote', stayId, notDevis, noWriteOnClosedStay, notReception(extraSalesController.quote));
router.post('/:id/extras', stayId, notDevis, noWriteOnClosedStay, notReception(extraSalesController.sell));
router.patch('/:id/extras/:ref', stayId, notDevis, noWriteOnClosedStay, notReception(extraSalesController.patchLine));
router.delete('/:id/extras/:ref', stayId, notDevis, noWriteOnClosedStay, notReception(extraSalesController.removeLine));
// Remboursements à faire (specs/pricing/pricing-components.md rule 75) : clore une ligne « À rembourser ».
router.patch('/:id/refund-obligations/:oid', stayId, financePort.closeRefundObligation);
// Annulation d'un séjour (specs/payments/payment-schedule-and-cancellation.md §3.5). Operator-confirmed only —
// nothing in GuestFlow cancels a stay on its own.
router.post('/:id/cancel', stayId, noWriteOnDuplicate, cancellationController.cancel);
// What the cancel would keep and write off, from the same figures (specs/payments/payment-schedule-and-cancellation.md rule 60).
router.get('/:id/cancel-preview', stayId, noWriteOnDuplicate, cancellationController.preview);
// « Rétablir » a duplicate set aside (specs/planning/calendar-property-parity.md rule 22). Admin-only through the role guard.
router.post('/:id/restore', stayId, lifecycleController.restoreSuperseded);
// « Écarter comme doublon » (loop r1 prod-data-2): the stay becomes the copy of the one other stay on its nights. Admin-only through the role guard.
router.post('/:id/set-aside', stayId, noWriteOnDuplicate, lifecycleController.setAsideAsDuplicate);
// Échéancier d'une réservation directe (specs/payments/direct-installments.md §4.3).
router.put('/:id/installments', stayId, noWriteOnDuplicate, notReception(installmentsController.put));
router.delete('/:id/installments', stayId, notDevis, noWriteOnDuplicate, notReception(installmentsController.remove));
router.post('/:id/installments/:installmentId/payment', stayId, noWriteOnDuplicate, notReception(installmentsController.markPaid));

// Pénalités plateforme (specs/accounting/reconciliation-assisted-matching.md §4.3).
const send = (res, answer) => res.status(answer.status).json(answer.body);
router.get('/:id/platform-penalties', notReception((req, res) => send(res, platformPenalties.list(req.params.id))));
router.post('/:id/platform-penalties/preview', stayId, notDevis, notReception((req, res) => send(res, platformPenalties.preview(req.params.id, req.body))));
router.post('/:id/platform-penalties', stayId, notDevis, noWriteOnDuplicate, notReception((req, res) => send(res, platformPenalties.declare(req.params.id, req.body, req.user))));
router.delete('/:id/platform-penalties/:penaltyId', stayId, notDevis, noWriteOnDuplicate, notReception((req, res) => send(res, platformPenalties.remove(req.params.id, req.params.penaltyId))));
router.post('/calculate-price', quoteController.calculatePrice);
router.post('/', createController.create);
router.put('/:id', stayId, notDevis, updateController.update);
router.patch('/:id/payment', stayId, notDevis, paymentController.updatePayment);
// specs/platforms/platform-statement-after-payout.md §4.3 — the platform's statement on a received payout or a locked fiche.
router.patch('/:id/platform-statement', stayId, notDevis, noWriteOnDuplicate, notReception(platformStatementController.update));
router.post('/:id/platform-statement/preview', stayId, notDevis, noWriteOnDuplicate, notReception(platformStatementController.preview));
// specs/payments/single-payment-from-the-fiche.md §4.3 — record (or undo) the single arrival payment
// without running the SAS: `{ mode: 'card' | 'cash' | 'undo', date }`.
router.post('/:id/arrival-payment', stayId, notDevis, noWriteOnClosedStay, arrivalPaymentController.settleArrivalPayment);
// specs/payments/mixed-method-payments.md §4.3 — collect the reste of a split payment, or correct one.
router.post('/:id/settlements', stayId, notDevis, noWriteOnClosedStay, notReception(settlementsController.collectRemainder));
router.put('/:id/settlements/:settlementId', stayId, notDevis, noWriteOnClosedStay, notReception(settlementsController.modify));
router.delete('/:id/settlements/:settlementId/cheque', stayId, notDevis, noWriteOnDuplicate, notReception(settlementsController.takeBackCheque));
router.delete('/:id', stayId, lifecycleController.remove);

module.exports = router;

// Backward-compatible test surface (helpers now live in utils; re-exported so existing tests pass).
const { buildOccupiedDatesFromReservations, getNightBlocksFromTimes } = require('../utils/occupancy');
const { computeNextIcalSyncLocked, inferCustomAccommodationPrice } = require('../../pricing/utils/reservationHelpers');
const { suggestBedDistribution } = require('../utils/bedDistribution');
module.exports.__test = {
  buildOccupiedDatesFromReservations,
  computeNextIcalSyncLocked,
  inferCustomAccommodationPrice,
  getNightBlocksFromTimes,
  suggestBedDistribution,
};
