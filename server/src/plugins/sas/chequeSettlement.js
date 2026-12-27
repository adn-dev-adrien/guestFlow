/**
 * « Chèque » at the SAS and on the home's pending complement (specs/payments/cheque-planned-bank-date.md rules 1, 6-7, 10, §4.3):
 * `{ plannedBankDate, chequeNumber? }` in place of the card / cash mode of a block, the amount the server's, stored as a settlement of one line.
 *
 * Rule 10 — a cheque already recorded, by a SAS or from the fiche, is never changed, removed or redated by a SAS commit: what it paid is
 * served as paid, and the fiche corrects it. Money added since is settled on its own.
 *
 *   chequeOf(value)                     → `{ plannedBankDate, chequeNumber }` | null (the block was not paid by cheque)
 *   servedCheques(id)                   → `{ stay, arrival, departure }`, each `{ plannedBankDate, chequeNumber, amount }` of the cheque on record (several: their total and `lines`), or null
 *   keptBuckets(id)                     → the buckets a recorded cheque paid, which no commit writes
 *   chequeRefusal(cheques)              → the 400 body of the first bad planned date (naming its `block`), or null
 *   recordingRefusal(id, blocks)        → why a cheque cannot be recorded on those blocks (matched or exported money), or null
 *   recordSasCheque(id, before, cheque, blocks) → null, or the warning when no cheque could be recorded
 *   saidBuckets(id)                     → the buckets a settlement, of any method, already says
 *   remainderToSettle(id, block, planned) → cents still to settle on a block a cheque paid part of
 *   collectRemainders(id, block, line)  → settles what was added to the targets of a block's cheque with `line`'s method
 *   recordOnParts(id, before, after, prepared, parts) → the settlement of the buckets a commit paid, on the arrival group or the bucket(s)
 */

const sdk = require('../sdk');

const reservationsModel = sdk.coreModule('reservationsModel');
const settlementService = sdk.coreModule('paymentSettlementService');
const { plannedBankDateError, normalizeChequeNumber } = sdk.coreModule('paymentTenders');
const { parseGroup } = sdk.coreModule('arrivalPaymentGroup');

const { localIsoDate: todayIso } = sdk.coreModule('localDate');

const chequeOf = (value) => (value && typeof value === 'object' ? { plannedBankDate: value.plannedBankDate, chequeNumber: value.chequeNumber } : null);

// The blocks of the two SAS, by the key their cheque is committed under, and the buckets each one collects.
const BLOCKS = {
  stayPaymentCheque: { served: 'stay', buckets: ['deposit', 'balance'] },
  arrivalPaymentCheque: { served: 'arrival', buckets: ['complement'] },
  complementsCheque: { served: 'departure', buckets: ['complement', 'endOfStayComplement'] },
};

const KEPT = Object.freeze({ code: 'CHEQUE_KEPT', message: 'Le chèque déjà enregistré n’a pas été modifié : à corriger depuis la fiche.' });
const NOT_RECORDED = Object.freeze({ code: 'SPLIT_NOT_RECORDED', message: 'Chèque non enregistré : ce paiement est à corriger depuis la fiche.' });

const isPaid = (row, bucket) => Number(row[`${bucket}Paid`] || 0) === 1 || Number(row[`${bucket}PaidCash`] || 0) === 1;

// Whether the block's own SAS collected the bucket: what was paid elsewhere (fiche, link, bank) is not its to change.
function collectedBy(row, block, bucket) {
  if (!isPaid(row, bucket)) return false;
  if (block === 'stayPaymentCheque') return Number(row[`${bucket}PaidAtArrival`] || 0) === 1;
  if (block === 'arrivalPaymentCheque') return Boolean(row.arrivalSasDoneAt) && Number(row.complementPaidAtArrival ?? 1) === 1;
  if (!row.departureSasDoneAt) return false;
  return bucket === 'complement'
    ? Number(row.complementPaidAtArrival || 0) !== 1
    : Number(row.endOfStayComplementPaidAtDeparture ?? 1) === 1;
}

const hasCheque = (settlement) => settlement.tenders.some((t) => t.method === 'cheque');
const paysKind = (settlement, kinds) => (settlement.parts || []).some((p) => kinds.includes(p.kind));

// The kinds a block shows as paid. The arrival complement is the check-out's only when it was not paid at the door.
function kindsOf(row, block) {
  if (block === 'stayPaymentCheque') return [...BLOCKS[block].buckets, 'installment'];
  if (block === 'complementsCheque' && Number(row.complementPaidAtArrival || 0) === 1) return ['endOfStayComplement'];
  return BLOCKS[block].buckets;
}

// The recorded cheques a block shows: whoever recorded them.
const chequesOfBlock = (row, settlements, block) => settlements.filter((s) => hasCheque(s) && paysKind(s, kindsOf(row, block)));

