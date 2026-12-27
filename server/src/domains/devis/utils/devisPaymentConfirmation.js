/**
 * The one entry point of « a guest paid a devis » (specs/payments/quote-full-or-installments.md rules 16-20): the reconciliation of a bank credit and
 * the poll of a paid link both end here, so a devis becomes a reservation the same way whichever road the money took.
 *
 *   confirmDevisPayment(db, { devisId, choice, amountCents?, paidDate?, method?, source, markPaid?, allowConflict?, announce? }, deps?)
 *     → { ok: true, reservationId, choice, installmentId?, announced }  |  { ok: false, reason, message? }
 *
 * `choice` is `'full'` (the paiement intégral) or `'installments'` (the Acompte: the three-installment plan of the devis, dates and amounts as PRINTED —
 * `reservations.quoteOfferSnapshot` — then installment 1 paid). `amountCents`, when given, must equal to the cent what that choice asks: the amount
 * decides, never the suffix (rule 18). A refusal converts nothing (rule 19): `deleted`, `refused`, `converted`, `amount`, `no-offer`, `dates-taken`,
 * `convert-failed`. An expired devis whose dates are still free IS converted.
 *
 * `markPaid: false` is the reconciliation's: the money is written by its own fiche writer (flag, date, « Défaire »), the entry point converts and builds the plan only.
 * `paidAmountCents` is the money a paid link really charged when it differs from the printed Acompte (the installment then takes it, pinned).
 * `verifyOffer` is the paid link's too: the link names no amount to judge by, but a devis re-priced since its printed offer is still not certain (`repriced`).
 * `allowConflict` is the paid link's: the money is in, the stay is made anyway and the caller flags the clash (it announces and emits `reservation.created`
 * itself: `announce: false`, `emitCreated: false`).
 */

const DEVIS_REFUSED = new Set(['refused', 'declined', 'rejected', 'cancelled']);

const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
const { toCents: cents } = require('../../../shared/money');
const { datesAtConversion, countAtConversion, amountsAtConversion } = require('../../pricing/utils/quoteInstallmentOffer');
const devisPaymentConfirmationModel = require('../models/devisPaymentConfirmationModel');
const prepaidSources = require('../../finance/utils/prepaidSources');
const prepaidReceipts = require('../../finance/utils/prepaidReceipts');
const refuse = (reason, extra = {}) => ({ ok: false, reason, ...extra });

/** What the guest was shown: the snapshot of the offer last printed or sent, else the live offer of the devis. */
function offerOf(db, row) {
  const snapshot = parse(row.quoteOfferSnapshot);
  if (snapshot && snapshot.full) return { ...snapshot, fromSnapshot: true };
  const live = require('../models/devisModel').findById(row.id);
  if (!live || !live.paymentOffer) return null;
  return { ...live.paymentOffer, total: live.paymentOffer.full.amount, fromSnapshot: false };
}

/** The cents a choice asks, from an offer: `{ full: cents, installments: [cents × N] | null }`. */
function amountsOf(offer) {
  if (!offer) return null;
  return {
    full: cents(offer.total != null ? offer.total : offer.full.amount),
    installments: Array.isArray(offer.installments) && offer.installments.length >= 2 ? offer.installments.map((i) => cents(i.amount)) : null,
  };
}

/** Is that devis, as it stands now, still the one the guest was shown? A devis re-priced after sending is not certain (edge case of the spec). */
function offerStillHolds(db, row, offer) {
  if (!offer || !offer.fromSnapshot) return true;
  const live = require('../models/devisModel').findById(row.id);
  if (!live) return false;
  const total = cents(Number(live.depositAmount || 0) + Number(live.balanceAmount || 0));
  return total === cents(offer.total);
}

