/**
 * « Chèque » at the SAS and on the home's pending complement (specs/payments/cheque-planned-bank-date.md rules 1, 6-7, §4.3): `{ plannedBankDate }`
 * in place of the card / cash mode of a block, the amount the server's, stored as a settlement of one line.
 *
 *   chequeOf(value)                          → `{ plannedBankDate }` | null (the block was not paid by cheque)
 *   servedCheques(id)                        → `{ stay, arrival, departure }`, each `{ plannedBankDate }` of the cheque this SAS recorded, or null
 *   chequeRefusal(cheques, served)           → the 400 body of the first bad planned date (naming its `block`), or null; checked before anything
 *                                              is written. A block sent back with its stored date is not judged again.
 *   replacedCheques(id, choices)             → `{ refusal }` or `{ ids }`: the cheques of the blocks this commit settles another way (or not at all)
 *   dropCheques(id, ids)                     → removes them, once the commit is written
 *   recordSasCheque(id, before, cheque, buckets) → null, or the warning when the settlement could not be recorded on what the block paid
 *   recordOnParts(id, before, after, prepared, parts) → the settlement of the buckets a commit paid, on the arrival group or the bucket(s)
 */

const sdk = require('../sdk');

const reservationsModel = sdk.coreModule('reservationsModel');
const settlementService = sdk.coreModule('paymentSettlementService');
const { plannedBankDateError } = sdk.coreModule('paymentTenders');
const { parseGroup } = sdk.coreModule('arrivalPaymentGroup');

const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());

const chequeOf = (value) => (value && typeof value === 'object' ? { plannedBankDate: value.plannedBankDate } : null);

// The blocks of the two SAS, by the key their cheque is committed under, and the buckets each one collects.
const BLOCKS = {
  stayPaymentCheque: { served: 'stay', buckets: ['deposit', 'balance'] },
  arrivalPaymentCheque: { served: 'arrival', buckets: ['complement'] },
  complementsCheque: { served: 'departure', buckets: ['complement', 'endOfStayComplement'] },
};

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

const isOneCheque = (settlement) => settlement.tenders.length === 1 && settlement.tenders[0].method === 'cheque';

function chequesOfBlock(row, settlements, block) {
  return settlements.filter((s) => isOneCheque(s)
    && (s.parts || []).some((p) => BLOCKS[block].buckets.includes(p.kind) && collectedBy(row, block, p.kind)));
}

function servedCheques(reservationId) {
  const row = reservationsModel.getRow(reservationId) || {};
  const settlements = settlementService.listFor(reservationId);
  return Object.fromEntries(Object.entries(BLOCKS).map(([block, { served }]) => {
    const [settlement] = chequesOfBlock(row, settlements, block);
    return [served, settlement ? { plannedBankDate: settlement.tenders[0].plannedBankDate || null } : null];
  }));
}

function chequeRefusal(cheques, served) {
  for (const [block, cheque] of Object.entries(cheques)) {
    if (!cheque) continue;
    const stored = served && served[BLOCKS[block].served];
    if (stored && (cheque.plannedBankDate || null) === stored.plannedBankDate) continue;
    const error = plannedBankDateError('cheque', cheque.plannedBankDate, todayIso());
    if (error) return { error: 'INVALID_TENDERS', message: error, field: 'plannedBankDate', block };
  }
  return null;
}

/**
 * Rule 10 — `choices` says, per block, how this commit settles it: 'cheque', 'other' (card, cash, later) or undefined (not answered). The
 * cheque of a block now settled another way goes with it, on the take-back rules: never a matched one, never part of a shared payment.
 */
function replacedCheques(reservationId, choices) {
  const row = reservationsModel.getRow(reservationId) || {};
  const settlements = settlementService.listFor(reservationId);
  const changed = Object.keys(choices).filter((block) => choices[block] === 'other');
  const dropped = [...new Set(changed.flatMap((block) => chequesOfBlock(row, settlements, block)))];
  const buckets = new Set(changed.flatMap((block) => BLOCKS[block].buckets));
  const refusal = settlementService.removalRefusal(reservationId, dropped.map((s) => s.id),
    dropped.some((s) => s.parts.some((p) => isPaid(row, p.kind) && !buckets.has(p.kind))));
  return refusal ? { refusal } : { ids: dropped.map((s) => s.id) };
}

const dropCheques = (reservationId, ids) => settlementService.remove(reservationId, ids);

function recordOnParts(reservationId, before, after, prepared, parts) {
  const group = parseGroup(after.arrivalPaymentGroup);
  const grouped = group && parts.every((p) => group.buckets.includes(p.kind)) && parts.length > 1;
  return settlementService.record({
    reservationId,
    targetKind: grouped ? 'arrivalGroup' : 'bucket',
    targetKey: grouped ? group.at : parts[0].kind,
    paidDate: grouped ? group.at : (after[`${parts[0].kind}PaidDate`] || before.departureSasDoneAt || after.endDate),
    prepared,
    parts,
  });
}

/**
 * Records the cheque of the buckets `names`: those this commit paid, and those its SAS had already collected with no settlement saying how
 * (« CB » or cash, now « Chèque »). Re-running a commit whose cheque is already there records nothing.
 */
function recordSasCheque(reservationId, before, cheque, names) {
  const after = reservationsModel.getRow(reservationId) || {};
  const covered = new Set(settlementService.listFor(reservationId).flatMap((s) => (s.parts || []).map((p) => p.kind)));
  const blocks = Object.keys(BLOCKS).filter((block) => BLOCKS[block].buckets.some((b) => names.includes(b)));
  const unsaid = names.filter((b) => !covered.has(b) && blocks.some((block) => collectedBy(before, block, b)));
  const open = Object.fromEntries(unsaid.flatMap((b) => [[`${b}Paid`, 0], [`${b}PaidCash`, 0]]));
  const parts = settlementService.flippedParts({ ...before, ...open }, after).filter((p) => names.includes(p.kind));
  const dueCents = parts.reduce((sum, p) => sum + p.amountCents, 0);
  if (!(dueCents > 0)) return null;
  const prepared = settlementService.prepare({
    tenders: [{ method: 'cheque', amountCents: dueCents, plannedBankDate: cheque.plannedBankDate }], dueCents, date: todayIso(),
  });
  const recorded = prepared.ok ? recordOnParts(reservationId, before, after, prepared, parts) : prepared;
  return recorded.ok ? null : { code: 'SPLIT_NOT_RECORDED', message: 'Paiement enregistré sans la date du chèque : la saisir depuis la fiche.' };
}

module.exports = { chequeOf, chequeRefusal, servedCheques, replacedCheques, dropCheques, recordSasCheque, recordOnParts };
