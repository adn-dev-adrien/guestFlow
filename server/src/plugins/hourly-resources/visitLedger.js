/**
 * The money of an outside visit as a ledger, in the row contract of a stay's reservation ledger (specs/payments/reservation-payment-ledger.md rule 3; specs/resources/outside-booking-fiche-page.md
 * rule 27): every row carries `key`, `label`, `amount` (euros, the contract's number; `amountCents` beside it), `state`, `tone`, `stateLabel`, at most one `action`, an `amountEdit` descriptor and
 * an optional `detail`. A visit has one sale document split by the moment its lines were sold (`visitBuckets`, rule 36): one row per non-empty bucket, each with the pencil of « Montant ajusté » (rule 37)
 * and « Marquer payé » while something is left; the payments are listed apart (`payments`), one each with « Modifier ».
 * The core's row helpers (`formatEuros`, `shortDate`) and tender words are reused; nothing here adds or allocates money — the document's figures (SETTLEMENT) and its payments are read as they are.
 *
 *   buildVisitLedger({ booking, document, payments, buckets, canAct, reconciliationOf, paymentLink }) → { rows, payments, remaining: { label, amount, tone, settled } }
 */
const sdk = require('../sdk');

const { formatEuros, shortDate, chequeSentence, chequeTakeBack } = sdk.coreModule('reservationLedger');
const { METHODS, lineLabel } = sdk.coreModule('paymentTenders');

const SPLIT_METHODS = METHODS.map((m) => ({ value: m.value, label: m.label }));
const NONE = Object.freeze({ editable: false, mode: 'none', min: null, max: null, reason: null });
const isDatedCheque = (tender) => tender.method === 'cheque' && Boolean(tender.plannedBankDate);
const tidy = (detail) => (Object.keys(detail).length ? detail : null);

// Where a payment came from, in the words the stay's rows use: the tenders' own labels, « lien de paiement » for a link.
const originOf = (payment) => {
  if (String(payment.source || '').startsWith('payment-link')) return 'lien de paiement';
  if (String(payment.source || '').startsWith('prepaid:')) return (payment.tenders[0] && payment.tenders[0].label) || 'réglé d’avance';
  return payment.tenders.map((tender) => lineLabel(tender)).join(' + ') || 'moyen non saisi';
};

// A payment of the counter is corrected through the split form (« Modifier »); a link or a prepaid instrument is the plugin's, never edited here.
const editableOf = (payment) => !payment.source && !payment.tenders.some((tender) => tender.method === 'prepaid');

function paymentRow(payment, { year, canAct, reconciliationOf, remainingCents, cancelledSaleId = null }) {
  const day = shortDate(payment.paidAt, year);
  const covered = reconciliationOf && reconciliationOf(payment) && reconciliationOf(payment).tone === 'done';
  const edit = canAct && editableOf(payment) && !covered ? {
    // What the document would ask were this payment not there: its reste plus what the payment received.
    dueCents: remainingCents + payment.receivedCents,
    tenders: payment.tenders.map((t) => ({
      method: t.method, amountCents: t.amountCents, internal: Number(t.internal) === 1 || t.internal === true, ...(isDatedCheque(t) ? { plannedBankDate: t.plannedBankDate } : {}),
    })),
    shortfallKind: payment.shortfallKind || null,
  } : null;
  const reconciliation = reconciliationOf ? reconciliationOf(payment) : null;
  // cheque-planned-bank-date rules 8-9 — a payment made by one cheque says when it reaches the account.
  const cheque = (t) => chequeSentence(t, payment.paidAt, (d) => shortDate(d, year));
  // cheque-planned-bank-date rule 31 — a cheque not cashed yet can be handed back once the sale is cancelled.
  const takeBack = cancelledSaleId && !covered && payment.tenders.some((t) => isDatedCheque(t) && !t.bankedOn)
    ? { ...chequeTakeBack(payment.tenders), saleId: cancelledSaleId } : null;
  const alone = payment.tenders.length === 1 && isDatedCheque(payment.tenders[0]) ? payment.tenders[0] : null;
  return {
    key: `payment-${payment.id}`,
    label: `Paiement du ${day}`,
    amount: payment.receivedCents / 100,
    amountCents: payment.receivedCents,
    state: 'paid',
    tone: 'done',
    stateLabel: alone ? cheque(alone) : `Perçu le ${day} · ${originOf(payment)}`,
    action: edit ? { kind: 'modify', label: 'Modifier' } : null,
    amountEdit: { editable: false, mode: 'paid', min: null, max: null, reason: `Paiement perçu le ${day} : montant figé.` },
    paidDate: payment.paidAt,
    paymentId: payment.id,
    split: {
      methods: SPLIT_METHODS,
      settlements: [{
        id: payment.id,
        paidDate: payment.paidAt,
        label: 'Moyens de paiement',
        lines: payment.tenders.map((t) => ({
          label: isDatedCheque(t) ? `${cheque(t)} · ${formatEuros(t.amountCents / 100)}` : `${lineLabel(t)} ${formatEuros(t.amountCents / 100)}`,
          internal: Number(t.internal) === 1 || t.internal === true,
          ...(isDatedCheque(t) ? { plannedBankDate: t.plannedBankDate, bankedOn: t.bankedOn || null } : {}),
        })),
        shortfall: payment.shortfallKind === 'waived' ? { kind: 'waived', label: `Geste commercial ${formatEuros(payment.shortfallCents / 100)}` } : null,
        edit,
        ...(takeBack ? { takeBack } : {}),
      }],
      remainders: [],
      overpaid: [],
    },
    detail: tidy({ ...(reconciliation ? { reconciliation } : {}) }),
  };
}

