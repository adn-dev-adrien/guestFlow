/**
 * Recording a payment split over several methods (specs/payments/mixed-method-payments.md §3.4-§3.6) — the one place
 * that writes a settlement, shared by the fiche's endpoints and the SAS plugin.
 *
 * The ordinary gesture (a bucket marked paid, the single arrival payment, a note settled, an installment
 * collected) writes the paid flags with all its guards, exactly as before. This service validates the lines
 * BEFORE that gesture (`prepare`) and records them right AFTER it (`record`): which buckets the gesture just
 * paid (`flippedParts`), the settlement and its lines, the target's caisse-interne flag (rule 11) and one
 * history entry (rule 14).
 *
 * `collectRemainder` (rule 17) and `modify` (rules 20-25) act on settlements already recorded.
 */

const db = require('../../../database');
const settlementsModel = require('../models/paymentSettlementsModel');
const {
  validateSettlement, targetFigures, currentCentsOf, settlementText, frDate, euros, METHODS, toCents, hasUndatedCheque,
} = require('../../pricing/utils/paymentTenders');
const { parseGroup, serialiseGroup } = require('../../pricing/utils/arrivalPaymentGroup');
const { parseNotes } = require('../../pricing/utils/midStayExtras');
const { comptaCollected } = require('../../pricing/utils/reservationSettlement');
const { takeBackRefusal } = require('../../pricing/utils/pricing/refunds/judge');
const downloads = require('../models/accountingDownloadsModel');
const installmentsModel = require('../models/installmentsModel');
const financePort = require('../ports/finance');
const reservationsFinance = require('../../reservations/ports/finance');
const reservationsModel = require('../../reservations/models/reservationsModel');
const exportedWords = require('./exportedPaymentRefusal');
const { validateCollectionDate } = require('../../reservations/utils/arrivalPaymentDate');
const { syncStay: syncAllocations } = require('./paymentAllocationsSync');
const paymentSettlementServiceModel = require('../models/paymentSettlementServiceModel');
const stayPaymentWritesModel = require('../../reservations/models/stayPaymentWritesModel');

const BUCKETS = ['deposit', 'balance', 'complement', 'endOfStayComplement'];
const BUCKET_LABEL = {
  deposit: 'Acompte',
  balance: 'Solde',
  complement: "Complément d'arrivée",
  endOfStayComplement: 'Fin de séjour',
};
const AMOUNT_COLUMN = {
  deposit: 'depositAmount',
  balance: 'balanceAmount',
  complement: 'complementAmount',
  endOfStayComplement: 'endOfStayComplementAmount',
};

const { toCentsOrZero: cents } = require('../../../shared/money');
const isPaid = (row, bucket) => Number(row && row[`${bucket}Paid`] || 0) === 1 || Number(row && row[`${bucket}PaidCash`] || 0) === 1;
const getRow = (id) => paymentSettlementServiceModel.findReservationsById(db, Number(id));

function addHistory(reservationId, change) {
  try {
    stayPaymentWritesModel.insertHistoryRow(db, Number(reservationId), JSON.stringify([change]));
  } catch {
    // A minimal test schema without the history table: the payment stands anyway.
  }
}

const RECONCILED = 'Déjà rapproché avec la banque : défaites le rapprochement d\'abord.';
const TAKEN_BACK_IN_PART = 'Paiement en plusieurs moyens : annulez le paiement unique en entier.';
const CAISSE_SWITCH = 'Paiement en plusieurs moyens : passer par « Modifier ».';

// Whether the bank reconciliation holds a line on one of these receipt keys of the stay: the plugin's table, when it exists.
function hasBankLines(reservationId, keys) {
  if (!keys.length) return false;
  try {
    return Boolean(paymentSettlementServiceModel.findBankReconciliationLinesByReservationIdAndLedgerKey(db, keys.map(() => '?').join(','), Number(reservationId), ...keys));
  } catch {
    return false;
  }
}

