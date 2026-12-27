/**
 * Read endpoints of the reservations: lists, search, occupied dates, the fiche, its history, bed suggestions and previews.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const { platformDisplay } = require('../../catalogue/utils/platformDisplay');
const { localNow } = require('../../../shared/localDate');
const db = require('../../../database');
const { withComposedPropertyLabel } = require('../../catalogue/utils/stayComposers');
const { lineInputRefusal } = require('../../catalogue/utils/lineInputBounds');
const { positiveId, scalarQuery } = require('../../../shared/bodyText');
const { checkPlanningRange } = require('../../../shared/planningDateRange');
const { datesTakenMarker } = require('../utils/datesTaken');
const { buildOccupiedDatesFromReservations } = require('../utils/occupancy');
const { suggestBedDistribution } = require('../utils/bedDistribution');
const { statementCommission } = require('../utils/platformCommission');
const { planMidStayNote } = require('../utils/midStayNotePlan');
const calendarPort = require('../ports/calendar');
const reservationsModel = require('../models/reservationsModel');
const termsController = require('../../settings/controllers/termsController');
const insuranceOffer = require('../utils/insuranceOffer');
const resourceOffer = require('../../catalogue/utils/resourceOffer');
const { reservationBlocks } = require('../../settings/utils/pluginReservationBlocks');
const { isReceptionOnly } = require('../../settings/constants/roles');
const { toOccupancyRow } = require('../utils/upcomingArrivals');
const { heldOccupancyRows } = require('../utils/heldOccupancyRows');
const { toReceptionReservationView, toReceptionReservationList } = require('../utils/receptionView');
const { midStayNoteLocks } = require('../../pricing/utils/midStayExtras');
const { taxInComplementLockedReason } = require('../../pricing/utils/touristTaxFreeze');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { isGeneralDepositOff } = require('../../settings/utils/directPaymentPolicy');
const model = reservationsModel;
const { buildArrivalPaymentView } = require('./reservationsArrivalPaymentController');
const { depositDisabledLockedReasonOf, ledgerFor, storedHeadlineOf, storedSummaryOf } = require('./reservationsSupport');
const { storedOverpayment } = require('./reservationsOverpayment');

// ── Handlers ─────────────────────────────────────────────────────────────

function suggestBeds(req, res) {
  const propertyId = positiveId(req.body.propertyId);
  if (!propertyId) return res.status(400).json({ error: 'propertyId requis' });
  // specs/tech/reservations-backend-mvc.md rule 20 — the party, as on the save.
  const partyRefusal = lineInputRefusal({ adults: req.body.adults, children: req.body.children, teens: req.body.teens });
  if (partyRefusal) return res.status(400).json(partyRefusal);
  const property = model.getPropertyBeds(propertyId);
  if (!property) return res.status(404).json({ error: 'Logement non trouvé' });

  const suggestion = suggestBedDistribution({
    adults: req.body.adults,
    children: req.body.children,
    teens: req.body.teens,
    maxSingleBeds: property.singleBeds,
    maxDoubleBeds: property.doubleBeds,
  });
  return res.json({
    ...suggestion,
    maxSingleBeds: Number(property.singleBeds || 0),
    maxDoubleBeds: Number(property.doubleBeds || 0),
  });
}
// « Calculer la commission » of the fiche (specs/platforms/booking-extranet-intake.md §4.1): the rule lives here,
// the client only shows the figure.
// specs/sas/mid-stay-notes.md rule 22 — the « Nouvelle note » total while the operator ticks and adds:
// the dialog prints `items` and `total`, it computes nothing.
function previewMidStayNote(req, res) {
  const { opening, current, checkedKeys, reservationId } = req.body || {};
  // specs/sas/mid-stay-notes.md rule 23 (D19): no arrival marked, a sale joins the ordinary balance, so the note says so.
  const id = ['number', 'string'].includes(typeof reservationId) ? Number(reservationId) : NaN;
  const arrivalNotMarked = Number.isInteger(id) && id > 0 && model.arrivalBaselineNotDue(id);
  res.json({ ...planMidStayNote({ opening, current, checkedKeys }), arrivalNotMarked });
}
function platformCommission(req, res) {
  const { platform, gross, payout, touristTax, acompteCommission, expectedNet } = req.body || {};
  const commission = statementCommission({ platform, gross, payout, touristTax, acompteCommission });
  // specs/payments/reservation-payment-ledger.md rule 26 — « Marquer reçu » asks for the transfer: the gap with
  // the expected net and the commission it implies are worded here, the form only prints them.
  const hasExpected = expectedNet !== undefined && expectedNet !== null && expectedNet !== '';
  // Review of #727 (H-a) — without a known commission there is no expected net: the transfer is typed,
  // and the commission it implies is proposed from the gross.
  if (!hasExpected && req.body && req.body.forMark) {
    const p = Number(payout);
    if (payout === '' || payout == null || !Number.isFinite(p) || p <= 0) {
      return res.status(400).json({ error: 'Virement reçu : montant requis.' });
    }
    const fmt = require('../utils/reservationLedger').formatEuros;
    return res.json({
      commission, gap: null, gapLabel: null,
      commissionLabel: commission != null && commission > 0 ? `Commission solde → ${fmt(commission)}` : null,
    });
  }
  if (hasExpected) {
    const p = Number(payout);
    if (payout === '' || payout == null || !Number.isFinite(p) || p <= 0) {
      return res.status(400).json({ error: 'Virement reçu : montant requis.' });
    }
    const gap = round2(Number(expectedNet) - p);
    const fmt = require('../utils/reservationLedger').formatEuros;
    // Never a commission without the gross it is computed from, nor when the gap is the tourist tax
    // (a stay priced under the earlier tax convention): a commission is not the explanation then.
    const taxLike = [touristTax, req.body.taxEstimate].map((v) => round2(v)).filter((v) => v > 0);
    const gapIsTax = taxLike.some((t) => Math.abs(Math.abs(gap) - t) < 0.01);
    const none = Math.abs(gap) < 0.005;
    return res.json({
      commission,
      gap,
      gapLabel: none ? null : `Écart : ${fmt(gap)} avec le net attendu${gapIsTax ? ' (le montant de la taxe de séjour)' : ''}`,
      commissionLabel: commission == null || !(commission > 0) || none || gapIsTax ? null : `Commission solde → ${fmt(commission)}`,
    });
  }
  if (commission == null) return res.status(400).json({ error: 'Total facturé et virement requis' });
  return res.json({ commission });
}
function list(req, res) {
  const { propertyId, clientId, from, to } = scalarQuery(req.query);
  // specs/design-system/ui-review-2026-10-19-operations.md rule 15 — the display name the calendar prints.
  // specs/reservations/domain-privatization.md rule 23 — a privatization lists « Domaine entier » as its property.
  const occupancyOnly = req.query.view === 'occupancy' && !isReceptionOnly(req.user);
  const rows = withComposedPropertyLabel(db, model.list({ propertyId, clientId, from, to, occupancyOnly }))
    .map((row) => ({ ...row, platformDisplay: platformDisplay(row.platform) }));
  if (isReceptionOnly(req.user)) return res.json(toReceptionReservationList(rows));
  // `?view=occupancy` — the fiche's conflict checks and mini planning read eleven fields of each stay of
  // the property, not the whole row (specs/tech/inte-performance.md rule 20).
  // A privatization's non-lead properties are held for its nights (domain-privatization rule 12): the hint sees them.
  if (occupancyOnly) return res.json([...rows.map(toOccupancyRow), ...heldOccupancyRows(db, { propertyId, from, to })]);
  return res.json(rows);
}
// Live "jump to a reservation" search (specs/reservations/reservation-number-and-search.md §3). Matching + shaping
// happen in the model; the controller just forwards the query string.
function search(req, res) {
  res.json(withComposedPropertyLabel(db, model.search({ q: req.query.q })));
}
function occupiedDates(req, res) {
  const { propertyId } = req.params;
  const { from, to, excludeReservationId } = req.query;
  if (!propertyId || !from || !to) {
    return res.status(400).json({ error: 'propertyId, from, and to are required' });
  }
  // specs/pricing/establishment-closures.md rule 20 — real days, at most 750 apart.
  const rangeRefusal = checkPlanningRange(from, to);
  if (rangeRefusal) return res.status(rangeRefusal.status).json({ error: rangeRefusal.error, message: rangeRefusal.message });
  const reservations = model.getOccupiedReservations(propertyId, from, to, excludeReservationId);
  const occupiedFromReservations = buildOccupiedDatesFromReservations(reservations);
  const closures = calendarPort.closuresList({ propertyId, from, to });
  const closureDates = calendarPort.expandClosuresToDates(closures, { from, to });
  const merged = Array.from(new Set([...occupiedFromReservations, ...closureDates])).sort();
  res.json(merged);
}
function getById(req, res) {
  const reservation = model.getByIdWithDetails(req.params.id);
  if (!reservation) return res.status(404).json({ error: 'Réservation non trouvée' });
  if (isReceptionOnly(req.user)) return res.json(toReceptionReservationView(reservation));
  // specs/payments/reservation-refunds.md §4.3 — the register + the still-refundable lines ride the fiche
  // payload, so opening the reservation needs no extra round-trip (and the reception view, which is
  // finance-stripped by construction, never sees them).
  const register = financePort.buildRefundRegister(Number(req.params.id), reservation);
  res.json({
    ...reservation,
    ...(register ? register.payload : {}),
    // specs/payments/single-payment-at-check-in.md §3.4 rule 16 — the single payment made at the door, shaped
    // for display: the fiche renders it and computes nothing (CLAUDE.md §6.0). `null` when the guest
    // paid the buckets separately, which is every reservation before this feature. The raw column
    // rides along untouched for the SAS, which re-reads it as the stored group.
    arrivalPayment: buildArrivalPaymentView(reservation),
    // specs/payments/direct-installments.md §4.3 — the plan of a direct reservation, ready to render.
    installmentPlan: paymentsPort.installmentPlanFor(reservation.id),
    // specs/payments/reservation-payment-ledger.md rule 1 — the payments ledger, ready to render.
    ledger: ledgerFor({
      row: { ...model.getRow(reservation.id), cautionAmount: reservation.cautionAmount },
      overpayment: (() => { const over = storedOverpayment(reservation.id); return over ? { ttc: over.overpaymentTtc, lines: over.overpaymentLines, method: over.overpaymentMethod, cash: over.overpaymentCash || null } : null; })(),
    }),
    // Rule 39 — the headline of the sticky total bar, from the stored row: what the fiche shows while it
    // shows the stored ledger (rule 7), so the two never disagree.
    storedHeadline: storedHeadlineOf(model.getRow(reservation.id)),
    // Rule 44 — the money figures of the pricing summary, stored, for the same switch.
    storedSummary: storedSummaryOf(model.getRow(reservation.id)),
    // specs/payments/disable-deposit-per-reservation.md rule 13 — null while « Sans acompte » can be ticked.
    depositDisabledLockedReason: depositDisabledLockedReasonOf(reservation.id),
    // specs/payments/quote-full-or-installments.md rule 2 — the establishment asks no acompte: the fiche does not offer « Sans acompte ».
    generalDepositOff: isGeneralDepositOff(db),
    // guest-app rule 113 a (loop t6 A6-2) — the notes the fiche can neither adjust nor put back to the departure: { [noteId]: reason }.
    midStayNoteLocks: midStayNoteLocks(reservation.midStaySettledNotes),
    // specs/payments/cheque-planned-bank-date.md rule 1 — the notes paid by one cheque: the fiche says « Chèque » and edits neither total, date nor means.
    midStayNoteCheques: Object.fromEntries(paymentsPort.listSettlementsFor(reservation.id)
      .filter((s) => s.targetKind === 'midStayNote' && s.tenders.length === 1 && s.tenders[0].method === 'cheque')
      .map((s) => [s.targetKey, true])),
    // specs/pricing/pricing-components.md rule 108 (loop t7 D7-1) — the offered paid lines whose money a refund gave back: the fiche does not offer to put them back.
    refundedLoweredLines: paymentsPort.refundedLoweredLines(db, reservation.id),
    // specs/sas/force-item-to-complement.md rule 20 — null while « Taxe de séjour en complément » can be switched on.
    touristTaxInComplementLockedReason: taxInComplementLockedReason(db, model.getRow(reservation.id)),
    // specs/plugins/plugins-phase-3b-neat.md rule 12 — what live plugins show on this stay (Neat: the
    // subscription chip and its actions), keyed by block, each shaped for display.
    pluginBlocks: reservationBlocks(reservation),
    // specs/reservations/terms-acceptance-record.md rules 21-22 — the CGV acceptance, ready to print.
    cgv: termsController.buildFicheBlock(reservation),
    // specs/plugins/plugins-phase-3a-online-payment.md rules 5, 18 — the payment buttons follow this, null
    // while no payment provider is ready.
    onlinePayment: paymentsPort.paymentProviderSummary(),
    // specs/plugins/plugins-phase-3b-neat.md rule 22 — the options this stay carries that the catalogue now
    // hides (the insurance without Neat): the fiche draws them read-only.
    frozenOptions: insuranceOffer.frozenOptions(db, reservation.id),
    // specs/plugins/plugins-phase-3c-hourly-resources.md rule 18 — the same for the resources sold by the hour
    // while no plugin offers them.
    frozenResources: resourceOffer.frozenResources(db, reservation.id),
    // specs/sas/mid-stay-extras-on-locked-fiche.md rule 13 — the lock decided by the server: the fiche
    // renders it and derives nothing (CLAUDE.md §6.0).
    // specs/sas/lock-at-arrival-time-and-arrival-complement-lines.md rule 7 — what the arrival complement
    // contains, line by line, for the « Détail » of its row.
    arrivalComplementLines: model.arrivalComplementDetailOf(reservation).detail,
    editLock: (() => { const now = new Date(); return model.getEditLock(Number(req.params.id), { ...localNow(now), now }); })(),
    // specs/payments/payment-link-lifecycle.md rule 48 — an unpaid stay whose nights another stay holds: « Dates prises ».
    datesTaken: datesTakenMarker(db, { ...model.getRow(reservation.id) }),
    // specs/pricing/pricing-components.md rule 31 — the one read model of what the stay sold, embedded so opening the fiche needs no second request (`null` when the stored stay cannot be quoted).
    saleDetail: require('../utils/extraSale').saleDetailOf(reservation.id),
    // Rule 46, reading of 2026-11-01 (review of #915) — null while « Transformer en devis » can be tried.
    convertToDevisLockedReason: require('../ports/devis').convertToDevisLockedReason(reservation.id),
  });
}
function getHistory(req, res) {
  const reservation = model.getHistoryMeta(req.params.id);
  if (!reservation) return res.status(404).json({ error: 'Réservation non trouvée' });
  res.json(model.getHistory(req.params.id));
}

module.exports = { getById, getHistory, list, occupiedDates, platformCommission, previewMidStayNote, search, suggestBeds };
