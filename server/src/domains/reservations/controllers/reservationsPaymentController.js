/**
 * The payment-mark endpoint (updatePayment): its guards, the split flow and the core write.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const { todayIso: localTodayIso } = require('../../../shared/localDate');
const db = require('../../../database');
const { cautionDefaultOf } = require('../../catalogue/utils/stayComposers');
const { validateFinanceInputs, financeErrorBody } = require('../../pricing/utils/financeValidation');
const { endOfStaySettled, endOfStayCollectRefusal } = require('../utils/endOfStayCheckout');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { taxPaidOf } = require('../utils/platformCommission');
const platformsModel = require('../ports/calendar');
const { paymentMarkEntries } = require('../utils/paymentMarkHistory');
const clearContribsOnUnflip = (...args) => paymentsPort.clearContribsOnUnflip(...args);
const { recordStayPayment, defaultDeps: stayPaymentDeps } = require('../utils/stayPaymentRecorder');
const { resolveComplementPayment } = require('../utils/complementPayment');
const { emit: emitPluginEvent } = require('../../settings/ports/pluginHost');
const reservationsModel = require('../models/reservationsModel');
const { grossOf } = require('../../pricing/utils/pricing/platformPayment');
const { isReceptionOnly } = require('../../settings/constants/roles');
const { readOnlyRefusal, cautionReturnOnCancelled } = require('../utils/reservationReadOnly');
const { isWithinSasWindow, sasLockReason } = require('../utils/sasEditWindow');
const { toReceptionPaymentPatch } = require('../utils/receptionView');
const { markCarriesEndOfStay, deferralRefusal, endOfStayAloneRefusal } = require('../utils/checkoutComplement');
const { platformCommissionOdd } = require('../../pricing/utils/fichePricingNotices');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { stampComplementPaidSplit } = require('../utils/complementPaidSplit');
const { untickRefusal } = require('../utils/refundUntickGuard');
const { validateCollectionDate } = require('../utils/arrivalPaymentDate');
const { parseNotes: parseMidStayNotes } = require('../../pricing/utils/midStayExtras');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const model = reservationsModel;
const { captureRes, mergedComplementAmount, paymentPatchChanges } = require('./reservationsArrivalPaymentController');
const { PLAN_ACOMPTE_TAKEN_BACK } = require('./reservationsSupport');
const { formatEurosFr } = require('./reservationsUpdateController');
const { applyMidStayNoteActions } = require('./reservationsMidStayWindow');

// specs/sas/reception-sas-today-only.md §3.2 rule 6 — reception may flip the status toggles only on the
// DAY concerned: « Prêt » / « Arrivé » follow the arrival window, « Parti » the departure one. Unlike
// the SAS itself, a committed SAS does NOT lock them (fixing a mis-tick is not a re-edit). Returns
// the blocking reason ('past' | 'future') or null when the write is allowed.
function receptionStatusLock(reservationId, body, now = new Date()) {
  const row = model.getRow(reservationId);
  if (!row) return null; // unknown reservation → let the regular 404 answer.
  const touchesArrival = body.checkInReady !== undefined || body.checkInDone !== undefined;
  const touchesDeparture = body.checkOutDone !== undefined;
  if (touchesArrival && !isWithinSasWindow(row.startDate, now)) {
    return sasLockReason({ stay: row, side: 'arrival', doneAt: null, now });
  }
  if (touchesDeparture && !isWithinSasWindow(row.endDate, now)) {
    return sasLockReason({ stay: row, side: 'departure', doneAt: null, now });
  }
  return null;
}
const PAID_DATE_FIELDS = [
  ['depositPaid', 'depositPaidDate'],
  ['balancePaid', 'balancePaidDate'],
  ['complementPaid', 'complementPaidDate'],
  ['endOfStayComplementPaid', 'endOfStayComplementPaidDate'],
  ['cautionReceived', 'cautionReceivedDate'],
  ['cautionReturned', 'cautionReturnedDate'],
];
const PAID_CASH_FIELDS = { complementPaid: 'complementPaidCash', endOfStayComplementPaid: 'endOfStayComplementPaidCash' };
const PAYMENT_FLAG_FIELDS = [
  ...PAID_DATE_FIELDS.map(([flag]) => flag),
  'complementPaidCash', 'endOfStayComplementPaidCash',
  'complementDeferredToCheckout', 'checkInReady', 'checkInDone', 'checkOutDone',
];
/**
 * Rule 68 (D20) — a PATCH that would turn an unsettled end-of-stay complement into a collected one, before the
 * check-out: its own mark (books or caisse interne), or the arrival complement ticked while it is deferred to
 * the check-out (rule 8 of defer-arrival-complement-to-checkout settles both together). A mark sent on a
 * complement already settled is not a collection and is left to the other guards.
 */
function endOfStayMarkRefusal(row, body, today) {
  if (endOfStaySettled(row)) return null;
  // The PATCH applies « Percevoir en fin de séjour » before the complement mark: the deferral it reads is the one sent.
  const deferral = body.complementDeferredToCheckout === undefined ? {} : { complementDeferredToCheckout: body.complementDeferredToCheckout ? 1 : 0 };
  const changes = paymentPatchChanges({ ...row, ...deferral }, body, today);
  if (!endOfStaySettled(changes)) return null;
  return endOfStayCollectRefusal(row, { today });
}
/**
 * specs/payments/reservation-payment-ledger.md — the guards of a payment mark:
 *   - rule 9: every recorded date is a real day, not in the future (« not before the booking » is not
 *     applied: reservations typed after the fact carry a later `createdAt` than their payments);
 *   - rule 11: `expectedAmountCents` is the amount the operator saw; it must equal the stored one;
 *   - rule 12: the caution is returned only once received, and not before its receipt.
 * Returns `{ status, body }` or null.
 */