// The receipts of a settlement: the cheque with a planned date is one of its own (cheque-planned-bank-date.md rule 11).
const receiptKeysOf = (settlementId) => [`settlement-${settlementId}`, `settlement-${settlementId}-cheque`];

// The receipts the reconciliation expects of a target as long as it is not split (expectedReceipts' ledger keys).
function plainReceiptKeys(target) {
  if (target.kind === 'installment') return target.installmentNumber != null ? [`installment-${target.installmentNumber}`] : [];
  const keys = (target.buckets || []).flatMap((b) => (b === 'complement' ? ['complement', 'checkoutComplement'] : [b]));
  return target.kind === 'arrivalGroup' ? ['group', ...keys] : keys;
}

/**
 * Rule 44 (audit R34-M-M1) — the acompte and the installments are the money a cancellation keeps and requalifies: on the
 * books whole or in the caisse whole, for their whole amount. An installment has no caisse interne at all.
 */
function retainedMoneyRefusal(target, prepared) {
  const lines = prepared.lines || [];
  if (target.kind === 'installment') {
    if (prepared.shortfallCents > 0) return 'Échéance : le montant entier, sans reste ni geste.';
    if (lines.some((l) => l.internal)) return 'Échéance : pas de caisse interne.';
    return null;
  }
  if (!(target.buckets || []).includes('deposit')) return null;
  if (prepared.shortfallCents > 0) return 'Acompte : le montant entier, sans reste ni geste.';
  if (lines.some((l) => l.internal) && lines.some((l) => !l.internal)) return 'Acompte : tout en compta ou tout en caisse interne.';
  return null;
}

/**
 * Rules 4-9, 15 — validates the lines before the gesture runs. `allInternal` is the caisse-interne flag the
 * gesture must write (rule 11): every line in the caisse and nothing left to collect.
 *
 * `date` is the day the money is received, today by default: a cheque's planned bank date is judged against it.
 * With `target` ({ kind, buckets, installmentNumber }) the target is judged too: rule 44 (the acompte and the
 * installments) and, with `reservationId`, rule 43 (a plain receipt of the target already matched at the bank, 409).
 */
function prepare({ tenders, dueCents, shortfall, reservationId = null, target = null, date = null, keptUndatedCheque = false }) {
  const v = validateSettlement({ tenders, dueCents, shortfall, receivedDate: date, keptUndatedCheque });
  if (!v.ok) return v;
  const prepared = { ...v, dueCents: toCents(dueCents), allInternal: v.lines.every((l) => l.internal) && v.shortfallKind !== 'due' };
  if (!target) return prepared;
  const retained = retainedMoneyRefusal(target, prepared);
  if (retained) return { ok: false, error: retained, field: 'tenders' };
  if (reservationId != null && hasBankLines(reservationId, plainReceiptKeys(target))) {
    return { ok: false, status: 409, code: 'SETTLEMENT_RECONCILED', error: RECONCILED, field: 'tenders' };
  }
  if (reservationId != null && datedCents(prepared.lines) > 0) {
    const exported = exportedRefusal(reservationId, target, otherBooksCents(prepared.lines));
    if (exported) return { ok: false, ...exported, field: 'tenders' };
  }
  return prepared;
}

// specs/payments/cheque-planned-bank-date.md rule 23 — money of a dated cheque, money of anything else in the books (internal cash is not).
const isDated = (line) => line.method === 'cheque' && Boolean(line.plannedBankDate);
const datedCents = (lines) => (lines || []).filter(isDated).reduce((sum, l) => sum + Number(l.amountCents), 0);
const otherBooksCents = (lines) => (lines || []).filter((l) => !isDated(l) && !l.internal).reduce((sum, l) => sum + Number(l.amountCents), 0);

/**
 * A downloaded file already writes money of this target as something else than a dated cheque — held in the file, or booked on a day
 * inside a downloaded month — so a cheque recorded on it would be written a second time. `target`: `{ kind, buckets, installmentNumber,
 * noteId }`.
 */
