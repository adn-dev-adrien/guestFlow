/**
 * The context every pricing-engine call of a stay carries besides the stay itself — what the SERVER
 * knows about it: the mid-stay and end-of-stay state, the booking date and the deposit deadline already
 * promised, the per-platform acompte and payout settings, the tourist-tax freeze.
 *
 * One module for the three callers of a stay's price — the live preview, the save, and the replay of a
 * stored stay (`reservationEngineInput`) — so a stay can never be priced with a different context in two
 * places (audit 2026-10-28: the replay left half of it out and installment plans, restamped buckets and
 * the tourist-tax declaration disagreed with the fiche).
 *
 * The models are the application's own, required on first use so that loading this module opens nothing.
 */
const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const stayFacade = require('../ports/stayFacade');
const { sasDetailAmount, sasDetailAmountAuto, storedMidStayLines } = require('../../pricing/utils/midStayExtras');
const { arrivalPaymentAdjustment } = require('../../pricing/utils/reservationSettlement');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { isTouristTaxFrozenInQuote } = require('../../pricing/utils/touristTaxFreeze');
const { DEFAULT_PAYOUT_DUE_DAYS } = require('../../../shared/platformPayout');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { roundMoney } = require('../../../shared/money');
const { refundedBackOf } = require('./complementPaidSplit');
const reservationQuoteContextModel = require('../models/reservationQuoteContextModel');
const { create: createStayRepository } = require('../ports/stayRepository');

// specs/sas/mid-stay-extras-to-end-of-stay-complement.md — everything the engine needs to keep the
// prestations sold DURING the stay out of the pre-arrival / arrival-complement buckets: the arrival
// baseline, the part of the end-of-stay complement the departure SAS owns, and (once that complement
// is collected) the frozen mid-stay lines. All zeroed for a reservation-less quote (devis, public).
function midStayQuoteInputs(db, reservationId) {
  if (!reservationId || reservationId <= 0) return {};
  const row = createStayRepository(db).stayRow(reservationId);
  if (!row) return {};
  return {
    arrivalExtrasBaseline: stayFacade.resolveArrivalExtrasBaseline(Number(reservationId)),
    endOfStaySasAmount: sasDetailAmount(row.endOfStayComplementDetail),
    // …et le même total sans la ligne d'ajustement, pour l'aide « Calcul auto » du champ.
    endOfStaySasAmountAuto: sasDetailAmountAuto(row.endOfStayComplementDetail),
    endOfStayComplementSettled: Number(row.endOfStayComplementPaid || 0) === 1
      || Number(row.endOfStayComplementPaidCash || 0) === 1,
    frozenMidStayLines: storedMidStayLines(row.endOfStayComplementDetail),
    // specs/sas/mid-stay-notes.md — already collected during the stay: out of the remainder, still out
    // of the frozen pre-arrival buckets.
    midStaySettledNotes: row.midStaySettledNotes || null,
    // specs/pricing/pricing-components.md rule 110 (loop t7 B7-1) — what a refund on the trop-perçu gave back of that money: no credit any more.
    refundedNoteCredit: paymentsPort.refundedLoweredCents(db, Number(reservationId)) / 100,
    // Rule 121 (loop t9 B9-2) — what the refunds on the trop-perçu gave back of the stay's OWN money (not a note's): no credit any more.
    refundedStayCredit: Math.max(0, Math.round(financePort.overpaymentRefundedTtc(Number(reservationId)) * 100)
      - paymentsPort.refundedLoweredCents(db, Number(reservationId))) / 100,
    // Rule 116 reading (loop t9 B9-3) — a platform stay's collected arrival complement claims its lines as a note does; on a platform stay every
    // settled cent of a `lineLowered` row is claimed money, its note part stamped (`noteCents`), the rest the complement's.
    complementClaims: paymentsPort.platformComplementClaims(row),
    refundedComplementCredit: isDirectChannel(row.platform) ? 0 : Math.max(0, paymentsPort.settledLoweredCents(db, Number(reservationId))
      - paymentsPort.refundedLoweredCents(db, Number(reservationId))) / 100,
    complementCollected: Number(row.complementPaid || 0) === 1,
    // specs/sas/defer-arrival-complement-to-checkout.md §3.3 rule 16 — a complement the operator moved to
    // the door reads under « fin de séjour » straight away, without waiting for the stay to start.
    complementDeferredToCheckout: Number(row.complementDeferredToCheckout || 0) === 1,
    // specs/payments/reservation-refunds.md §3.3 — book-money refunds only: a caisse-interne refund is off the
    // books, exactly like the cash complements it mirrors.
    refundsTotal: financePort.refundTotalsByReservation(Number(reservationId)).book,
    platformPenaltyAmount: row.platformPenaltyAmount,
    // specs/sas/arrival-payment-detail-and-adjustment.md rule 21 — a réduction accordée on the single
    // arrival payment lowers the « total du séjour » exactly as a refund does (and a pourboire raises
    // it). Read from the row, never from the browser: it is money, and the helper already gates a
    // caisse-interne group out of the books.
    arrivalPaymentReduction: arrivalPaymentAdjustment(row).reduction,
    arrivalPaymentTip: arrivalPaymentAdjustment(row).tip,
  };
}