function paymentMarkRefusal(row, body, today) {
  // Rule 66 — a payment flag is true / false / 1 / 0: `Boolean("false")` booked money that never came.
  // The accepted shapes are normalised to booleans, so `1` marks exactly what `true` marks.
  const flagRefusal = (holder, field) => {
    if (!holder || typeof holder !== 'object' || holder[field] === undefined) return null;
    const value = holder[field];
    if (value !== true && value !== false && value !== 1 && value !== 0) {
      return { status: 400, body: { error: 'Valeur invalide.', code: 'INVALID_PAYMENT_FLAG', field } };
    }
    holder[field] = value === true || value === 1;
    return null;
  };
  for (const field of PAYMENT_FLAG_FIELDS) {
    const refusal = flagRefusal(body, field);
    if (refusal) return refusal;
  }
  for (const holder of [body.adjustMidStayNote, body.settleMidStayNote]) {
    const refusal = flagRefusal(holder, 'cash');
    if (refusal) return refusal;
  }
  // specs/sas/defer-arrival-complement-to-checkout.md rule 23 — never deferred over an end of stay already collected.
  {
    const refusal = body.complementDeferredToCheckout === undefined ? null : deferralRefusal(row, body.complementDeferredToCheckout);
    if (refusal) return refusal;
  }
  // Rule 25 — the end of stay the merged card holds is collected with its arrival part, never alone; read on the deferral sent.
  {
    const deferral = body.complementDeferredToCheckout === undefined ? {} : { complementDeferredToCheckout: body.complementDeferredToCheckout ? 1 : 0 };
    const refusal = endOfStayAloneRefusal({ ...row, ...deferral }, body);
    if (refusal) return refusal;
  }
  // specs/payments/direct-installments.md rule 35 — a stay with a plan is collected installment by installment.
  const hasPlan = Number(row.installmentsTarget || 0) > 0;
  if (hasPlan && (body.depositPaid === true || body.balancePaid === true)) {
    return { status: 409, body: { error: 'Un échéancier remplace l’acompte et le solde : marquer les échéances.', code: 'INSTALLMENTS_IN_PLACE' } };
  }
  // Loop r1 C10 — the caisse-interne ticks of the acompte and the solde are the same gesture, and an acompte collected beside the plan
  // (rule 60) is never taken back while the plan stands: the plan's target was cut from it.
  if (hasPlan) {
    const cashTicked = ['depositPaidCash', 'balancePaidCash'].some((field) => body[field] === true && Number(row[field] || 0) !== 1);
    const acompteTakenBack = ['depositPaid', 'depositPaidCash'].some((field) => body[field] === false && Number(row[field] || 0) === 1);
    if (cashTicked) {
      return { status: 409, body: { error: 'Un échéancier remplace l’acompte et le solde : marquer les échéances.', code: 'INSTALLMENTS_IN_PLACE' } };
    }
    if (acompteTakenBack) {
      return { status: 409, body: { error: PLAN_ACOMPTE_TAKEN_BACK, code: 'INSTALLMENTS_IN_PLACE' } };
    }
  }
  for (const [flagField, dateField] of PAID_DATE_FIELDS) {
    if (body[dateField] === undefined || body[dateField] === null || body[dateField] === '') continue;
    // Rule 66 — a date rides its mark: sent with an unticked one, it is dropped, so it can never be written.
    const cashField = PAID_CASH_FIELDS[flagField];
    if (body[flagField] !== true && !(cashField && body[cashField] === true)) { delete body[dateField]; continue; }
    if (typeof body[dateField] !== 'string') {
      return { status: 400, body: { error: 'Date invalide.', code: 'INVALID_PAYMENT_DATE', field: dateField } };
    }
    // Rule 13 — a mark sent back with the date the row already stores is not re-judged; the stored value is kept.
    if (Number(row[flagField] || 0) === 1 && String(row[dateField] || '').slice(0, 10) === body[dateField].slice(0, 10)) {
      body[dateField] = row[dateField];
      continue;
    }
    const checked = validateCollectionDate(body[dateField], { today, invalidReason: 'Date invalide.' });
    if (!checked.ok) return { status: 400, body: { error: checked.reason, code: 'INVALID_PAYMENT_DATE', field: dateField } };
    // Rule 66 — what is stored is the day that was judged, never the text sent with it.
    body[dateField] = checked.date;
  }
  // specs/sas/mid-stay-notes.md — re-dating a settled note obeys the same rule 9 (real day, not in the future,
  // not before today − 5 years); a date kept as stored is not re-judged.
  const adjust = body.adjustMidStayNote;
  if (adjust && adjust.paidDate) {
    let notes = [];
    try { notes = JSON.parse(row.midStaySettledNotes || '[]'); } catch { notes = []; }
    const note = (Array.isArray(notes) ? notes : []).find((n) => Number(n.id) === Number(adjust.id));
    if (!note || note.paidDate !== adjust.paidDate) {
      const checked = validateCollectionDate(adjust.paidDate, { today, invalidReason: 'Date invalide.' });
      if (!checked.ok) return { status: 400, body: { error: checked.reason, code: 'INVALID_PAYMENT_DATE', field: 'paidDate' } };
      adjust.paidDate = checked.date;
    }
  }
  // Rule 32 — a bucket with nothing to collect is never marked: a converted devis carried a 0 € acompte
  // and « Marquer acompte payé » ticked it, which the books then read as a payment.
  {
    const amountOf = {
      depositPaid: [row.depositAmount, row.depositPaid],
      balancePaid: [row.balanceAmount, row.balancePaid],
      complementPaid: [mergedComplementAmount(row), row.complementPaid],
      endOfStayComplementPaid: [row.endOfStayComplementAmount, row.endOfStayComplementPaid],
    };
    const cashOf = { complementPaid: 'complementPaidCash', endOfStayComplementPaid: 'endOfStayComplementPaidCash' };
    const marks = (field) => body[field] === true || body[field] === 1
      || (cashOf[field] && (body[cashOf[field]] === true || body[cashOf[field]] === 1));
    for (const [field, [amount, already]] of Object.entries(amountOf)) {
      if (marks(field) && Number(already || 0) !== 1 && !(round2(amount) > 0)) {
        return { status: 409, body: { error: 'Rien à percevoir sur cette échéance.', code: 'NOTHING_TO_COLLECT', field } };
      }
    }
  }
  // Rule 38 — a bucket already perceived is never marked again: a second tab, a replayed request or a
  // crafted one would re-date it (moving its accounting entry to another month) and rewrite its figures.
  const alreadyOf = {
    depositPaid: row.depositPaid, balancePaid: row.balancePaid, complementPaid: row.complementPaid,
    endOfStayComplementPaid: row.endOfStayComplementPaid, cautionReceived: row.cautionReceived, cautionReturned: row.cautionReturned,
  };
  const ALREADY_LABELS = {
    depositPaid: "L'acompte est déjà perçu.", balancePaid: 'Le solde est déjà perçu.',
    complementPaid: 'Le complément est déjà perçu.', endOfStayComplementPaid: 'Le complément de fin de séjour est déjà perçu.',
    cautionReceived: 'La caution est déjà reçue.', cautionReturned: 'La caution est déjà restituée.',
  };
  for (const [field, already] of Object.entries(alreadyOf)) {
    if ((body[field] === true || body[field] === 1) && Number(already || 0) === 1) {
      return { status: 409, body: { error: `${ALREADY_LABELS[field]} Relire la fiche.`, code: 'ALREADY_PAID', field } };
    }
  }
  // Rule 38 — the caisse-interne flag marks a complement too: sent on one already perceived with another day, it would
  // re-date it (moving its accounting entry to another month), so it meets the same refusal as the flag itself.
  // Sent with the day it already stores (or none) it is the move to the caisse interne, which stays allowed.
  for (const [flagField, dateField] of PAID_DATE_FIELDS) {
    const cashField = PAID_CASH_FIELDS[flagField];
    if (!cashField || !(body[cashField] === true || body[cashField] === 1) || Number(alreadyOf[flagField] || 0) !== 1) continue;
    if (body[dateField] !== undefined && body[dateField] !== null && body[dateField] !== ''
      && String(body[dateField]).slice(0, 10) !== String(row[dateField] || '').slice(0, 10)) {
      return { status: 409, body: { error: `${ALREADY_LABELS[flagField]} Relire la fiche.`, code: 'ALREADY_PAID', field: cashField } };
    }
  }
  // Rule 68 (D20) — the end-of-stay complement is collected after the check-out, by every path that marks it.
  {
    const refusal = endOfStayMarkRefusal(row, body, today);
    if (refusal) return refusal;
  }
  // Rule 34 — a payout is received with its transfer (and the commission it implies): the two figures
  // ride the mark, under its guards, so a past or locked fiche never needs a full save to record it.
  // Only on the reception itself (unpaid → paid) of a stay settled by a platform.
  const isPlatformStay = String(row.platform || 'direct').trim().toLowerCase() !== 'direct';
  for (const field of ['platformPayoutAmount', 'platformCommissionAmount']) {
    if (body[field] === undefined) continue;
    if (!(body.balancePaid === true || body.balancePaid === 1)) {
      return { status: 400, body: { error: 'Le virement se saisit avec la réception du versement.', code: 'PAYOUT_WITHOUT_MARK', field } };
    }
    if (!isPlatformStay) {
      return { status: 400, body: { error: 'Pas de virement de plateforme sur une réservation directe.', code: 'PAYOUT_NOT_PLATFORM', field } };
    }
    const n = Number(body[field]);
    if (body[field] === null || body[field] === '' || !Number.isFinite(n) || n < 0) {
      return { status: 400, body: { error: field === 'platformPayoutAmount' ? 'Virement reçu : montant requis.' : 'Commission invalide.', code: 'INVALID_AMOUNT', field } };
    }
    if (field === 'platformCommissionAmount') {
      const gross = grossOf(row, taxPaidOf({ platform: row.platform, box: row.platformTouristTaxAmount }));
      if (n > round2(gross) + 0.004) {
        return { status: 400, body: { error: `La commission dépasse le montant facturé (${formatEurosFr(gross)}).`, code: 'INVALID_AMOUNT', field } };
      }
    }
  }
  if (body.expectedAmountCents !== undefined && body.expectedAmountCents !== null) {
    const expected = Number(body.expectedAmountCents);
    if (!Number.isInteger(expected)) return { status: 400, body: { error: 'Montant attendu invalide.' } };
    const markedCount = ['depositPaid', 'balancePaid', 'complementPaid', 'endOfStayComplementPaid']
      .filter((f) => body[f] === true || body[f] === 1).length;
    if (markedCount > 1) {
      return { status: 400, body: { error: 'Un montant attendu ne vaut que pour une échéance à la fois.', code: 'AMBIGUOUS_EXPECTED_AMOUNT' } };
    }
    const storedOf = {
      depositPaid: row.depositAmount,
      balancePaid: row.balanceAmount,
      complementPaid: mergedComplementAmount(row),
      endOfStayComplementPaid: row.endOfStayComplementAmount,
    };
    const marked = Object.keys(storedOf).find((f) => body[f] === true || body[f] === 1);
    if (marked && Math.round(round2(storedOf[marked]) * 100) !== expected) {
      return { status: 409, body: { error: 'Le montant a changé entre-temps : relire la fiche.', code: 'AMOUNT_CHANGED' } };
    }
  }
  if (body.cautionReturned) {
    const receivedNow = body.cautionReceived === undefined ? Number(row.cautionReceived || 0) === 1 : Boolean(body.cautionReceived);
    if (!receivedNow) {
      return { status: 409, body: { error: 'La caution n\'a pas encore été reçue.', code: 'CAUTION_NOT_RECEIVED' } };
    }
    // Rule 12, reading of 2026-11-03 — a receipt sent without its date is stamped today below: the return is judged against that day.
    const receivedOn = body.cautionReceived
      ? (String(body.cautionReceivedDate || '').slice(0, 10) || String(today || '').slice(0, 10))
      : String(row.cautionReceivedDate || '').slice(0, 10);
    const returnedOn = String(body.cautionReturnedDate || today || '').slice(0, 10);
    if (receivedOn && returnedOn && returnedOn < receivedOn) {
      const [, m, d] = receivedOn.split('-');
      return { status: 400, body: { error: `Restitution avant la réception (${d}/${m}).`, code: 'INVALID_PAYMENT_DATE', field: 'cautionReturnedDate' } };
    }
  }
  return null;
}
// specs/payments/mixed-method-payments.md — every mark and undo of the PATCH goes through `updatePaymentCore`; a
// settlement never outlives the payment it described (`sync` drops it once its target is no longer paid).
// A mark can settle, defer or adjust what an open « Régler ma note » link was minted for: every successful write
// publishes `reservation.updated`, as `pendingController.settle` does (specs/sas/arrival-sas-rework.md rule 40).
function updatePayment(req, res) {
  const capture = captureRes();
  updatePaymentWrite(req, capture);
  if (capture.statusCode < 400) emitPluginEvent('reservation.updated', { reservationId: Number(req.params.id) });
  return res.status(capture.statusCode).json(capture.body);
}
function updatePaymentWrite(req, res) {
  if (req.body && req.body.tenders !== undefined) return updatePaymentSplit(req, res);
  // A note paid with several methods is corrected through its settlement: an edit in place (total, means, date)
  // would leave its lines describing another payment.
  const adjust = req.body && req.body.adjustMidStayNote;
  const settled = adjust && adjust.id != null
    ? paymentsPort.listSettlementsForTarget(Number(req.params.id), 'midStayNote', adjust.id) : [];
  if (settled.length > 0) {
    const oneCheque = settled.length === 1 && settled[0].tenders.length === 1 && settled[0].tenders[0].method === 'cheque';
    return res.status(409).json({
      error: oneCheque ? 'Cette note est payée par chèque : modifiez son encaissement plutôt.' : 'Ce paiement est réparti sur plusieurs moyens : modifiez-le plutôt.',
    });
  }
  const capture = captureRes();
  updatePaymentCore(req, capture);
  if (capture.statusCode < 400) paymentsPort.syncSettlements(Number(req.params.id));
  return res.status(capture.statusCode).json(capture.body);
}
const SPLIT_BUCKETS = ['deposit', 'balance', 'complement', 'endOfStayComplement'];
// The buckets a split mark of `bucket` pays: a complement mark carries the end of stay when it is merged with it.
const splitBucketsOf = (row, bucket) => (bucket === 'complement' && markCarriesEndOfStay(row) ? ['complement', 'endOfStayComplement'] : [bucket]);
/**
 * specs/payments/mixed-method-payments.md rules 1-14 — the same PATCH with tender lines: the lines are validated first,
 * the ordinary mark runs with all its guards (its caisse-interne flag set by rule 11), then the settlement is
 * recorded on what that mark just paid. A note settled for another total than announced is taken back.
 */