function exportedRefusal(reservationId, target, keptCents = 0) {
  const covered = new Set(settlementsModel.listFor(reservationId).flatMap((s) => s.parts.map((p) => p.kind)));
  const buckets = (target.buckets || []).filter((b) => !covered.has(b));
  const keys = [...buckets];
  if (target.kind === 'installment' && target.installmentNumber != null) keys.push(`installment:${target.installmentNumber}`);
  if (target.kind === 'midStayNote' && target.noteId != null) keys.push(`note:${target.noteId}`);
  // Money the files write as anything but a cheque stays so: `keptCents` of it, the part this recording does not put on a cheque.
  const written = keys.map((k) => downloads.heldMoney(db, `${Number(reservationId)}|${k}`)).filter((h) => h.cents > 0);
  if (written.length) {
    return written.reduce((sum, h) => sum + h.cents, 0) > keptCents ? exportedWords.becomesCheque(written[0].month) : null;
  }
  const row = buckets.length ? getRow(reservationId) || {} : {};
  const month = buckets
    .filter((b) => Number(row[`${b}Paid`] || 0) === 1 && Number(row[`${b}PaidCash`] || 0) !== 1)
    .map((b) => downloads.writtenMonth(db, [], row[`${b}PaidDate`])).find(Boolean);
  return month ? exportedWords.becomesCheque(month) : null;
}

// The keys a download files a settlement's money under.
const downloadKeys = (settlement) => (settlement.parts || []).map((part) => {
  if (BUCKETS.includes(part.kind)) return `${settlement.reservationId}|${part.kind}`;
  if (part.kind === 'note') return `${settlement.reservationId}|note:${part.key}`;
  const installment = part.kind === 'installment' && installmentsModel.findById(part.key);
  return installment ? `${settlement.reservationId}|installment:${installment.number}` : null;
}).filter(Boolean);

/**
 * Rules 10 and 23 — why a dated cheque cannot be recorded on `target` (a matched receipt, or money a download already writes), asked
 * before a commit writes anything. → `{ status, body }` or null.
 */
function datedChequeRefusal(reservationId, target) {
  if (hasBankLines(reservationId, plainReceiptKeys(target))) return { status: 409, body: { error: RECONCILED, code: 'SETTLEMENT_RECONCILED' } };
  const exported = exportedRefusal(reservationId, target);
  return exported ? { status: exported.status, body: { error: exported.error, code: exported.code } } : null;
}

/**
 * Rule 23 — a correction the downloaded files could not follow: exported money becoming a cheque, an exported cheque changing method,
 * or a pending cheque changing method on a day whose month is already downloaded.
 */
function correctionRefusal(current, lines, date) {
  const was = current.tenders;
  if (datedCents(lines) > datedCents(was) && otherBooksCents(lines) < otherBooksCents(was)) {
    const month = downloads.writtenMonth(db, downloadKeys(current), current.paidDate);
    if (month) return exportedWords.becomesCheque(month);
  }
  const otherCents = (l) => l.filter((x) => !isDated(x)).reduce((sum, x) => sum + Number(x.amountCents), 0);
  if (datedCents(lines) < datedCents(was) && otherCents(lines) > otherCents(was)) {
    const held = downloads.heldCheques(db).get(`settlement-${current.id}-cheque`);
    if (held) return exportedWords.leavesCheque(held.slice(0, 7));
    const month = otherBooksCents(lines) > otherBooksCents(was) && downloads.closedMonth(db, date);
    if (month) return exportedWords.datedInExport(month);
  }
  return null;
}

/**
 * Rule 43 (audit R34-EXT-1) — a gesture that would take back a split payment whose receipt is matched at the bank is
 * refused, like its correction (rule 22): the bank line would point at a receipt that no longer exists. Rule 51 — nor
 * one that would take back only part of a payment over several buckets; rule 53 — nor a caisse switch on a bucket a
 * payment with several methods paid.
 * @param {object} row the stay as stored; @param {object} changes the columns the gesture would write
 */
