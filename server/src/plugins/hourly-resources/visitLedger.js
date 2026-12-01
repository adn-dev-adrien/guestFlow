/**
 * The money of an outside visit as a ledger, in the row contract of a stay's reservation ledger (specs/payments/reservation-payment-ledger.md rule 3; specs/resources/outside-booking-fiche-page.md
 * rule 27): every row carries `key`, `label`, `amount` (euros, the contract's number; `amountCents` beside it), `state`, `tone`, `stateLabel`, at most one `action`, an `amountEdit` descriptor and
 * an optional `detail`. A visit has one sale document, so the rows are its payments — one each, with « Modifier » — then the reste with « Marquer payé » and the pencil of « Montant ajusté ».
 * The core's row helpers (`formatEuros`, `shortDate`) and tender words are reused; nothing here adds or allocates money — the document's figures (SETTLEMENT) and its payments are read as they are.
 *
 *   buildVisitLedger({ booking, document, payments, canAct, reconciliationOf, paymentLink }) → { rows, remaining: { label, amount, tone, settled } }
 */
const sdk = require('../sdk');

const { formatEuros, shortDate } = sdk.coreModule('reservationLedger');
const { METHODS, lineLabel } = sdk.coreModule('paymentTenders');

const SPLIT_METHODS = METHODS.map((m) => ({ value: m.value, label: m.label }));
const NONE = Object.freeze({ editable: false, mode: 'none', min: null, max: null, reason: null });
const tidy = (detail) => (Object.keys(detail).length ? detail : null);

// Where a payment came from, in the words the stay's rows use: the tenders' own labels, « lien de paiement » for a link.
const originOf = (payment) => {
  if (String(payment.source || '').startsWith('payment-link')) return 'lien de paiement';
  if (String(payment.source || '').startsWith('prepaid:')) return (payment.tenders[0] && payment.tenders[0].label) || 'réglé d’avance';
  return payment.tenders.map((tender) => lineLabel(tender)).join(' + ') || 'moyen non saisi';
};

// A payment of the counter is corrected through the split form (« Modifier »); a link or a prepaid instrument is the plugin's, never edited here.
const editableOf = (payment) => !payment.source && !payment.tenders.some((tender) => tender.method === 'prepaid');

function paymentRow(payment, { year, canAct, reconciliationOf, remainingCents }) {
  const day = shortDate(payment.paidAt, year);
  const covered = reconciliationOf && reconciliationOf(payment) && reconciliationOf(payment).tone === 'done';
  const edit = canAct && editableOf(payment) && !covered ? {
    // What the document would ask were this payment not there: its reste plus what the payment received.
    dueCents: remainingCents + payment.receivedCents,
    tenders: payment.tenders.map((t) => ({ method: t.method, amountCents: t.amountCents, internal: Number(t.internal) === 1 || t.internal === true })),
    shortfallKind: payment.shortfallKind || null,
  } : null;
  const reconciliation = reconciliationOf ? reconciliationOf(payment) : null;
  return {
    key: `payment-${payment.id}`,
    label: `Paiement du ${day}`,
    amount: payment.receivedCents / 100,
    amountCents: payment.receivedCents,
    state: 'paid',
    tone: 'done',
    stateLabel: `Perçu le ${day} · ${originOf(payment)}`,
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
        lines: payment.tenders.map((t) => ({ label: `${lineLabel(t)} ${formatEuros(t.amountCents / 100)}`, internal: Number(t.internal) === 1 || t.internal === true })),
        shortfall: payment.shortfallKind === 'waived' ? { kind: 'waived', label: `Geste commercial ${formatEuros(payment.shortfallCents / 100)}` } : null,
        edit,
      }],
      remainders: [],
      overpaid: [],
    },
    detail: tidy({ ...(reconciliation ? { reconciliation } : {}) }),
  };
}

function dueRow({ document, payments, booking, canAct, paymentLink }) {
  const { totalCents, paidCents, remainingCents } = document.totals;
  const adjusted = Number.isInteger(booking.ledgerAmountCents);
  const autoCents = remainingCents;
  const cancelled = document.document && document.document.status === 'cancelled';
  const base = { key: payments.length ? 'remaining' : 'sale', label: payments.length ? 'Reste à payer' : 'Séance et options', amount: remainingCents / 100, amountCents: remainingCents };
  if (cancelled) return { ...base, state: 'none', tone: 'muted', stateLabel: 'Vente annulée', action: null, amountEdit: NONE, detail: null };
  if (totalCents === 0) return { ...base, state: 'none', tone: 'muted', stateLabel: 'Rien à percevoir', action: null, amountEdit: NONE, detail: null };
  const link = paymentLink && paymentLink.open ? { link: paymentLink } : {};
  return {
    ...base,
    state: 'due',
    tone: 'due',
    stateLabel: 'À payer à l’arrivée',
    action: canAct ? { kind: 'mark', label: 'Marquer payé', dateLabel: 'Perçu le', split: { dueCents: remainingCents, methods: SPLIT_METHODS } } : null,
    amountEdit: canAct ? {
      editable: true,
      mode: 'price',
      min: 0,
      max: null,
      reason: null,
      adjusted,
      autoCents,
      paidCents,
      help: adjusted ? 'Montant figé — l’écart est absorbé par le total de la séance.' : `Calcul auto (${formatEuros(autoCents / 100)})`,
    } : NONE,
    detail: tidy(link),
  };
}

function buildVisitLedger({
  booking, document, payments, canAct = true, reconciliationOf = null, paymentLink = null,
}) {
  const year = String(booking.date || '').slice(0, 4);
  const remainingCents = document.totals.remainingCents;
  const rows = payments.map((payment) => paymentRow(payment, { year, canAct, reconciliationOf, remainingCents }));
  if (remainingCents > 0 || rows.length === 0) rows.push(dueRow({ document, payments, booking, canAct, paymentLink }));
  return {
    rows,
    remaining: remainingCents === 0 ? { label: 'Tout est perçu', amount: 0, tone: 'done', settled: true } : { label: 'Reste à percevoir', amount: remainingCents / 100, tone: 'due', settled: false },
  };
}

module.exports = { buildVisitLedger, SPLIT_METHODS };