// What each settlement's cheque paid of each kind, `Map id → { kind: cents }`: one cheque over the stay and the complement is read as its part
// of each, the stay first, so that the parts shown add up to the cheque; the rest of that payment (CB, cash) paid what is left. A later
// payment of the same target (money added since) is read on what rose, never on what the first one covered.
const PART_ORDER = ['deposit', 'balance', 'installment', 'complement', 'endOfStayComplement'];
function chequeParts(row, settlements) {
  const out = new Map();
  const coveredOf = new Map();
  for (const s of settlements) {
    const target = `${s.targetKind}:${s.targetKey}`;
    const earlier = coveredOf.get(target);
    const covered = earlier || {};
    const parts = [...(s.parts || [])].sort((a, b) => PART_ORDER.indexOf(a.kind) - PART_ORDER.indexOf(b.kind));
    const room = Object.fromEntries(parts.map((p) => {
      const now = row[`${p.kind}Amount`];
      return [p.kind, Math.max(0, (earlier && now != null ? Math.round(Number(now) * 100) : p.amountCents) - (covered[p.kind] || 0))];
    }));
    const paid = {};
    const spend = (cents, into) => {
      let left = cents;
      for (const { kind } of parts) {
        const taken = Math.min(left, room[kind]);
        room[kind] -= taken;
        left -= taken;
        covered[kind] = (covered[kind] || 0) + taken;
        if (into) into[kind] = (into[kind] || 0) + taken;
      }
      if (left > 0 && into && parts.length) into[parts.at(-1).kind] += left;
    };
    const sum = (keep) => s.tenders.filter(keep).reduce((total, t) => total + t.amountCents, 0);
    spend(sum((t) => t.method === 'cheque'), paid);
    spend(sum((t) => t.method !== 'cheque'), null);
    coveredOf.set(target, covered);
    out.set(s.id, paid);
  }
  return out;
}

function servedCheques(reservationId) {
  const row = reservationsModel.getRow(reservationId) || {};
  const settlements = settlementService.listFor(reservationId);
  const paidParts = chequeParts(row, settlements);
  return Object.fromEntries(Object.entries(BLOCKS).map(([block, { served }]) => {
    const paid = chequesOfBlock(row, settlements, block);
    if (!paid.length) return [served, null];
    const all = paid.map((s) => {
      const cheque = s.tenders.find((t) => t.method === 'cheque');
      return {
        plannedBankDate: cheque.plannedBankDate || null,
        ...(cheque.chequeNumber ? { chequeNumber: cheque.chequeNumber } : {}),
        amount: kindsOf(row, block).reduce((sum, kind) => sum + (paidParts.get(s.id)[kind] || 0), 0) / 100,
      };
    });
    const lines = all.some((l) => l.amount > 0) ? all.filter((l) => l.amount > 0) : all.slice(0, 1);
    if (lines.length === 1) return [served, lines[0]];
    return [served, { plannedBankDate: lines[0].plannedBankDate, ...(lines[0].chequeNumber ? { chequeNumber: lines[0].chequeNumber } : {}), amount: Math.round(lines.reduce((sum, l) => sum + l.amount * 100, 0)) / 100, lines }];
  }));
}

// Installments are how a stay with a plan is paid: once one is said, its acompte and solde are too.
function bucketsOf(settlements) {
  const kinds = new Set(settlements.flatMap((s) => (s.parts || []).map((p) => p.kind)));
  if (kinds.has('installment')) ['deposit', 'balance'].forEach((b) => kinds.add(b));
  return [...kinds];
}
const keptBuckets = (reservationId) => bucketsOf(settlementService.listFor(reservationId).filter(hasCheque));
const saidBuckets = (reservationId) => bucketsOf(settlementService.listFor(reservationId));

function chequeRefusal(cheques) {
  for (const [block, cheque] of Object.entries(cheques)) {
    if (!cheque) continue;
    const error = plannedBankDateError('cheque', cheque.plannedBankDate, todayIso());
    if (error) return { error: 'INVALID_TENDERS', message: error, field: 'plannedBankDate', block };
    const number = normalizeChequeNumber('cheque', cheque.chequeNumber);
    if (number.error) return { error: 'INVALID_TENDERS', message: number.error, field: 'chequeNumber', block };
  }
  return null;
}

// Rule 23 — asked before anything is written, on the buckets the block's cheque is about: nobody paid them, or this SAS did.
function recordingRefusal(reservationId, blocks) {
  const row = reservationsModel.getRow(reservationId) || {};
  const covered = new Set(settlementService.listFor(reservationId).flatMap((s) => (s.parts || []).map((p) => p.kind)));
  const buckets = [...new Set(blocks.flatMap((block) => BLOCKS[block].buckets.filter((b) => !isPaid(row, b) || collectedBy(row, block, b))))]
    .filter((b) => !covered.has(b));
  if (!buckets.length) return null;
  const group = parseGroup(row.arrivalPaymentGroup);
  const kind = group && buckets.some((b) => group.buckets.includes(b)) ? 'arrivalGroup' : 'bucket';
  return settlementService.datedChequeRefusal(reservationId, { kind, buckets });
}