function takeBackReconciledRefusal(row, changes) {
  if (!row || row.id == null) return null;
  const next = { ...row, ...changes };
  const dropped = settlementsModel.droppedBy ? settlementsModel.droppedBy(next) : [];
  // Rule 51 (audit R34 NEW-2) — a payment that paid several buckets is taken back whole: un-paying one of them would
  // drop the settlement and leave the others paid in full on the books.
  const inPart = dropped.some((s) => {
    const buckets = (s.parts || []).map((p) => p.kind).filter((k) => BUCKETS.includes(k));
    return buckets.length > 1 && buckets.some((b) => isPaid(next, b));
  });
  if (inPart) return { status: 409, body: { error: TAKEN_BACK_IN_PART, code: 'SPLIT_TAKEN_BACK_IN_PART' } };
  // Rule 53 — nor is a bucket paid with several methods switched to or from the caisse interne: its lines say where its
  // money is (rule 11), and only their correction moves it.
  const droppedIds = new Set(dropped.map((s) => s.id));
  const switched = (settlementsModel.listFor ? settlementsModel.listFor(row.id) : [])
    .filter((s) => !droppedIds.has(s.id))
    .some((s) => (s.parts || []).some((p) => BUCKETS.includes(p.kind)
      && Number(next[`${p.kind}PaidCash`] || 0) !== Number(row[`${p.kind}PaidCash`] || 0)));
  if (switched) return { status: 409, body: { error: CAISSE_SWITCH, code: 'SPLIT_CAISSE_SWITCH' } };
  if (hasBankLines(row.id, dropped.flatMap((s) => receiptKeysOf(s.id)))) return { status: 409, body: { error: RECONCILED, code: 'SETTLEMENT_RECONCILED' } };
  rememberTakenBack(row, next);
  return null;
}

// cheque-planned-bank-date rule 23 — what is about to be un-paid stays known as written by a file that cannot say so itself.
function rememberTakenBack(row, next) {
  for (const bucket of BUCKETS) {
    if (!isPaid(row, bucket) || isPaid(next, bucket) || Number(row[`${bucket}PaidCash`] || 0) === 1) continue;
    downloads.rememberPaid(db, `${Number(row.id)}|${bucket}`, cents(row[AMOUNT_COLUMN[bucket]]), row[`${bucket}PaidDate`]);
  }
}

const listFor = (reservationId) => settlementsModel.listFor(reservationId);

// The buckets a gesture just paid: unpaid in `before`, paid in `after`, with the amount they were paid at.
function flippedParts(before, after) {
  return BUCKETS
    .filter((b) => !isPaid(before, b) && isPaid(after, b))
    .map((b) => ({ kind: b, key: b, amountCents: cents(after[AMOUNT_COLUMN[b]]) }));
}

function targetLabel(targetKind, targetKey, parts = []) {
  if (targetKind === 'arrivalGroup') return 'Paiement unique';
  if (targetKind === 'midStayNote') return 'Note en séjour';
  if (targetKind === 'installment') return 'Échéance';
  return BUCKET_LABEL[(parts[0] && parts[0].kind) || targetKey] || 'Paiement';
}

// A target's figures at what it is worth now (rule 39): a bucket's amount may have moved since it was settled.
function figuresNow(reservationId, settlements, planned = {}) {
  return targetFigures(settlements, { currentCents: currentCentsOf(settlements[0] && settlements[0].parts, { ...getRow(reservationId), ...planned }) });
}

/**
 * Rule 11 — the target's own caisse-interne flag follows its settlements: set only when every line of every
 * settlement is in the caisse and nothing is left to collect. Refreshes the stay's aggregates.
 */