// specs/payments/payment-schedule-and-cancellation.md §3.1 — the booking context every engine call needs:
// the day the stay was booked (anchor of the acompte deadline) and the deadline already promised,
// which no recompute may move. No stored row (creation, public quote) → the booking happens today.
// `editedStartDate`, on the live quote of an unsaved devis edit: the validity date is the one the save will write
// (specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.2 rule 7 reading R32-RES-M1), never the raw stored one.
// `newDevis`, on the live quote of a devis not saved yet: it is priced as the devis the create will store,
// with the validity date the create will write (specs/payments/deposit-blocks-the-dates.md rule 19, audit R33-M-L1).
function scheduleQuoteInputs(db, bookingId, { editedStartDate, newDevis = false } = {}) {
  const fallback = { bookingDate: getTodayIsoDate(), today: getTodayIsoDate(), existingDepositDueDate: null, existingBalanceDueDate: null, kind: 'reservation', validUntil: null };
  if (!bookingId || bookingId <= 0) {
    if (!newDevis) return fallback;
    return { ...fallback, kind: 'devis', validUntil: editedDevisValidUntil(db, {}, editedStartDate) || null };
  }
  const row = createStayRepository(db).stayRow(bookingId);
  if (!row) return fallback;
  return {
    bookingDate: row.createdAt || fallback.bookingDate,
    existingDepositDueDate: row.depositDueDate || null,
    existingBalanceDueDate: row.balanceDueDate || null,
    existingStartDate: row.startDate || null,
    today: fallback.today,
    kind: row.kind || 'reservation',
    validUntil: (editedStartDate && row.kind === 'devis' ? editedDevisValidUntil(db, row, editedStartDate) : row.validUntil) || null,
    devisPromise: row.kind === 'devis' ? null : devisPromiseOf(db, row.id),
    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md rule 20, reading of 2026-11-05 (D9).
    paidSoldeCaptured: Number(row.balancePaid || 0) === 1 && row.accommodationSoldeContribTtc != null,
    // Round 3 tourist-tax-d2 — what the paid pre-arrival money collected as tourist tax (acompte share + solde): a paid solde that follows the
    // platform's statement follows its figures, never this part.
    paidSoldeTaxTtc: Number(row.balancePaid || 0) === 1 && row.accommodationSoldeContribTtc != null && row.touristTaxSoldeContribTtc != null
      ? roundMoney(Number(row.touristTaxAcompteContribTtc || 0) + Number(row.touristTaxSoldeContribTtc)) : null,
    // Only while the fiche still holds what was collected: once a fall was priced (stored total below it), the party and nights of the row are no longer those the solde was paid for.
    paidTaxHeld: Number(row.balancePaid || 0) === 1 && row.accommodationSoldeContribTtc != null && row.touristTaxSoldeContribTtc != null
      && roundMoney(Number(row.touristTaxTotal || 0)) >= roundMoney(Number(row.touristTaxAcompteContribTtc || 0) + Number(row.touristTaxSoldeContribTtc))
      ? {
        total: roundMoney(Number(row.touristTaxAcompteContribTtc || 0) + Number(row.touristTaxSoldeContribTtc)),
        adults: Number(row.adults || 0),
        occupants: Number(row.adults || 0) + Number(row.children || 0) + Number(row.teens || 0),
        nights: Math.round((Date.parse(String(row.endDate).slice(0, 10)) - Date.parse(String(row.startDate).slice(0, 10))) / 86400000),
      } : null,
    // specs/sas/arrival-complement-gap-lines.md rule 1 — what the acompte and the solde captured of the accommodation and of the tax: the complement's gap is read against it.
    gapContribs: {
      accommodationAcompteContribTtc: row.accommodationAcompteContribTtc,
      accommodationSoldeContribTtc: row.accommodationSoldeContribTtc,
      touristTaxAcompteContribTtc: row.touristTaxAcompteContribTtc,
      touristTaxSoldeContribTtc: row.touristTaxSoldeContribTtc,
      refundedBack: refundedBackOf(db, row.id),
    },
    // Round 3 pass 3 (D-L2-3) — the party the paid solde was for: the sold party of a platform sale entered without a brut.
    soldPartyAdults: Number(row.balancePaid || 0) === 1 && row.touristTaxSoldAdults != null ? Number(row.touristTaxSoldAdults) : null,
    soldPartyOccupants: Number(row.balancePaid || 0) === 1 && row.touristTaxSoldOccupants != null ? Number(row.touristTaxSoldOccupants) : null,
  };
}