function recordOnParts(reservationId, before, after, prepared, parts) {
  const group = parseGroup(after.arrivalPaymentGroup);
  // The single payment's settlement only when it paid the whole of it: a cheque over the stay alone leaves the complement to its own.
  const grouped = group && parts.every((p) => group.buckets.includes(p.kind)) && parts.length === group.buckets.length;
  const recorded = settlementService.record({
    reservationId,
    targetKind: grouped ? 'arrivalGroup' : 'bucket',
    targetKey: grouped ? group.at : parts[0].kind,
    paidDate: grouped ? group.at : (after[`${parts[0].kind}PaidDate`] || before.departureSasDoneAt || after.endDate),
    prepared,
    parts,
  });
  // specs/payments/single-payment-at-check-in.md rule 8 — a cheque over part of the single payment ends it: left behind, the bank would
  // still expect its whole CB total on top of the cheque.
  const replaced = group && !grouped && parts.find((p) => group.buckets.includes(p.kind));
  if (recorded.ok && replaced) reservationsModel.releaseArrivalPaymentGroup(reservationId, replaced.kind);
  return recorded;
}

/**
 * Records the cheque of `blocks`, the ones this cheque pays — never a bucket another block's SAS collected: what this commit paid, what
 * the same SAS had already collected with no settlement saying how (« CB » or cash, now « Chèque »), and the installments it just marked
 * collected by cheque. `before`: the stay's row before the commit, with `unpaidInstallments`, the ids still due then.
 */
function recordSasCheque(reservationId, before, cheque, blocks) {
  const after = reservationsModel.getRow(reservationId) || {};
  const installments = blocks.includes('stayPaymentCheque')
    ? settlementService.recordInstallmentCheques(reservationId, cheque.plannedBankDate, todayIso(), before.unpaidInstallments || [], cheque.chequeNumber)
    : { recorded: 0, failed: 0 };
  if (installments.failed) return NOT_RECORDED;
  const covered = new Set(saidBuckets(reservationId));
  const names = [...new Set(blocks.flatMap((block) => BLOCKS[block].buckets))];
  const unsaid = names.filter((b) => !covered.has(b) && blocks.some((block) => collectedBy(before, block, b)));
  const open = Object.fromEntries(unsaid.flatMap((b) => [[`${b}Paid`, 0], [`${b}PaidCash`, 0]]));
  const parts = settlementService.flippedParts({ ...before, ...open }, after).filter((p) => names.includes(p.kind) && !covered.has(p.kind));
  const dueCents = parts.reduce((sum, p) => sum + p.amountCents, 0);
  if (!(dueCents > 0)) {
    const owed = names.some((b) => Number(after[`${b}Amount`] || 0) > 0);
    return owed && !installments.recorded ? NOT_RECORDED : null;
  }
  const prepared = settlementService.prepare({
    tenders: [{ method: 'cheque', amountCents: dueCents, plannedBankDate: cheque.plannedBankDate, chequeNumber: cheque.chequeNumber }], dueCents, date: todayIso(),
  });
  const recorded = prepared.ok ? recordOnParts(reservationId, before, after, prepared, parts) : prepared;
  return recorded.ok ? null : NOT_RECORDED;
}

// The targets of a block's recorded cheques, once each.
function targetsOf(reservationId, block) {
  const row = reservationsModel.getRow(reservationId) || {};
  const targets = chequesOfBlock(row, settlementService.listFor(reservationId), block)
    .map((s) => ({ targetKind: s.targetKind, targetKey: s.targetKey }));
  return [...new Map(targets.map((t) => [`${t.targetKind}:${t.targetKey}`, t])).values()];
}

/** `planned`: the amounts the commit about to run would leave (`{ complementAmount, endOfStayComplementAmount }`). */
function remainderToSettle(reservationId, block, planned) {
  const row = reservationsModel.getRow(reservationId) || {};
  const said = new Set(saidBuckets(reservationId));
  const unpaid = BLOCKS[block].buckets.filter((b) => !said.has(b) && !isPaid(row, b))
    .reduce((sum, b) => sum + Math.round(Number(planned[`${b}Amount`] || 0) * 100), 0);
  const added = targetsOf(reservationId, block)
    .reduce((sum, t) => sum + settlementService.remainderDue(reservationId, t.targetKind, t.targetKey, planned), 0);
  return unpaid + added;
}

/** → null, or the warning. `line`: `{ method }` of what settles the added money, `{ method: 'cheque', plannedBankDate, chequeNumber }` for a cheque. */
function collectRemainders(reservationId, block, line) {
  let warning = null;
  for (const target of targetsOf(reservationId, block)) {
    const dueCents = settlementService.remainderDue(reservationId, target.targetKind, target.targetKey);
    if (!(dueCents > 0)) continue;
    const collected = settlementService.collectRemainder({ reservationId, ...target, date: todayIso(), tenders: [{ ...line, amountCents: dueCents }] });
    if (!collected.ok) warning = { code: 'REMAINDER_NOT_RECORDED', message: 'Le montant ajouté reste à percevoir : à encaisser depuis la fiche.' };
  }
  return warning;
}

module.exports = {
  KEPT, chequeOf, chequeRefusal, servedCheques, keptBuckets, saidBuckets, recordingRefusal, recordSasCheque, remainderToSettle, collectRemainders, recordOnParts,
};
