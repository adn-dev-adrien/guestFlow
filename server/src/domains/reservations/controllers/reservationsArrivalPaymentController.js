/**
 * The arrival payment: its view, the settle endpoint and the changes a payment patch makes to the complement.
 * Part of the reservations controller (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file; `reservationsController.js` re-exports the endpoints.
 */
const financePort = require('../ports/finance');
const paymentsPort = require('../ports/payments');
const { groupMeansLabel, parseGroup, collectibleArrivalBuckets } = require('../../pricing/utils/arrivalPaymentGroup');
const { endOfStayCollectRefusal, isCheckoutDone } = require('../utils/endOfStayCheckout');
const { validateArrivalPaymentDate } = require('../utils/arrivalPaymentDate');
const { buildArrivalPaymentDetail } = require('../utils/arrivalPaymentDetail');
const { resolveArrivalPaymentAdjustment } = require('../utils/arrivalPaymentAdjustment');
const { getTodayIsoDate } = require('../../pricing/utils/reservationHelpers');
const { arrivalPaymentText, coveredText, historyMoney } = require('../utils/arrivalPaymentHistoryText');
const { resolveComplementPayment } = require('../utils/complementPayment');
const reservationsModel = require('../models/reservationsModel');
const { bookingDayOf } = require('../../settings/utils/vatRegime');
const { roundMoneyStrict } = require('../../../shared/money');
const { isReceptionOnly } = require('../../settings/constants/roles');
const { isComplementDeferred, mergedEndOfStayAmount, markCarriesEndOfStay } = require('../utils/checkoutComplement');
const { untickRefusal } = require('../utils/refundUntickGuard');
const { parseNotes: parseMidStayNotes } = require('../../pricing/utils/midStayExtras');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const model = reservationsModel;

/**
 * The arrival single payment, ready to render (specs/payments/single-payment-at-check-in.md §3.4 rule 16):
 * what was handed over, when, by what means, and which buckets it covered — with their amounts as
 * they stand now, so the operator sees what the collection paid for.
 */
function buildArrivalPaymentView(row) {
  const group = parseGroup(row.arrivalPaymentGroup);
  const label = {
    deposit: 'acompte', balance: 'solde', complement: 'complément',
    endOfStayComplement: 'complément de fin de séjour',
  };
  const amountOf = {
    deposit: row.depositAmount, balance: row.balanceAmount, complement: row.complementAmount,
    endOfStayComplement: row.endOfStayComplementAmount,
  };
  if (group) {
    // specs/sas/arrival-payment-detail-and-adjustment.md §3.1 — what the payment actually paid for. The
    // arrival complement's own itemisation is reused verbatim (offered lines included, so a geste
    // commercial stays visible at 0 €) rather than re-listed: one source for the SAS recap, the J-2
    // email and the fiche.
    const complementDetail = group.buckets.includes('complement')
      ? reservationsModel.buildArrivalComplementDetail(row.id, { includeOffered: true })
      : null;
    const detail = buildArrivalPaymentDetail(row, { buckets: group.buckets, complementDetail });
    const reduction = round2(row.arrivalPaymentReduction);
    const tip = round2(row.arrivalPaymentTip);
    // §3.2 — computed live from the lines, so the total the operator reads is always the sum of what
    // is printed above it, whatever a bucket did since the payment was recorded.
    const { floor } = resolveArrivalPaymentAdjustment({
      bucketsTotal: detail.bucketsTotal, accommodation: detail.accommodation, target: null,
    });
    return {
      at: group.at,
      total: round2(detail.bucketsTotal - reduction + tip),
      cash: group.cash === 1,
      means: groupMeansLabel(group, paymentsPort.listSettlementsFor(row.id)),
      covers: group.buckets.map((b) => ({
        bucket: b, label: label[b], amount: round2(amountOf[b]),
      })),
      lines: detail.lines,
      bucketsTotal: detail.bucketsTotal,
      accommodation: detail.accommodation,
      floor,
      reduction,
      tip,
    };
  }
  // specs/payments/single-payment-from-the-fiche.md rules 2-3 — no group yet: what could still be collected as
  // ONE payment. Fewer than two buckets is not an offer: the per-bucket buttons already cover it, and
  // calling a lone settlement « paiement unique » would be a lie.
  const collectible = collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }) });
  if (collectible.length < 2) return null;
  return {
    collectible: {
      total: roundMoneyStrict(collectible.reduce((sum, b) => sum + b.amount, 0)),
      buckets: collectible,
      // The earliest date the operator may pick — the collection cannot predate the booking.
      bookedAt: bookingDayOf(row.createdAt),
    },
  };
}
/**
 * specs/payments/single-payment-from-the-fiche.md §3.2-§3.3 — record (or undo) the single arrival payment
 * from the fiche. The date is the operator's and is validated here, BEFORE the transaction opens, so
 * a refused date never leaves a half-written payment behind.
 */