function applyCashFlag(reservationId, targetKind, targetKey) {
  const settlements = settlementsModel.listForTarget(reservationId, targetKind, targetKey);
  if (settlements.length === 0) return;
  const flag = figuresNow(reservationId, settlements).allInternal ? 1 : 0;
  const parts = settlements[0].parts || [];
  db.transaction(() => {
    const row = getRow(reservationId);
    if (targetKind === 'bucket') {
      for (const p of parts) {
        if (BUCKETS.includes(p.kind)) stayPaymentWritesModel.stampPaidCash(db, p.kind, flag, Number(reservationId));
      }
    } else if (targetKind === 'arrivalGroup') {
      const group = parseGroup(row && row.arrivalPaymentGroup);
      if (group) {
        stayPaymentWritesModel.updateReservationsArrivalPaymentGroup(db, serialiseGroup({ ...group, cash: flag }), Number(reservationId));
        for (const b of group.buckets) stayPaymentWritesModel.stampPaidCash(db, b, flag, Number(reservationId));
      }
    } else if (targetKind === 'midStayNote') {
      const notes = parseNotes(row && row.midStaySettledNotes);
      const next = notes.map((n) => (String(n.id) === String(targetKey) ? { ...n, paidCash: flag } : n));
      stayPaymentWritesModel.updateReservationsMidStaySettledNotes(db, JSON.stringify(next), Number(reservationId));
    }
  })();
  settlementsModel.sync(reservationId);
}

/**
 * Records the settlement of a gesture that just succeeded (rules 10-14).
 * @returns {{ ok:true, settlementId:number } | { ok:false, status:number, error:string }}
 */
function record({ reservationId, targetKind, targetKey, paidDate, prepared, parts }) {
  if (!Array.isArray(parts) || parts.length === 0) return { ok: false, status: 409, error: 'Rien n\'a été encaissé.' };
  const settlementId = settlementsModel.insert({
    reservationId,
    targetKind,
    targetKey,
    paidDate: String(paidDate).slice(0, 10),
    dueCents: prepared.dueCents,
    shortfallCents: prepared.shortfallCents,
    shortfallKind: prepared.shortfallKind,
    parts,
    lines: prepared.lines,
  });
  applyCashFlag(reservationId, targetKind, targetKey);
  const s = settlementsModel.findById(settlementId);
  addHistory(reservationId, {
    field: 'mixedPayment',
    label: `${targetLabel(targetKind, targetKey, parts)} payé le ${frDate(s.paidDate)}`,
    from: '',
    to: settlementText(s),
  });
  return { ok: true, settlementId };
}

const todayIso = () => require('../../pricing/utils/reservationHelpers').getTodayIsoDate();

// The same day every payment mark accepts: a real calendar day, not in the future, not before today − 5 years.
function checkedDate(date) {
  return validateCollectionDate(date, { today: todayIso(), invalidReason: 'Date invalide.' });
}

// The bank reconciliation already matched a line of this settlement.
function reconciledRefusal(reservationId, settlementId) {
  return hasBankLines(reservationId, receiptKeysOf(settlementId)) ? RECONCILED : null;
}

// specs/payments/reservation-refunds.md rule 52 — what stays on the books never drops below the book refunds: the one take-back guard of
// REFUNDS, judged on the collected amount before and after the correction (cents).
function refundRefusal(reservationId, collectedBefore) {
  const row = getRow(reservationId);
  if (!row) return null;
  let refunds = [];
  try {
    refunds = require('../ports/finance').listRefundsByReservation(Number(reservationId));
  } catch {
    refunds = [];
  }
  const refusal = takeBackRefusal({
    beforeCents: Math.round(collectedBefore * 100), afterCents: Math.round(comptaCollected({ ...row, refundsBookTtc: 0 }) * 100), refunds,
  });
  return refusal ? refusal.body.error : null;
}