// D23 — the devis a reservation was converted from: the dates it quoted, the day it promised them until, the
// acompte it stored (0 = one payment, specs/payments/deposit-blocks-the-dates.md rule 22) and its channel (an OTA devis
// promises no direct deadline, rule 24). A minimal suite schema without the devis columns has no devis to read: no promise.
function devisPromiseOf(db, reservationId) {
  let devis = null;
  try {
    devis = reservationQuoteContextModel.findReservationsByKindAndConvertedReservationId(db, Number(reservationId));
  } catch { return null; }
  return devis && devis.validUntil ? { startDate: devis.startDate, validUntil: devis.validUntil, depositAmount: devis.depositAmount, platform: devis.platform } : null;
}

function editedDevisValidUntil(db, row, startDate) {
  const { devisValidUntil, readQuoteValidityDays } = require('../../pricing/utils/devisValidity');
  const { bookingDayOf } = require('../../settings/utils/vatRegime');
  const today = getTodayIsoDate();
  return devisValidUntil({
    stored: row.validUntil || null,
    storedStartDate: row.startDate,
    createdDay: bookingDayOf(row.createdAt) || today,
    startDate,
    today,
    quoteValidityDays: readQuoteValidityDays(db),
    reissueExpired: true,
  });
}

// A platform the table does not know reads the default (as before); an unwired port is a boot error, never a silent 0 € deposit.
function rethrowUnwired(err) {
  if (/_PORT_UNWIRED/.test(String(err && err.message))) throw err;
}

// specs/platforms/platform-deposit-toggle.md — resolve the GLOBAL per-platform "takes an acompte?" flag from the
// platform name, to feed the pricing engine. Direct / unknown → 0 (no acompte).
function resolvePlatformTakesDeposit(platform) {
  if (platform == null || String(platform).trim() === '' || String(platform).toLowerCase() === 'direct') return 0;
  try { return require('../ports/calendar').getDepositMode(platform); } catch (err) { rethrowUnwired(err); return 0; }
}

// specs/platforms/platform-payout-due-date.md rule 6 — resolve the GLOBAL per-platform payout delay from the
// platform name, to feed the pricing engine. Own channels and unknown platforms fall back to the
// default; the engine ignores the value entirely on a direct booking.
function resolvePlatformPayoutDueDays(platform) {
  try { return require('../ports/calendar').getPayoutDueDays(platform); } catch (err) { rethrowUnwired(err); return DEFAULT_PAYOUT_DUE_DAYS; }
}

// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-12 — the freeze is the SERVER's call,
// not the client's: it depends on whether the instalment carrying the tax has been collected, which
// the fiche cannot know better than the database. The client only ever asks for the opposite, through
// « Recalculer la taxe de séjour » (`refreshTouristTax`). No reservation → nothing stored to pin, so a
// fresh fiche always prices live. Shared by the preview and the save (rule 17): a save that ignored it
// re-priced a tax the guest had already paid.
function frozenTouristTaxInputs(db, reservationId, refreshTouristTax) {
  let frozen = null;
  if (Number(reservationId) > 0 && !refreshTouristTax) {
    const stored = createStayRepository(db).stayRow(reservationId);
    if (stored && isTouristTaxFrozenInQuote(db, stored)) frozen = stored;
  }
  return {
    freezeTouristTax: Boolean(frozen),
    frozenTouristTaxTotal: frozen ? frozen.touristTaxTotal : 0,
    frozenTouristTaxRate: frozen ? frozen.touristTaxRate : 0,
    frozenTouristTaxBaseHt: frozen ? frozen.touristTaxFrozenBaseHt : null,
    frozenTouristTaxOccupants: frozen ? frozen.touristTaxFrozenOccupants : null,
    frozenTouristTaxAt: frozen ? frozen.touristTaxFrozenAt : null,
  };
}

module.exports = {
  midStayQuoteInputs, scheduleQuoteInputs, resolvePlatformTakesDeposit, resolvePlatformPayoutDueDays, frozenTouristTaxInputs,
};