// specs/payments/mixed-method-payments.md — the single arrival payment with tender lines (`mode: 'split'`), and the
// settlements kept in step with every other mode.
function settleArrivalPayment(req, res) {
  const id = Number(req.params.id);
  const mode = String(req.body?.mode || '');
  const row = model.getRow(id);
  if (mode === 'adjust' && row && parseGroup(row.arrivalPaymentGroup)
    && paymentsPort.listSettlementsForTarget(id, 'arrivalGroup', parseGroup(row.arrivalPaymentGroup).at).length > 0) {
    return res.status(409).json({ error: 'Ce paiement est réparti sur plusieurs moyens : modifiez-le plutôt.' });
  }
  if (mode !== 'split') {
    const capture = captureRes();
    settleArrivalPaymentCore(req, capture);
    if (capture.statusCode < 400) paymentsPort.syncSettlements(id);
    return res.status(capture.statusCode).json(capture.body);
  }
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'FORBIDDEN' });
  const collectible = collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }) });
  const dueCents = collectible.reduce((sum, b) => sum + Math.round(Number(b.amount) * 100), 0);
  if (dueCents > 0 && paymentsPort.settlementToCents(req.body?.expectedAmountCents) !== dueCents) {
    return res.status(409).json({ error: 'Le montant à encaisser a changé. Rechargez la fiche.', code: 'AMOUNT_CHANGED' });
  }
  const prepared = paymentsPort.prepareSettlement({
    tenders: req.body?.tenders, dueCents, shortfall: req.body?.shortfall, date: req.body?.date || getTodayIsoDate(),
    reservationId: id, target: { kind: 'arrivalGroup', buckets: collectible.map((b) => b.bucket) },
  });
  if (dueCents > 0 && !prepared.ok) return res.status(prepared.status || 400).json({ error: prepared.error, field: prepared.field, ...(prepared.code ? { code: prepared.code } : {}) });

  const before = model.getRow(id);
  const capture = captureRes();
  settleArrivalPaymentCore({ ...req, paidWith: prepared.lines, body: { ...req.body, mode: prepared.allInternal ? 'cash' : 'card' } }, capture);
  if (capture.statusCode >= 400) return res.status(capture.statusCode).json(capture.body);
  const after = model.getRow(id);
  const group = parseGroup(after.arrivalPaymentGroup);
  const parts = paymentsPort.flippedParts(before, after);
  const target = group
    ? { kind: 'arrivalGroup', key: group.at, date: group.at }
    : { kind: 'bucket', key: parts[0] && parts[0].kind, date: parts[0] && after[`${parts[0].kind}PaidDate`] };
  const recorded = paymentsPort.recordSettlement({
    reservationId: id, targetKind: target.kind, targetKey: target.key, paidDate: target.date || getTodayIsoDate(), prepared, parts,
  });
  if (!recorded.ok) {
    settleArrivalPaymentCore({ ...req, body: { mode: 'undo' } }, captureRes());
    paymentsPort.syncSettlements(id);
    return res.status(recorded.status).json({ error: recorded.error });
  }
  const detailed = model.getByIdWithDetails(id);
  return res.json({ arrivalPayment: buildArrivalPaymentView(detailed || model.getRow(id)), reservation: model.getRow(id) });
}
function settleArrivalPaymentCore(req, res) {
  const id = Number(req.params.id);
  const row = model.getRow(id);
  if (!row) return res.status(404).json({ error: 'Réservation non trouvée' });
  // Fail-closed: the reception role never sees the stay amounts, so it never settles them either.
  if (isReceptionOnly(req.user)) return res.status(403).json({ error: 'FORBIDDEN' });

  const mode = String(req.body?.mode || '');
  if (!['card', 'cash', 'undo', 'adjust'].includes(mode)) {
    return res.status(400).json({ error: 'Mode de règlement inconnu.' });
  }

  // specs/sas/arrival-payment-detail-and-adjustment.md §3.2 — what the guest ACTUALLY handed over. Not a
  // settlement: the buckets, their dates and their means are left exactly as they are; only the
  // réduction accordée (or the pourboire) is written, derived server-side and clamped to the
  // accommodation. `null` clears it.
  if (mode === 'adjust') {
    const raw = req.body?.total;
    const cleared = raw === null || raw === undefined || raw === '';
    const target = cleared ? null : Number(raw);
    if (!cleared && !Number.isFinite(target)) {
      return res.status(400).json({ error: 'Le total encaissé doit être un montant.' });
    }
    const before = round2(parseGroup(row.arrivalPaymentGroup)?.total);
    const resolved = model.setArrivalPaymentAdjustment(id, { target });
    if (!resolved) return res.status(400).json({ error: 'ADJUST_NO_GROUP' });
    const detailed = model.getByIdWithDetails(id);
    if (resolved.total !== before) {
      const gesture = resolved.reduction > 0
        ? ` (réduction ${historyMoney(resolved.reduction)})`
        : (resolved.tip > 0 ? ` (pourboire ${historyMoney(resolved.tip)})` : '');
      model.addHistoryEntry(id, 'update', [{
        field: 'arrivalPaymentAdjustment',
        label: "Total encaissé à l'arrivée",
        fromText: historyMoney(before),
        toText: `${historyMoney(resolved.total)}${gesture}`,
      }]);
    }
    return res.json({ arrivalPayment: buildArrivalPaymentView(detailed), reservation: model.getRow(id) });
  }

  let date;
  if (mode !== 'undo') {
    const checked = validateArrivalPaymentDate(req.body?.date, {
      today: getTodayIsoDate(),
      bookedAt: bookingDayOf(row.createdAt),
    });
    if (!checked.ok) return res.status(400).json({ error: checked.reason });
    date = checked.date;
    // Rule 68 (D20) — before the check-out the end-of-stay complement is not part of it: when it is all that
    // is left, the answer says why rather than « nothing to collect ».
    if (collectibleArrivalBuckets(row, { endOfStayCollectible: isCheckoutDone(row, { today: getTodayIsoDate() }) }).length === 0) {
      const eosOnly = collectibleArrivalBuckets(row, { endOfStayCollectible: true }).length > 0;
      const refusal = eosOnly ? endOfStayCollectRefusal(row, { today: getTodayIsoDate() }) : null;
      if (refusal) return res.status(refusal.status).json(refusal.body);
      return res.status(409).json({ error: 'Il n\'y a plus rien à encaisser sur cette réservation.' });
    }
  }

  // specs/payments/reservation-refunds.md rule 52 — the undo takes every bucket of the group back, and its réduction or pourboire.
  if (mode === 'undo') {
    const refusal = untickRefusal(row, arrivalUndoChanges(row), financePort.listRefundsByReservation(id));
    if (refusal) return res.status(refusal.status).json(refusal.body);
    // specs/payments/mixed-method-payments.md rule 43 — nor a split payment matched at the bank.
    const reconciled = paymentsPort.takeBackReconciledRefusal(row, arrivalUndoChanges(row));
    if (reconciled) return res.status(reconciled.status).json(reconciled.body);
  }
  const result = model.settleArrivalBuckets(id, { mode, date });
  const after = model.getRow(id);
  // The view itemises the payment, which needs the options / ressources of the fiche — `getRow`
  // carries only the reservation columns.
  const detailed = model.getByIdWithDetails(id);
  // specs/sas/arrival-departure-sas.md §3.7 — money decisions are always traceable.
  if (result.buckets.length > 0) {
    // specs/payments/single-payment-from-the-fiche.md rule 9 reading of 2026-11-10 (audit R44-RES-L2) — French amount, day, buckets.
    model.addHistoryEntry(id, 'update', mode === 'undo'
      ? [{ field: 'arrivalPayment', label: 'Paiement unique à l\'arrivée', fromText: `${historyMoney(result.total)} (${coveredText(result.buckets)})`, toText: 'annulé' }]
      : [{
        field: 'arrivalPayment',
        label: 'Paiement unique encaissé à l\'arrivée',
        fromText: null,
        toText: arrivalPaymentText({
          total: result.total, cash: mode === 'cash', date, buckets: result.buckets,
          // A payment in several methods is recorded as such just after: its methods are the request's.
          means: groupMeansLabel({ buckets: result.buckets, means: 'card' }, req.paidWith
            ? [{ parts: result.buckets.map((kind) => ({ kind })), tenders: req.paidWith }] : []),
        }),
      }]);
  }
  return res.json({ arrivalPayment: buildArrivalPaymentView(detailed || after), reservation: after });
}
const ARRIVAL_BUCKET_FLAGS = {
  deposit: 'depositPaid', balance: 'balancePaid', complement: 'complementPaid', endOfStayComplement: 'endOfStayComplementPaid',
};
function arrivalUndoChanges(row) {
  const group = parseGroup(row.arrivalPaymentGroup);
  if (!group) return {};
  return Object.fromEntries([['arrivalPaymentGroup', null], ...group.buckets.map((bucket) => [ARRIVAL_BUCKET_FLAGS[bucket], 0])]);
}
// The amounts a save's adjustment fields would write on the two complements; blank = no adjustment.
function adjustedComplementChanges(body) {
  const changes = {};
  const read = (field, column) => {
    const value = body[field];
    if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value))) changes[column] = Math.max(0, round2(value));
  };
  read('complementAmountOverride', 'complementAmount');
  read('endOfStayComplementAmountOverride', 'endOfStayComplementAmount');
  return changes;
}
// Whether a save's complement adjustment differs from the stored one: absent = left alone, blank = none (as the model stores it).
function complementOverrideMoved(sent, stored) {
  if (sent === undefined) return false;
  const read = (value) => (value === null || value === '' || !Number.isFinite(Number(value)) ? null : round2(Math.max(0, Number(value))));
  return read(sent) !== read(stored ?? null);
}
// What a mark of the complement card collects: the merged card holds the end of stay still due (defer rules 6, 22).
function mergedComplementAmount(row) {
  const arrival = Number(row.complementAmount || 0);
  return isComplementDeferred(row) ? arrival + mergedEndOfStayAmount(row) : arrival;
}
// What a payment PATCH would write on the money `comptaCollected` reads (rule 52), computed ahead of any write.
function paymentPatchChanges(row, body, today) {
  const changes = {};
  if (body.depositPaid === false) changes.depositPaid = 0;
  if (body.balancePaid === false) changes.balancePaid = 0;
  const resolved = (paidInput, cashInput, prevPaid, prevCash) => resolveComplementPayment({ paidInput, cashInput, prevPaid, prevCash, today });
  if (body.complementPaid !== undefined || body.complementPaidCash !== undefined) {
    const { paid, cash } = resolved(body.complementPaid, body.complementPaidCash, row.complementPaid, row.complementPaidCash);
    Object.assign(changes, { complementPaid: paid, complementPaidCash: cash });
    if (markCarriesEndOfStay(row)) {
      Object.assign(changes, { endOfStayComplementPaid: paid, endOfStayComplementPaidCash: cash });
    }
  }
  if (body.endOfStayComplementPaid !== undefined || body.endOfStayComplementPaidCash !== undefined) {
    const { paid, cash } = resolved(body.endOfStayComplementPaid, body.endOfStayComplementPaidCash, row.endOfStayComplementPaid, row.endOfStayComplementPaidCash);
    Object.assign(changes, { endOfStayComplementPaid: paid, endOfStayComplementPaidCash: cash });
  }
  const { cancelMidStayNote: cancelled, adjustMidStayNote: adjusted } = body;
  if (cancelled || adjusted) {
    const notes = parseMidStayNotes(row.midStaySettledNotes)
      .filter((note) => !cancelled || Number(note.id) !== Number(cancelled.id))
      .map((note) => {
        if (!adjusted || Number(note.id) !== Number(adjusted.id)) return note;
        return {
          ...note,
          ...(adjusted.cash !== undefined ? { paidCash: adjusted.cash ? 1 : 0 } : {}),
          ...(adjusted.total === undefined || adjusted.total === null || adjusted.total === '' ? {} : { total: round2(adjusted.total) }),
        };
      });
    changes.midStaySettledNotes = JSON.stringify(notes);
  }
  return changes;
}
// A response object that keeps what a handler answered, so a wrapper can act on it before replying.
function captureRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

module.exports = { adjustedComplementChanges, buildArrivalPaymentView, captureRes, complementOverrideMoved, mergedComplementAmount, paymentPatchChanges, settleArrivalPayment };