// The target's own paid date follows its first settlement (rule 20: the date moves with the correction).
function moveTargetDate(reservationId, settlement, date) {
  if (settlement.targetKind === 'bucket') {
    for (const p of settlement.parts) {
      if (BUCKETS.includes(p.kind)) stayPaymentWritesModel.stampPaidDate(db, p.kind, date, Number(reservationId));
    }
    return;
  }
  const row = getRow(reservationId);
  if (settlement.targetKind === 'arrivalGroup') {
    const group = parseGroup(row && row.arrivalPaymentGroup);
    if (!group) return;
    stayPaymentWritesModel.updateReservationsArrivalPaymentGroup(db, serialiseGroup({ ...group, at: date }), Number(reservationId));
    for (const b of group.buckets) stayPaymentWritesModel.stampPaidDate(db, b, date, Number(reservationId));
    paymentSettlementServiceModel.updatePaymentSettlementsTargetKey(db, date, Number(reservationId), String(settlement.targetKey));
  } else if (settlement.targetKind === 'midStayNote') {
    const notes = parseNotes(row && row.midStaySettledNotes)
      .map((n) => (String(n.id) === String(settlement.targetKey) ? { ...n, paidDate: date } : n));
    stayPaymentWritesModel.updateReservationsMidStaySettledNotes(db, JSON.stringify(notes), Number(reservationId));
  } else if (settlement.targetKind === 'installment') {
    paymentSettlementServiceModel.updateReservationInstallmentsPaidDate(db, date, Number(settlement.targetKey), Number(reservationId));
  }
  syncAllocations(db, reservationId);
}

// What a recorded settlement paid, as `prepare` judges a target.
function targetOf(settlement) {
  return {
    kind: settlement.targetKind,
    buckets: (settlement.parts || []).map((p) => p.kind).filter((k) => BUCKETS.includes(k)),
  };
}

/**
 * Rule 17 — collects (part of) the reste à percevoir of a target, as a settlement of its own.
 */
function collectRemainder({ reservationId, targetKind, targetKey, date, tenders, shortfall }) {
  const settlements = settlementsModel.listForTarget(reservationId, targetKind, targetKey);
  const last = settlements[settlements.length - 1];
  // Rule 39 — the reste is read at what the target is worth now: a rise since the payment is to collect too.
  const dueCents = last ? Math.round(figuresNow(reservationId, settlements).shortfallDueCents) : 0;
  if (!(dueCents > 0)) {
    return { ok: false, status: 409, error: 'Plus rien à percevoir sur ce paiement.' };
  }
  const checked = checkedDate(date);
  if (!checked.ok) return { ok: false, status: 400, error: checked.reason, field: 'date' };
  const prepared = prepare({ tenders, dueCents, shortfall, target: targetOf(last), date: checked.date });
  if (!prepared.ok) return { ok: false, status: 400, error: prepared.error, field: prepared.field };
  const settlementId = settlementsModel.insert({
    reservationId, targetKind, targetKey, paidDate: checked.date, dueCents: prepared.dueCents,
    shortfallCents: prepared.shortfallCents, shortfallKind: prepared.shortfallKind, parts: last.parts, lines: prepared.lines,
  });
  applyCashFlag(reservationId, targetKind, targetKey);
  const s = settlementsModel.findById(settlementId);
  addHistory(reservationId, {
    field: 'mixedPayment',
    label: `${targetLabel(targetKind, targetKey, last.parts)} : reste payé le ${frDate(checked.date)}`,
    from: `reste à percevoir ${euros(dueCents)}`,
    to: settlementText(s),
  });
  return { ok: true, settlementId };
}

/** The cents still to collect on a target at what it is worth now, or with the `planned` amounts a commit would leave. */
function remainderDue(reservationId, targetKind, targetKey, planned = {}) {
  const settlements = settlementsModel.listForTarget(reservationId, targetKind, targetKey);
  return settlements.length ? Math.round(figuresNow(reservationId, settlements, planned).shortfallDueCents) : 0;
}

/**
 * specs/payments/cheque-planned-bank-date.md rule 6 — the installments a commit just marked collected by cheque get their cheque line,
 * one settlement each. → `{ recorded, failed }`
 */