const STATE_WORDS = Object.freeze({ seance: 'À payer à l’arrivée', arrival: 'À payer à l’arrivée', end: 'À payer en fin de séance' });

// One row per non-empty bucket (rule 36); « Marquer payé » is checked against what is owed up to and including this bucket — the money files in bucket order (Séance, arrival, end): the bucket's total with the pencil of « Montant ajusté » (rule 37), what is paid and what is left, « Marquer payé » while something is left.
function bucketRow(bucket, { booking, canAct, cancelled, dueUpToCents, paymentLink, first }) {
  const base = {
    key: bucket.key,
    label: bucket.label,
    amount: bucket.totalCents / 100,
    amountCents: bucket.totalCents,
    paidCents: bucket.paidCents,
    remainingCents: bucket.remainingCents,
    lines: bucket.lines,
  };
  const none = (stateLabel) => ({ ...base, state: 'none', tone: 'muted', stateLabel, action: null, amountEdit: NONE, detail: null });
  if (cancelled) return none('Vente annulée');
  const editable = canAct && !booking.noShowAt ? {
    editable: true,
    mode: 'price',
    min: 0,
    max: null,
    reason: null,
    adjusted: bucket.adjusted,
    autoCents: bucket.autoCents,
    paidCents: bucket.paidCents,
    help: bucket.adjusted ? (bucket.key === 'seance' ? 'Montant figé — l’écart est absorbé par le total de la séance.' : 'Montant figé — l’écart est absorbé par ce complément.') : `Calcul auto (${formatEuros(bucket.autoCents / 100)})`,
  } : NONE;
  if (bucket.totalCents === 0) return { ...none('Rien à percevoir'), amountEdit: editable };
  if (bucket.remainingCents === 0) {
    return { ...base, state: 'paid', tone: 'done', stateLabel: 'Perçu', action: null, amountEdit: editable, detail: null };
  }
  const partial = bucket.paidCents > 0;
  const link = first && paymentLink && paymentLink.open ? { link: paymentLink } : {};
  return {
    ...base,
    state: 'due',
    tone: 'due',
    stateLabel: partial ? `Reste ${formatEuros(bucket.remainingCents / 100)}` : STATE_WORDS[bucket.key],
    action: canAct ? { kind: 'mark', label: 'Marquer payé', dateLabel: 'Perçu le', split: { dueCents: dueUpToCents, methods: SPLIT_METHODS }, cheque: { dueCents: dueUpToCents } } : null,
    amountEdit: editable,
    detail: tidy(link),
  };
}

/**
 * `rows`: one per non-empty bucket (« Séance », « Complément d'arrivée », « Complément de fin de séance »). `payments`: the money movements, one row each with « Modifier » and the
 * reconciliation badge (rule 30) — a payment belongs to the document, SETTLEMENT files it on the lines in sale order, so it is not a row of one bucket. A visit with no line yet has one
 * empty « Séance » row. « Marquer payé » carries what is owed up to and including its bucket (the tenders are checked against it).
 */
function buildVisitLedger({
  booking, document, payments, buckets = [], canAct = true, reconciliationOf = null, paymentLink = null,
}) {
  const year = String(booking.date || '').slice(0, 4);
  const remainingCents = document.totals.remainingCents;
  const cancelled = Boolean(document.document && document.document.status === 'cancelled');
  const shown = buckets.length ? buckets : [{
    key: 'seance', label: 'Séance', group: 'Séance', lines: [], totalCents: document.totals.totalCents, paidCents: document.totals.paidCents, remainingCents, adjusted: false, overrideCents: null, autoCents: document.totals.totalCents,
  }];
  const firstDue = shown.find((bucket) => bucket.remainingCents > 0);
  let owedSoFar = 0;
  return {
    rows: shown.map((bucket) => {
      owedSoFar += bucket.remainingCents;
      return bucketRow(bucket, {
        booking, canAct, cancelled, dueUpToCents: owedSoFar, paymentLink, first: bucket === firstDue,
      });
    }),
    payments: payments.map((payment) => paymentRow(payment, {
      year, canAct, reconciliationOf, remainingCents, cancelledSaleId: cancelled ? document.document.id : null,
    })),
    remaining: remainingCents === 0 ? { label: 'Tout est perçu', amount: 0, tone: 'done', settled: true } : { label: 'Reste à percevoir', amount: remainingCents / 100, tone: 'due', settled: false },
  };
}

module.exports = { buildVisitLedger, SPLIT_METHODS };