function updatePaymentSplit(req, res) {
  if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'Accès refusé.' });
  const id = Number(req.params.id);
  const { tenders, shortfall, ...rest } = req.body;
  const row = model.getRow(id);
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  const note = rest.settleMidStayNote || null;
  const flagged = SPLIT_BUCKETS.filter((b) => rest[`${b}Paid`] === true || rest[`${b}Paid`] === 1);
  if ((note ? 1 : 0) + flagged.length !== 1) {
    return res.status(400).json({ error: 'Un seul paiement à la fois.', field: 'tenders' });
  }
  // Rule 2 — a platform's money never changed hands at the desk.
  if (rest.platformPayoutAmount != null || rest.platformCommissionAmount != null
    || (['deposit', 'balance'].includes(flagged[0]) && !isDirectChannel(row.platform))) {
    return res.status(400).json({ error: 'Un versement de plateforme ne se répartit pas.', field: 'tenders' });
  }
  const prepared = paymentsPort.prepareSettlement({
    tenders, dueCents: rest.expectedAmountCents, shortfall,
    date: (note ? note.paidDate : rest[`${flagged[0]}PaidDate`]) || getTodayIsoDate(),
    reservationId: id, target: note ? { kind: 'midStayNote', buckets: [] } : { kind: 'bucket', buckets: splitBucketsOf(row, flagged[0]) },
  });
  if (!prepared.ok) return res.status(prepared.status || 400).json({ error: prepared.error, field: prepared.field, ...(prepared.code ? { code: prepared.code } : {}) });
  const body = { ...rest };
  if (note) body.settleMidStayNote = { ...note, cash: prepared.allInternal };
  else if (flagged[0] === 'complement') body.complementPaidCash = prepared.allInternal;
  else if (flagged[0] === 'endOfStayComplement') body.endOfStayComplementPaidCash = prepared.allInternal;
  // A note's total is the server's: it is checked on the note just written, not on the mark.
  if (note) delete body.expectedAmountCents;

  const before = model.getRow(id);
  const capture = captureRes();
  updatePaymentCore({ ...req, body }, capture);
  if (capture.statusCode >= 400) return res.status(capture.statusCode).json(capture.body);
  const after = model.getRow(id);

  let target;
  if (note) {
    const known = new Set(parseMidStayNotes(before.midStaySettledNotes).map((n) => String(n.id)));
    const written = parseMidStayNotes(after.midStaySettledNotes).find((n) => !known.has(String(n.id)));
    if (!written) return res.status(409).json({ error: 'Rien n\'a été encaissé.' });
    const totalCents = Math.round((Number(written.total) || 0) * 100);
    if (totalCents !== prepared.dueCents) {
      model.cancelMidStayNote(id, written.id);
      paymentsPort.syncSettlements(id);
      return res.status(409).json({ error: 'Le montant de la note a changé. Rechargez la fiche.', code: 'AMOUNT_CHANGED' });
    }
    target = { kind: 'midStayNote', key: written.id, date: written.paidDate, parts: [{ kind: 'note', key: written.id, amountCents: totalCents }] };
  } else {
    target = { kind: 'bucket', key: flagged[0], date: after[`${flagged[0]}PaidDate`], parts: paymentsPort.flippedParts(before, after) };
  }
  // Rule 11 — the acompte and the solde have no caisse-interne field on the PATCH: the service sets it.
  const recorded = paymentsPort.recordSettlement({
    reservationId: id, targetKind: target.kind, targetKey: target.key, paidDate: target.date || getTodayIsoDate(), prepared, parts: target.parts,
  });
  if (!recorded.ok) {
    if (note) model.cancelMidStayNote(id, target.key);
    else updatePaymentCore({ ...req, body: { [`${flagged[0]}Paid`]: false } }, captureRes());
    paymentsPort.syncSettlements(id);
    return res.status(recorded.status).json({ error: recorded.error });
  }
  return res.status(capture.statusCode).json(capture.body);
}
function updatePaymentCore(req, res) {
  // specs/sas/reception-role-checkin-only.md §3.5 rule 10 — a reception-only user may flip ONLY the
  // check-in/out status flags through this endpoint; every financial field in the same payload is
  // dropped before any processing (fail-closed field guard).
  if (isReceptionOnly(req.user)) {
    req.body = toReceptionPaymentPatch(req.body);
    const statusLock = receptionStatusLock(Number(req.params.id), req.body);
    if (statusLock) return res.status(403).json({ error: 'STATUS_LOCKED', reason: statusLock });
  }
  const financeError = validateFinanceInputs({
    depositAmount: { value: req.body.depositAmount, kind: 'money' },
    balanceAmount: { value: req.body.balanceAmount, kind: 'money' },
    cautionAmount: { value: req.body.cautionAmount, kind: 'money' },
  }, model.getRow(Number(req.params.id)));
  if (financeError) return res.status(400).json(financeErrorBody(financeError));
  const existing = model.getBasic(Number(req.params.id));
  if (!existing) return res.status(404).json({ error: 'Réservation non trouvée' });
  const cancelledPayment = readOnlyRefusal(db, Number(req.params.id));
  if (cancelledPayment && !cautionReturnOnCancelled(model.getRow(Number(req.params.id)), req.body)) {
    return res.status(cancelledPayment.status).json(cancelledPayment.body);
  }

  // specs/payments/reservation-payment-ledger.md rules 9, 11, 12 — the guards of a mark, all checked BEFORE
  // anything is written, so a refusal leaves the whole PATCH without effect.
  const markRefusal = paymentMarkRefusal(model.getRow(Number(req.params.id)) || {}, req.body, getTodayIsoDate());
  if (markRefusal) return res.status(markRefusal.status).json(markRefusal.body);
  // specs/payments/reservation-refunds.md rule 52 — a mark taken back never leaves book refunds above what stays collected.
  {
    const stored = model.getRow(Number(req.params.id)) || {};
    const changes = paymentPatchChanges(stored, req.body, getTodayIsoDate());
    const refusal = untickRefusal(stored, changes, financePort.listRefundsByReservation(Number(req.params.id)));
    if (refusal) return res.status(refusal.status).json(refusal.body);
    // specs/payments/mixed-method-payments.md rule 43 — nor a split payment matched at the bank.
    const reconciled = paymentsPort.takeBackReconciledRefusal(stored, changes);
    if (reconciled) return res.status(reconciled.status).json(reconciled.body);
  }

  // specs/sas/mid-stay-notes.md — settle / cancel a « note en séjour ». Runs FIRST: both actions are
  // transactional and self-contained, and a rejection must leave the whole PATCH without effect.
  const noteError = applyMidStayNoteActions(Number(req.params.id), req.body);
  if (noteError) return res.status(noteError.status).json(noteError.body);

  const markedBefore = model.getRow(Number(req.params.id));
  // The trace of the marks already committed: written on every exit, so a later bucket refused (409) does not leave an earlier one untraced.
  let marksTraced = false;
  const traceMarks = () => {
    if (marksTraced) return;
    marksTraced = true;
    const entries = paymentMarkEntries(markedBefore, model.getRow(Number(req.params.id)));
    if (entries.length > 0) model.addHistoryEntry(Number(req.params.id), 'update', entries);
  };
  const captureWarnings = [];
  const commissionNotices = [];
  const { depositPaid, depositPaidDate, balancePaid, balancePaidDate,
    complementPaid, complementPaidDate, complementPaidCash,
    complementDeferredToCheckout,
    endOfStayComplementPaid, endOfStayComplementPaidDate, endOfStayComplementPaidCash,
    cautionReceived, cautionReceivedDate, cautionReturned, cautionReturnedDate,
    checkInReady, checkInDone, checkOutDone } = req.body;
  const id = req.params.id;

  // Contribs capture (spec force-item-to-complement.md): on `*Paid` 0→1 flips we freeze the
  // per-bucket attribution across every child line + accommodation/tax portion, inside a single
  // transaction so capture + payment update commit or roll back together. The conservation
  // invariant is asserted inside `captureContribsOnFlip` → throw aborts the txn.
  if (depositPaid !== undefined) {
    const beforeRow = model.getRow(Number(id));
    const wasDepositPaid = Number(beforeRow?.depositPaid || 0) === 1;
    const willBeDepositPaid = Boolean(depositPaid);
    const date = willBeDepositPaid ? (depositPaidDate || localTodayIso()) : null;
    try {
      if (!wasDepositPaid && willBeDepositPaid) {
        // specs/plugins/plugins-phase-3a-online-payment.md rule 1 — the same write an online payment makes.
        // specs/payments/reservation-payment-ledger.md rule 37 — the money was received: a stay whose stored
        // amounts no longer match today's engine (priced under an earlier rule) keeps the payment, its
        // per-line split falls back to the stored amounts, and the operator is told.
        const recorded = recordStayPayment(stayPaymentDeps(), { reservationId: Number(id), bucket: 'deposit', paidDate: date, keepPaymentOnCaptureFailure: true, origin: 'fiche' });
        if (recorded && recorded.captureFailed && recorded.captureFailed.length) captureWarnings.push('deposit');
      } else db.transaction(() => {
        if (wasDepositPaid && !willBeDepositPaid) {
          clearContribsOnUnflip({ db, reservationId: Number(id), bucket: 'deposit' });
          // specs/payments/reservation-payment-ledger.md rule 35 — the acompte keeps the amount it was received
          // at, so undoing then redoing lands on the same amount instead of a re-priced one.
          model.updatePaymentField(
            "UPDATE reservations SET depositAmountOverride = depositAmount, updatedAt = datetime('now') WHERE id = ? AND depositAmount > 0",
            id,
          );
        }
        model.updatePaymentField(
          "UPDATE reservations SET depositPaid = ?, depositPaidDate = ?, updatedAt = datetime('now') WHERE id = ?",
          willBeDepositPaid ? 1 : 0, date, id,
        );
        // specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 15 — the fiche just took the bucket
        // over: the arrival SAS's ownership marker and its caisse-interne flag go with the flip.
        if (wasDepositPaid !== willBeDepositPaid) model.releaseStayBucket(Number(id), 'deposit');
      })();
    } catch (err) {
      traceMarks();
      return res.status(409).json({ error: `Capture des contributions impossible : ${err.message}`, code: 'CONTRIB_CAPTURE_FAILED' });
    }
  }
  // Rule 34 — the transfer and the commission of a payout, written with its reception.
  if (balancePaid && (req.body.platformPayoutAmount !== undefined || req.body.platformCommissionAmount !== undefined)) {
    const before = model.getRow(Number(id)) || {};
    const changes = [];
    for (const [field, label] of [['platformPayoutAmount', 'Virement reçu'], ['platformCommissionAmount', 'Commission solde']]) {
      if (req.body[field] === undefined) continue;
      const next = round2(req.body[field]);
      if (before[field] != null && round2(before[field]) === next) continue;
      model.updatePaymentField(`UPDATE reservations SET ${field} = ?, updatedAt = datetime('now') WHERE id = ?`, next, id);
      changes.push({ field, label, from: before[field] == null ? 'vide' : formatEurosFr(before[field]), to: formatEurosFr(next) });
    }
    if (changes.length > 0) model.addHistoryEntry(Number(id), 'update', changes);
    // A commission far above the platform's rate is told, never refused (loop r1 prod-data-2: a payout typed without its thousands).
    if (req.body.platformCommissionAmount !== undefined) {
      const stayRow = model.getRow(Number(id)) || {};
      const platformRow = platformsModel.findForStay(stayRow.platform);
      const odd = platformCommissionOdd({
        commission: Number(stayRow.platformCommissionAmount || 0) + Number(stayRow.acompteCommissionAmount || 0),
        gross: stayRow.platformGrossAmount || stayRow.finalPrice,
        platformLabel: platformRow ? platformRow.name : stayRow.platform,
        configuredPercent: platformRow ? platformRow.commissionPercent : null,
      });
      if (odd) commissionNotices.push(odd.text);
    }
  }
  if (balancePaid !== undefined) {
    const beforeRow = model.getRow(Number(id));
    const wasBalancePaid = Number(beforeRow?.balancePaid || 0) === 1;
    const willBeBalancePaid = Boolean(balancePaid);
    const date = willBeBalancePaid ? (balancePaidDate || localTodayIso()) : null;
    try {
      if (!wasBalancePaid && willBeBalancePaid) {
        // specs/payments/reservation-payment-ledger.md rule 37 — the money was received: a stay whose stored
        // amounts no longer match today's engine (priced under an earlier rule) keeps the payment, its
        // per-line split falls back to the stored amounts, and the operator is told.
        const recorded = recordStayPayment(stayPaymentDeps(), { reservationId: Number(id), bucket: 'balance', paidDate: date, keepPaymentOnCaptureFailure: true, origin: 'fiche' });
        if (recorded && recorded.captureFailed && recorded.captureFailed.length) captureWarnings.push('balance');
      } else db.transaction(() => {
        if (wasBalancePaid && !willBeBalancePaid) {
          clearContribsOnUnflip({ db, reservationId: Number(id), bucket: 'balance' });
        }
        model.updatePaymentField(
          "UPDATE reservations SET balancePaid = ?, balancePaidDate = ?, updatedAt = datetime('now') WHERE id = ?",
          willBeBalancePaid ? 1 : 0, date, id,
        );
        if (wasBalancePaid !== willBeBalancePaid) model.releaseStayBucket(Number(id), 'balance');
      })();
    } catch (err) {
      traceMarks();
      return res.status(409).json({ error: `Capture des contributions impossible : ${err.message}`, code: 'CONTRIB_CAPTURE_FAILED' });
    }
  }
  // specs/sas/defer-arrival-complement-to-checkout.md §3.3 rules 12-14 — « Percevoir en fin de séjour »
  // from the fiche. It writes the SAME column the arrival SAS recap writes: one marker, two entry
  // points, the last gesture wins. Traced in the history (rule 19): it is a money decision.
  if (complementDeferredToCheckout !== undefined) {
    const beforeDefer = model.getRow(Number(id));
    const was = Number(beforeDefer?.complementDeferredToCheckout || 0) === 1;
    const next = Boolean(complementDeferredToCheckout);
    if (was !== next) {
      const label = (v) => (v ? 'Perçu en fin de séjour' : 'Perçu à l\'arrivée');
      model.setComplementDeferredToCheckout(Number(id), next);
      model.addHistoryEntry(Number(id), 'update', [
        { field: 'complementDeferredToCheckout', label: 'Complément d\'arrivée', from: label(was), to: label(next) },
      ]);
    }
  }
  if (complementPaid !== undefined || complementPaidCash !== undefined) {
    // Arrival complement: normal (compta) paid OR « payé en liquide » (cash, off the books — spec
    // cash-complement-and-endofstay-finance.md §3.2). See resolveComplementPayment for the rules.
    const before = model.getRow(Number(id));
    const today = localTodayIso();
    const { paid, cash, date } = resolveComplementPayment({
      paidInput: complementPaid, cashInput: complementPaidCash, dateInput: complementPaidDate,
      prevPaid: before?.complementPaid, prevCash: before?.complementPaidCash, prevDate: before?.complementPaidDate,
      today,
    });
    model.updatePaymentField(
      "UPDATE reservations SET complementPaid = ?, complementPaidDate = ?, complementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?",
      paid, date, cash, id,
    );
    // specs/payments/single-payment-at-check-in.md §3.2 rules 8-9 — a complement FLIPPED from the fiche stops
    // being the SAS's: its ownership marker goes, and so does any single payment that named it. Only
    // on a real change, so saving the fiche for an unrelated reason never dissolves a group.
    if (Number(before?.complementPaid || 0) !== Number(paid || 0)) model.releaseComplementBucket(Number(id));
    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.1 rule 3 (élargi le 2026-08-22) —
    // encaisser le complément d'arrivée le CLÔT : on fige ici l'état des extras, pour que tout ce qui
    // sera vendu ensuite parte au complément de fin de séjour au lieu de se perdre entre les
    // échéances. Idempotent : une base déjà posée n'est jamais réécrite.
    if (paid) model.captureArrivalExtrasBaseline(Number(id));
    if (paid && Number(before?.complementPaid || 0) !== 1) stampComplementPaidSplit(db, Number(id));
    // specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 8 — when the complement was deferred to
    // check-out, the fiche shows ONE card for ONE collection: marking it paid (or « caisse interne »)
    // settles BOTH buckets with the same date, and un-marking (or switching the caisse of) a card settled
    // together carries both. The amounts stay separate in the DB — only the payment marking is shared.
    // Rule 22 (audit R28-C-M1, verification V1): never an end of stay collected apart, so a mark never
    // re-dates, nor an un-tick clears, an end of stay collected on its own.
    if (markCarriesEndOfStay(before)
      && endOfStayComplementPaid === undefined && endOfStayComplementPaidCash === undefined) {
      model.updatePaymentField(
        "UPDATE reservations SET endOfStayComplementPaid = ?, endOfStayComplementPaidDate = ?, endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?",
        paid, date, cash, id,
      );
      // Rule 26 (audit R29-M-L1) — the end of stay flipped by the merged card is released as the explicit path below releases it.
      if (Number(before?.endOfStayComplementPaid || 0) !== Number(paid || 0)) {
        model.releaseEndOfStayBucket(Number(id));
        model.clearEndOfStayDepartureMarker(Number(id));
      }
    }
  }
  if (endOfStayComplementPaid !== undefined || endOfStayComplementPaidCash !== undefined) {
    // End-of-stay complement (departure SAS): same paid / cash model as the arrival complement (§3.1).
    const before = model.getRow(Number(id));
    const today = localTodayIso();
    const { paid, cash, date } = resolveComplementPayment({
      paidInput: endOfStayComplementPaid, cashInput: endOfStayComplementPaidCash, dateInput: endOfStayComplementPaidDate,
      prevPaid: before?.endOfStayComplementPaid, prevCash: before?.endOfStayComplementPaidCash, prevDate: before?.endOfStayComplementPaidDate,
      today,
    });
    model.updatePaymentField(
      "UPDATE reservations SET endOfStayComplementPaid = ?, endOfStayComplementPaidDate = ?, endOfStayComplementPaidCash = ?, updatedAt = datetime('now') WHERE id = ?",
      paid, date, cash, id,
    );
    // specs/payments/single-payment-from-the-fiche.md rule 2bis — flipped from the fiche, it leaves any single
    // payment that named it: the group must never claim a collection that is no longer true.
    if (Number(before?.endOfStayComplementPaid || 0) !== Number(paid || 0)) {
      model.releaseEndOfStayBucket(Number(id));
      // …et ce n'est plus le SAS départ qui possède cet encaissement, quel que soit le sens du
      // basculement (specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis).
      model.clearEndOfStayDepartureMarker(Number(id));
    }
  }
  if (cautionReceived !== undefined) {
    const date = cautionReceivedDate || (cautionReceived ? localTodayIso() : null);
    if (cautionReceived) {
      // specs/payments/caution-live-from-property.md §3 rule 2 — freeze the live property caution on receipt.
      // Multi-property-stays rule 19 — a composed stay freezes the sum of its properties' cautions.
      const composedCaution = cautionDefaultOf(db, id);
      model.updatePaymentField('UPDATE reservations SET cautionReceived = 1, cautionReceivedDate = ?, cautionAmount = COALESCE(?, (SELECT defaultCautionAmount FROM read_properties WHERE id = reservations.propertyId)), cautionWaived = 0, updatedAt = datetime(\'now\') WHERE id = ?', date, composedCaution, id);
    } else {
      // specs/payments/reservation-payment-ledger.md rule 14 — undoing the receipt undoes the return too: a
      // caution never received cannot have been given back.
      model.updatePaymentField('UPDATE reservations SET cautionReceived = 0, cautionReceivedDate = NULL, cautionReturned = 0, cautionReturnedDate = NULL, updatedAt = datetime(\'now\') WHERE id = ?', id);
    }
  }
  if (cautionReturned !== undefined) {
    // Rule 66 — a return date is written only with the return itself (rule 14: never returned, never dated).
    const date = cautionReturned ? (cautionReturnedDate || localTodayIso()) : null;
    model.updatePaymentField('UPDATE reservations SET cautionReturned = ?, cautionReturnedDate = ?, updatedAt = datetime(\'now\') WHERE id = ?', cautionReturned ? 1 : 0, date, id);
  }
  if (checkInReady !== undefined) {
    model.updatePaymentField('UPDATE reservations SET checkInReady = ?, updatedAt = datetime(\'now\') WHERE id = ?', checkInReady ? 1 : 0, id);
  }
  if (checkInDone !== undefined) {
    // specs/pricing/pricing-components.md rule 103 — unticking undoes the false start the tick made (its baseline, the lines it carved out).
    if (checkInDone) model.updatePaymentField('UPDATE reservations SET checkInDone = ?, updatedAt = datetime(\'now\') WHERE id = ?', 1, id);
    else require('../utils/extraSale').unmarkArrival(Number(id));
  }
  if (checkOutDone !== undefined) {
    model.updatePaymentField('UPDATE reservations SET checkOutDone = ?, updatedAt = datetime(\'now\') WHERE id = ?', checkOutDone ? 1 : 0, id);
  }
  // specs/plugins/plugins-phase-3a-online-payment.md rule 23 — a bucket settled by hand retires its open link
  // at once; the next poll deactivates it at the provider after checking it was not paid meanwhile.
  if (depositPaid || balancePaid || complementPaid) {
    try { paymentsPort.retireSettledLinks(); } catch { /* no link table: nothing to retire */ }
  }
  // A mark taken or undone leaves its trace: who received what, and when (reservation-payment-ledger rule 23 reading of 2026-11-28).
  traceMarks();
  const warning = [
    captureWarnings.length ? 'Encaissement enregistré. Ses montants diffèrent du calcul actuel du séjour : la répartition comptable reprend les montants enregistrés.' : null,
    ...commissionNotices,
  ].filter(Boolean).join(' ');
  res.json(warning ? { ok: true, warning } : { ok: true });
}

module.exports = { paymentMarkRefusal, updatePayment };