function recordInstallmentCheques(reservationId, plannedBankDate, date) {
  const covered = new Set(settlementsModel.listFor(reservationId).filter((s) => s.targetKind === 'installment').map((s) => String(s.targetKey)));
  const out = { recorded: 0, failed: 0 };
  for (const installment of installmentsModel.listFor(reservationId)) {
    if (Number(installment.paid) !== 1 || installment.paidMethod !== 'cheque' || covered.has(String(installment.id))) continue;
    const amountCents = Number(installment.amountCents);
    const prepared = prepare({ tenders: [{ method: 'cheque', amountCents, plannedBankDate }], dueCents: amountCents, date });
    const recorded = prepared.ok && record({
      reservationId, targetKind: 'installment', targetKey: installment.id, paidDate: installment.paidDate || date, prepared,
      parts: [{ kind: 'installment', key: installment.id, amountCents }],
    });
    out[recorded && recorded.ok ? 'recorded' : 'failed'] += 1;
  }
  return out;
}

const CASH_THE_CHEQUE = 'Ce remboursement fait partie de l\'annulation et ne se supprime pas : le chèque doit être encaissé.';

/**
 * specs/payments/cheque-planned-bank-date.md rule 31 — a cheque not cashed yet, handed back on a cancelled stay: its line goes, and what
 * it alone had paid is unpaid again. Matched or downloaded money is not taken back, nor money already refunded.
 * @returns {{ ok:true } | { ok:false, status:number, error:string }}
 */
function takeBackCheque({ reservationId, settlementId }) {
  const settlement = settlementsModel.findById(Number(settlementId));
  const row = getRow(reservationId);
  const cheques = settlement && Number(settlement.reservationId) === Number(reservationId)
    ? settlement.tenders.filter((t) => t.method === 'cheque' && t.plannedBankDate) : [];
  if (!cheques.length || !row) return { ok: false, status: 404, error: 'Chèque introuvable.' };
  if (row.kind !== 'cancelled') return { ok: false, status: 409, error: 'Réservation en cours : ce paiement se corrige depuis la fiche.' };
  if (hasBankLines(reservationId, receiptKeysOf(settlement.id))) return { ok: false, status: 409, error: RECONCILED };
  if (downloads.heldCheques(db).has(`settlement-${settlement.id}-cheque`)) {
    return { ok: false, status: 409, error: 'Ce chèque figure dans un fichier comptable téléchargé : enregistrer un remboursement depuis la fiche.' };
  }
  const chequeCents = cheques.reduce((sum, t) => sum + t.amountCents, 0);
  const beforeCents = Math.round(comptaCollected({ ...row, refundsBookTtc: 0 }) * 100);
  const refund = takeBackRefusal({
    beforeCents, afterCents: beforeCents - chequeCents, refunds: financePort.listRefundsByReservation(Number(reservationId)),
  });
  if (refund) {
    const netted = new Set([...(reservationsFinance.nettedRefundIds(Number(reservationId)) || [])].map(Number));
    return { ok: false, status: 409, error: refund.body.refundIds.some((id) => netted.has(Number(id))) ? CASH_THE_CHEQUE : refund.body.error };
  }
  db.transaction(() => {
    const rest = settlement.tenders.filter((t) => !cheques.includes(t));
    if (rest.length) {
      settlementsModel.replace(settlement.id, {
        paidDate: settlement.paidDate, lines: rest, shortfallCents: (settlement.shortfallCents || 0) + chequeCents, shortfallKind: 'due',
      });
    } else {
      const kinds = settlement.parts.map((p) => p.kind);
      if (settlement.targetKind === 'installment') installmentsModel.markUnpaid(Number(settlement.targetKey));
      else {
        reservationsModel.takeBackPayment(Number(reservationId), {
          buckets: kinds,
          dropGroup: settlement.targetKind === 'arrivalGroup',
          noteId: settlement.targetKind === 'midStayNote' ? settlement.targetKey : null,
        });
      }
      settlementsModel.sync(reservationId);
    }
    addHistory(reservationId, {
      field: 'cheque', label: 'Chèque rendu', from: `${euros(chequeCents / 100)} prévu le ${frDate(cheques[0].plannedBankDate)}`, to: 'retiré',
    });
  })();
  return { ok: true };
}

/**
 * Rules 20-25 — replaces a settlement's date, lines and shortfall.
 */