/** The rules 16-19 judgement alone — nothing converted: what a credit of `amountCents` naming this devis would confirm. */
function judge(db, devisId, { amountCents = null, choice = null, allowRefused = false, verifyOffer = false } = {}) {
  const row = devisPaymentConfirmationModel.findReservationsById(db, Number(devisId));
  if (!row || row.kind !== 'devis') return refuse('deleted');
  if (row.convertedReservationId || row.devisStatus === 'converted') return refuse('converted', { reservationId: row.convertedReservationId || null });
  const offer = offerOf(db, row);
  const amounts = amountsOf(offer);
  if (!amounts) return refuse('no-offer', { row });
  // Unpaid-quote spec rules 3 and 5 — prepaid money lowers what the guest was asked: the whole price less the voucher is a full payment too. A voucher given back
  // is looked at without being held (a refused payment holds nothing): the guest paid the price less what he was quoted, the voucher pays what it still can.
  const live = prepaidSources.reductionCents(row.id, amounts.full);
  const late = live > 0 ? { heldCents: 0, quotedCents: 0 } : prepaidSources.reclaimFor(row.id, { dryRun: true });
  const reduction = live > 0 ? live : Math.min(late.heldCents, amounts.full);
  const quoted = live > 0 ? live : Math.min(late.quotedCents, amounts.full);
  const reducedFull = reduction > 0 && reduction < amounts.full ? amounts.full - reduction : null;
  const quotedFull = quoted > 0 && quoted < amounts.full ? amounts.full - quoted : null;
  let chosen = choice;
  let prepaidCents = 0;
  if (amountCents != null) {
    if (Number(amountCents) === amounts.full) chosen = 'full';
    else if ((reducedFull != null && Number(amountCents) === reducedFull) || (quotedFull != null && Number(amountCents) === quotedFull)) { chosen = 'full'; prepaidCents = reduction; } else if (amounts.installments && Number(amountCents) === amounts.installments[0]) chosen = 'installments';
    else return refuse('amount', { row, amounts });
    if (choice && choice !== chosen) return refuse('amount', { row, amounts });
  }
  if (!chosen || (chosen === 'installments' && !amounts.installments)) return refuse(chosen ? 'no-offer' : 'amount', { row, amounts });
  // Rule 19 — a devis refused after sending is not converted, however sure the credit is.
  if (!allowRefused && DEVIS_REFUSED.has(String(row.devisStatus || ''))) return refuse('refused', { row, amounts, choice: chosen });
  // Rule 16 — redrawn from the conversion day, N installments need N days (`direct-installments` rule 3): closer than two days there is no plan to build.
  if (chosen === 'installments' && countAtConversion({ printedDates: offer.installments.map((i) => i.dueDate), startDate: row.startDate, today: require('../../../shared/localDate').todayIso() }) < 2) {
    return refuse('no-offer', { row, amounts, choice: chosen });
  }
  if ((amountCents != null || verifyOffer) && !offerStillHolds(db, row, offer)) return refuse('repriced', { row, amounts, choice: chosen });
  // No amount named (a confirmation by hand): the guest pays what the quote asked, the voucher included.
  if (amountCents == null && chosen === 'full' && reducedFull != null) prepaidCents = reduction;
  return {
    ok: true, row, offer, amounts, choice: chosen, prepaidCents, fullCents: chosen === 'full' && amountCents != null ? Number(amountCents) : (prepaidCents > 0 ? reducedFull : amounts.full),
  };
}

const defaultDeps = (db) => {
  const appDb = require('../../../database');
  const onApp = !db || db === appDb;
  return {
    emit: require('../../settings/ports/pluginHost').emit,
    notifyOperator: onApp ? (notice) => require('../../emails/utils/notificationService').notifyOperator(notice) : null,
    sendConfirmation: onApp ? (reservationId) => require('../../payments/utils/paymentEffectDeps').buildPaymentEffectDeps().sendConfirmation(reservationId) : null,
  };
};