function modify({ reservationId, settlementId, date: rawDate, tenders, shortfall }) {
  const current = settlementsModel.findById(settlementId);
  if (!current || Number(current.reservationId) !== Number(reservationId)) {
    return { ok: false, status: 404, error: 'Encaissement introuvable.' };
  }
  const checked = checkedDate(rawDate);
  if (!checked.ok) return { ok: false, status: 400, error: checked.reason, field: 'date' };
  const { date } = checked;
  const prepared = prepare({
    tenders, dueCents: current.dueCents, shortfall, target: targetOf(current), date, keptUndatedCheque: hasUndatedCheque(current),
  });
  if (!prepared.ok) return { ok: false, status: 400, error: prepared.error, field: prepared.field };
  const siblings = settlementsModel.listForTarget(reservationId, current.targetKind, current.targetKey);
  const index = siblings.findIndex((s) => s.id === current.id);
  const next = siblings[index + 1];
  // Rule 25 — a remainder already collected rests on this settlement's reste: it cannot change under it.
  if (next && (prepared.shortfallKind !== 'due' || prepared.shortfallCents !== current.shortfallCents)) {
    return { ok: false, status: 409, error: `Un reste a déjà été encaissé le ${frDate(next.paidDate)} : modifiez-le d'abord.` };
  }
  const reconciled = reconciledRefusal(reservationId, current.id);
  if (reconciled) return { ok: false, status: 409, error: reconciled };
  const exported = correctionRefusal(current, prepared.lines, date);
  if (exported) return { ok: false, ...exported };

  const before = { ...current };
  const collectedBefore = comptaCollected({ ...getRow(reservationId), refundsBookTtc: 0 });
  settlementsModel.replace(current.id, {
    paidDate: date, shortfallCents: prepared.shortfallCents, shortfallKind: prepared.shortfallKind, lines: prepared.lines,
  });
  if (index === 0 && date !== current.paidDate) moveTargetDate(reservationId, current, date);
  applyCashFlag(reservationId, current.targetKind, index === 0 && current.targetKind === 'arrivalGroup' ? date : current.targetKey);

  const refused = refundRefusal(reservationId, collectedBefore);
  if (refused) {
    // Put everything back as it was: the correction would leave the books under what was refunded.
    settlementsModel.replace(current.id, {
      paidDate: before.paidDate, shortfallCents: before.shortfallCents, shortfallKind: before.shortfallKind, lines: before.tenders,
    });
    if (index === 0 && date !== before.paidDate) {
      moveTargetDate(reservationId, { ...before, targetKey: current.targetKind === 'arrivalGroup' ? date : before.targetKey }, before.paidDate);
    }
    applyCashFlag(reservationId, current.targetKind, before.targetKey);
    return { ok: false, status: 409, error: refused };
  }

  const after = settlementsModel.findById(current.id);
  // The installment says how it was paid: one method by its name, several « mixed ».
  if (current.targetKind === 'installment') {
    const methods = new Set(settlementsModel.listForTarget(reservationId, 'installment', current.targetKey).flatMap((s) => s.tenders.map((t) => t.method)));
    installmentsModel.setPaidMethod(current.targetKey, methods.size === 1 ? [...methods][0] : 'mixed');
  }
  addHistory(reservationId, {
    field: 'mixedPayment',
    label: `${targetLabel(current.targetKind, current.targetKey, current.parts)} corrigé`,
    from: `${settlementText(before)}${before.paidDate !== after.paidDate ? ` le ${frDate(before.paidDate)}` : ''}`,
    to: `${settlementText(after)}${before.paidDate !== after.paidDate ? ` le ${frDate(after.paidDate)}` : ''}`,
  });
  return { ok: true, settlement: after };
}

module.exports = {
  METHODS, toCents, prepare, prepareSettlement: prepare, flippedParts, record, applyCashFlag, collectRemainder, modify, targetLabel, getRow,
  takeBackReconciledRefusal, listFor, datedChequeRefusal, remainderDue, recordInstallmentCheques, takeBackCheque,
};