function clientNameOf(db, stayId) {
  const row = devisPaymentConfirmationModel.findReservationsFirstNameLastNameById(db, Number(stayId)) || {};
  return [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
}

/** Rule 20 — the words of the operator's push and e-mail, and of the home row. Pure. */
function confirmedWords({ devisNumber, clientName, choice }) {
  const how = choice === 'installments' ? 'confirmé par l’acompte (paiement en plusieurs fois)' : 'confirmé par le paiement intégral';
  const who = clientName ? ` — ${clientName}` : '';
  const sentence = `Devis ${devisNumber || ''}${who} — ${how}`.replace(/\s+/g, ' ').trim();
  return { sentence, how };
}

function operatorNotice({ devisNumber, clientName, choice, reservationId, amountCents }) {
  const { sentence } = confirmedWords({ devisNumber, clientName, choice });
  const { emailAmount } = require('../../../shared/emailMoney');
  const amount = emailAmount(Number(amountCents || 0) / 100);
  return {
    channel: 'stay-payments',
    title: choice === 'installments' ? `Acompte reçu · ${amount}` : `Paiement total reçu · ${amount}`,
    body: sentence,
    url: `/reservations/${Number(reservationId)}`,
    subject: `${sentence} : ${amount}`,
    lines: [sentence, '', `Montant : ${amount}`],
  };
}

function confirmDevisPayment(db, opts, deps = null) {
  const {
    devisId, choice = null, amountCents = null, paidDate = null, method = 'transfer', source = 'transfer', markPaid = true, allowConflict = false, announce = true,
    paidAmountCents = null, emitCreated = true, verifyOffer = false,
  } = opts;
  const judged = judge(db, devisId, { amountCents, choice, allowRefused: source === 'link', verifyOffer });
  if (!judged.ok) return judged;
  const { row, amounts, offer } = judged;
  const wiring = deps || defaultDeps(db);

  // Unpaid-quote spec rule 3 — a payment judged acceptable that leans on a voucher given back holds it again, only now: a refusal leaves nothing held.
  const alreadyHeld = prepaidSources.heldCentsFor(devisId);
  const reclaimed = judged.prepaidCents > 0 && alreadyHeld === 0 ? prepaidSources.reclaimFor(devisId).heldCents : 0;
  const prepaidCents = judged.prepaidCents > 0 ? Math.min(judged.prepaidCents, prepaidSources.heldCentsFor(devisId)) : 0;
  const conversion = require('../models/devisModel').convertToReservation(devisId, { allowConflict });
  if (conversion.error) {
    if (reclaimed > 0) prepaidSources.releaseFor(devisId, 'lapsed');
    const taken = conversion.code === 'DATES_UNAVAILABLE' || conversion.code === 'DATES_HELD' || Number(conversion.status) === 409;
    return refuse(taken ? 'dates-taken' : 'convert-failed', { message: conversion.error, row });
  }
  const reservationId = Number(conversion.data.reservationId);
  const paidCents = judged.choice === 'installments' ? amounts.installments[0] : judged.fullCents;
  const stay = devisPaymentConfirmationModel.findReservationsDepositAmountById(db, reservationId) || {};
  // The promo code was gone and the conversion re-priced the stay: what the quote's printed amounts do not cover is still owed.
  const repricedCents = Math.max(0, cents(stay.finalPrice || 0) - cents(row.finalPrice || 0));
  const out = {
    ok: true, devisId: Number(devisId), reservationId, choice: judged.choice, source, amountCents: paidCents, devisNumber: row.devisNumber || '', clientName: clientNameOf(db, reservationId),
  };

  if (judged.choice === 'installments') {
    const dates = datesAtConversion({ printedDates: offer.installments.map((i) => i.dueDate), startDate: row.startDate, today: require('../../../shared/localDate').todayIso() });
    const planned = amountsAtConversion(amounts.installments, dates.length);
    planned[planned.length - 1] += repricedCents;
    const rows = dates.map((dueDate, index) => ({ number: index + 1, dueDate, amountCents: planned[index] }));
    require('../../payments/controllers/installmentsController').createFromSchedule(reservationId, rows, amounts.installments.reduce((sum, c) => sum + c, 0) + repricedCents);
    out.ledgerKey = 'installment-1';
    out.ledgerPairs = [{ ledgerKey: 'installment-1', amountCents: paidCents }];
    // The offer splits the whole price and ignores prepaid money: a voucher held on the quote goes back to its balance, no screen frees it on a stay.
    prepaidSources.releaseFor(devisId, 'converted');
  } else {
    // The full payment settles every bucket of the stay (the `recordPaid` 'full' path): an acompte kept on the converted fiche takes its own stored share.
    const prepaidDeposit = prepaidReceipts.allocate({ depositCents: cents(stay.depositAmount || 0), balanceCents: Number.MAX_SAFE_INTEGER, prepaidCents }).deposit;
    const depositCents = Math.min(Math.max(0, cents(stay.depositAmount || 0) - prepaidDeposit), paidCents);
    out.ledgerKey = 'balance';
    // What the stay asks beyond what the guest paid and the voucher covers stays due on the fiche: the voucher gave less than at the quote, or the promo code was gone and the conversion re-priced the stay.
    out.prepaidCents = prepaidCents;
    out.gapCents = Math.max(0, amounts.full - paidCents - prepaidCents) + repricedCents;
    out.ledgerPairs = depositCents > 0
      ? [{ ledgerKey: 'deposit', amountCents: depositCents }, { ledgerKey: 'balance', amountCents: paidCents - depositCents }].filter((p) => p.amountCents > 0)
      : [{ ledgerKey: 'balance', amountCents: paidCents }];
  }
  // A voucher takes part of the price: the entry point marks the buckets itself, then writes the voucher's lines beside the transfer's (the bank writer finds them marked).
  const heldByQuote = judged.choice === 'full' && prepaidSources.heldCentsFor(devisId) > 0;
  if (markPaid || heldByQuote) recordPaid(db, out, { paidDate, method, paidAmountCents }, wiring);
  if (heldByQuote) {
    try {
      prepaidReceipts.settleAtConversion({
        database: db, devisId, stayId: reservationId, linkType: 'full', linkCents: paidCents, linkMethod: method === 'link' ? 'card' : method, limitCents: prepaidCents, paidDate: paidDate || require('../../../shared/localDate').todayIso(),
      });
    } catch (err) { console.error('[devis-payment] could not record the prepaid money of a confirmed quote:', err && err.message); } // eslint-disable-line no-console
  }
  // The links of the devis that can no longer be paid (the other choice's, the acompte's) leave now, not at the next poll.
  try { require('../../payments/models/paymentLinksModel').retireSettled(); } catch { /* the poll retires them */ }
  if (emitCreated && wiring.emit) wiring.emit('reservation.created', { reservationId });

  require('../models/devisPaymentEventsModel').buildModel(db).recordConfirmed({
    devisId, reservationId, choice: judged.choice, amountCents: paidCents, detail: { devisNumber: out.devisNumber, clientName: out.clientName, source },
  });
  out.announced = announce ? announceConfirmation(wiring, out) : Promise.resolve();
  return out;
}

/** The money of a converted devis, recorded once: the paiement intégral, or installment 1 of the plan. The reconciliation does it through its own writer instead (`markPaid: false`). */
function recordPaid(db, out, { paidDate = null, method = 'transfer', paidAmountCents = null } = {}, wiring = null) {
  const day = paidDate || require('../../../shared/localDate').todayIso();
  const emit = (wiring || defaultDeps(db)).emit;
  if (out.choice === 'installments') {
    const first = require('../../payments/models/installmentsModel').listFor(out.reservationId)[0];
    if (first) require('../../payments/utils/installmentPayment').recordInstallmentPayment({ db, emit }, { installmentId: first.id, paidDate: day, method, amountCents: paidAmountCents });
    return;
  }
  const stay = devisPaymentConfirmationModel.findReservationsDepositAmountById(db, out.reservationId) || {};
  const { recordStayPayment, depsFor } = require('../../reservations/utils/stayPaymentRecorder');
  if (out.gapCents > 0) {
    // The money received (and the voucher) is booked against the stay as it stands: the gap rides on the solde / complement, as for a paid link of another amount.
    require('../../finance/utils/ledgerLinks').bookPaidAfterAmountChange({
      database: db, recordPayment: (payment) => recordStayPayment(depsFor(db), { ...payment, keepPaymentOnCaptureFailure: true }),
    }, { reservationId: out.reservationId, type: 'full', amountCents: out.amountCents + (out.prepaidCents || 0) }, { paidDay: day, via: 'un virement' });
    return;
  }
  recordStayPayment(depsFor(db), { reservationId: out.reservationId, bucket: Number(stay.depositAmount || 0) > 0 ? 'full' : 'balance', paidDate: day, keepPaymentOnCaptureFailure: true });
}

/** Rule 20 — one push and one e-mail on `stay-payments`; the guest's confirmation follows `reservation_confirmation`'s send mode. Best effort, never throws. */
async function announceConfirmation(wiring, { devisNumber, reservationId, clientName, choice, amountCents }) {
  if (wiring.notifyOperator) {
    try {
      await wiring.notifyOperator(operatorNotice({ devisNumber, clientName, choice, reservationId, amountCents }));
    } catch (err) { console.warn('[devis-payment] operator notice failed:', (err && err.message) || err); } // eslint-disable-line no-console
  }
  if (wiring.sendConfirmation) {
    try { await wiring.sendConfirmation(reservationId); } catch (err) { console.warn('[devis-payment] confirmation failed:', (err && err.message) || err); } // eslint-disable-line no-console
  }
}

/** The paid-link road: a conversion by a deposit / full link records its home row too (rule 20); the link path keeps its own notice and confirmation. */
function recordConfirmedByLink(db, { devisId, reservationId, linkType, amountCents }) {
  const row = devisPaymentConfirmationModel.findReservationsDevisNumberById(db, Number(devisId)) || {};
  require('../models/devisPaymentEventsModel').buildModel(db).recordConfirmed({
    devisId, reservationId, choice: linkType === 'installment-deposit' ? 'installments' : 'full', amountCents,
    detail: { devisNumber: row.devisNumber || '', clientName: clientNameOf(db, reservationId), source: 'link', linkType },
  });
}

module.exports = {
  confirmDevisPayment, recordPaid, judge, offerOf, clientNameOf, amountsOf, confirmedWords, operatorNotice, recordConfirmedByLink, announceConfirmation, defaultDeps, DEVIS_REFUSED,
};
