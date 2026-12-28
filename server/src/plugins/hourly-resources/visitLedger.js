/**
 * The money of an outside visit as a ledger, in the row contract of a stay's reservation ledger (specs/payments/reservation-payment-ledger.md rule 3; specs/resources/outside-booking-fiche-page.md
 * rule 27): every row carries `key`, `label`, `amount` (euros, the contract's number; `amountCents` beside it), `state`, `tone`, `stateLabel`, at most one `action`, an `amountEdit` descriptor and
 * an optional `detail`. A visit has one sale document split by the moment its lines were sold (`visitBuckets`, rule 36): one row per non-empty bucket, each with the pencil of « Montant ajusté » (rule 37)
 * and « Encaisser » while something is left. The money received is told on the row of the bucket it settled (specs/payments/payment-row-status.md rules 1-5): one row per payment, its colour the
 * state of the money (rule 6), never a row of its own.
 * The core's row helpers (`formatEuros`, `shortDate`) and tender words are reused; nothing here adds or allocates money — the document's figures (SETTLEMENT) and its payments are read as they are.
 *
 *   buildVisitLedger({ booking, document, payments, allocations, buckets, canAct, reconciliationOf, paymentLink }) → { rows, nextDueKey, remaining: { label, amount, tone, settled } }
 */
const sdk = require('../sdk');

const { formatEuros, shortDate, chequeSentence } = sdk.coreModule('reservationLedger');
const { METHODS, lineLabel } = sdk.coreModule('paymentTenders');

const SPLIT_METHODS = METHODS.map((m) => ({ value: m.value, label: m.label }));
const NONE = Object.freeze({ editable: false, mode: 'none', min: null, max: null, reason: null });
const isDatedCheque = (tender) => tender.method === 'cheque' && Boolean(tender.plannedBankDate);
const tidy = (detail) => (Object.keys(detail).length ? detail : null);

const sourceOf = (tender) => `${lineLabel(tender)}${tender.method === 'cheque' && tender.chequeNumber ? ` n° ${tender.chequeNumber}` : ''}`;

// Rule 15 — where a payment came from, always named: a payment link, or each tender by its own label (a prepaid instrument says its reference, a cheque its number).
const originOf = (payment) => (String(payment.source || '').startsWith('payment-link') ? 'lien de paiement' : payment.tenders.map(sourceOf).join(' + ') || 'moyen non saisi');

// A payment of the counter is corrected through the split form (« Modifier »); a link or a prepaid instrument is the plugin's, never edited here.
const editableOf = (payment) => !payment.source && !payment.tenders.some((tender) => tender.method === 'prepaid');

const FROZEN = Object.freeze({ editable: false, mode: 'locked', min: null, max: null, reason: 'Montant figé : réparti sur plusieurs paiements.' });
const AWAITED = 'attendu en banque';

// What a payment says on the row that carries it: its bank state (rules 7-10), the words of its source (rule 15), its tenders and « Modifier ».
function paymentFacts(payment, { year, canAct, reconciliationOf, remainingCents }) {
  const day = shortDate(payment.paidAt, year);
  const badge = reconciliationOf ? reconciliationOf(payment) : null;
  const bank = !badge ? 'none' : badge.tone === 'done' ? 'done' : 'awaited';
  const edit = canAct && editableOf(payment) && bank !== 'done' ? {
    // What the document would ask were this payment not there: its reste plus what the payment received.
    dueCents: remainingCents + payment.receivedCents,
    tenders: payment.tenders.map((t) => ({
      method: t.method, amountCents: t.amountCents, internal: Number(t.internal) === 1 || t.internal === true, ...(isDatedCheque(t) ? { plannedBankDate: t.plannedBankDate, chequeNumber: t.chequeNumber || null } : {}),
    })),
    shortfallKind: payment.shortfallKind || null,
  } : null;
  // cheque-planned-bank-date rules 8-9 — a payment made by one cheque says when it reaches the account.
  const cheque = (t) => chequeSentence(t, payment.paidAt, (d) => shortDate(d, year));
  const alone = payment.tenders.length === 1 && isDatedCheque(payment.tenders[0]) ? payment.tenders[0] : null;
  const collected = alone ? cheque(alone) : `Perçu le ${day} · ${originOf(payment)}`;
  // A cheque with a planned bank date already says it is awaited.
  const stateLabel = bank === 'awaited' && !alone ? `${collected} — ${AWAITED}` : bank === 'done' && !alone ? `Rapproché · ${originOf(payment)}` : collected;
  return {
    state: 'paid',
    tone: bank === 'awaited' ? 'pending' : 'done',
    stateLabel,
    bank: { state: bank, label: bank === 'awaited' ? AWAITED : bank === 'done' ? 'Rapproché' : null },
    action: edit ? { kind: 'modify', label: 'Modifier' } : null,
    paidDate: payment.paidAt,
    paymentId: payment.id,
    split: {
      methods: SPLIT_METHODS,
      settlements: [{
        id: payment.id,
        paidDate: payment.paidAt,
        label: `Perçu le ${day}`,
        lines: payment.tenders.map((t) => ({
          label: isDatedCheque(t) ? `${cheque(t)} · ${formatEuros(t.amountCents / 100)}` : `${sourceOf(t)} ${formatEuros(t.amountCents / 100)}`,
          internal: Number(t.internal) === 1 || t.internal === true,
          ...(isDatedCheque(t) ? { plannedBankDate: t.plannedBankDate, bankedOn: t.bankedOn || null } : {}),
        })),
        shortfall: payment.shortfallKind === 'waived' ? { kind: 'waived', label: `Geste commercial ${formatEuros(payment.shortfallCents / 100)}` } : null,
        edit,
      }],
      remainders: [],
      overpaid: [],
    },
    detail: null,
  };
}

const STATE_WORDS = Object.freeze({ seance: 'À payer à l’arrivée', arrival: 'À payer à l’arrivée', end: 'À payer en fin de séance' });
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

function figuresOf(bucket) {
  return {
    key: bucket.key,
    label: bucket.label,
    amount: bucket.totalCents / 100,
    amountCents: bucket.totalCents,
    paidCents: bucket.paidCents,
    remainingCents: bucket.remainingCents,
    lines: bucket.lines,
  };
}

// The pencil of « Montant ajusté » (rule 37) of a bucket held by one row.
function pencilOf(bucket, { booking, canAct }) {
  return canAct && !booking.noShowAt ? {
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
}

// A bucket with nothing paid on it: nothing to collect, or « Encaisser » against what is owed up to and including this bucket — the money files in bucket order (Séance, arrival, end).
// `reste` words the row of a bucket already paid in part.
function dueRow(bucket, { dueUpToCents, paymentLink, first, canAct, pencil, reste }) {
  const base = figuresOf(bucket);
  if (bucket.totalCents === 0) return { ...base, state: 'none', tone: 'muted', stateLabel: 'Rien à percevoir', action: null, amountEdit: pencil, detail: null };
  const link = first && paymentLink && paymentLink.open ? { link: paymentLink } : {};
  return {
    ...base,
    ...(reste ? { label: `${bucket.label} — reste`, amount: bucket.remainingCents / 100, amountCents: bucket.remainingCents } : {}),
    state: 'due',
    tone: 'due',
    stateLabel: reste ? `Reste ${formatEuros(bucket.remainingCents / 100)}` : STATE_WORDS[bucket.key],
    action: canAct ? { kind: 'mark', label: 'Encaisser', dateLabel: 'Perçu le', split: { dueCents: dueUpToCents, methods: SPLIT_METHODS }, cheque: { dueCents: dueUpToCents } } : null,
    amountEdit: reste ? FROZEN : pencil,
    detail: tidy(link),
  };
}

/**
 * `rows`: one per payment received, one per bucket still owed — « Séance », « Complément d'arrivée », « Complément de fin de séance » (rules 2-5): a bucket settled by one payment is one row carrying it; a payment that settled several buckets at once is one
 * merged row « Séance + complément d'arrivée »; a bucket paid in several payments or in part has one row per payment, then « <bucket> — reste ». `allocations` (`standaloneSale.paidByOf`) say how much each payment brought to each bucket, as SETTLEMENT filed it.
 * A visit with no line yet has one empty « Séance » row. « Encaisser » carries what is owed up to and including its bucket (the tenders are checked against it).
 */
function buildVisitLedger({
  booking, document, payments, allocations = [], buckets = [], canAct = true, reconciliationOf = null, paymentLink = null,
}) {
  const year = String(booking.date || '').slice(0, 4);
  const remainingCents = document.totals.remainingCents;
  const cancelled = Boolean(document.document && document.document.status === 'cancelled');
  const shown = buckets.length ? buckets : [{
    key: 'seance', label: 'Séance', group: 'Séance', lines: [], totalCents: document.totals.totalCents, paidCents: document.totals.paidCents, remainingCents, adjusted: false, overrideCents: null, autoCents: document.totals.totalCents,
  }];
  const facts = (payment) => paymentFacts(payment, { year, canAct, reconciliationOf, remainingCents });
  const shareOf = (payment, bucket) => {
    const refs = new Set(bucket.lines.map((line) => line.ref));
    return allocations.filter((a) => a.paymentId === payment.id && refs.has(a.lineRef) && a.amountCents > 0).reduce((sum, a) => sum + a.amountCents, 0);
  };
  const payersOf = (bucket) => payments.map((payment) => ({ payment, cents: shareOf(payment, bucket) })).filter((payer) => payer.cents > 0);
  const payers = new Map(shown.map((bucket) => [bucket.key, cancelled ? [] : payersOf(bucket)]));
  // A bucket settled whole by one payment: that payment's row is the bucket's row.
  const sole = (bucket) => { const list = payers.get(bucket.key); return list.length === 1 && bucket.remainingCents === 0 ? list[0].payment : null; };
  const merged = new Map();
  payments.forEach((payment) => {
    const keys = shown.filter((bucket) => sole(bucket) === payment);
    if (keys.length > 1) keys.forEach((bucket) => merged.set(bucket.key, { payment, keys }));
  });
  const placed = new Set();
  let owedSoFar = 0;
  const firstDue = shown.find((bucket) => bucket.remainingCents > 0);
  const rows = [];
  shown.forEach((bucket) => {
    owedSoFar += bucket.remainingCents;
    const pencil = pencilOf(bucket, { booking, canAct });
    const list = payers.get(bucket.key);
    const group = merged.get(bucket.key);
    if (cancelled) {
      rows.push({ ...figuresOf(bucket), state: 'none', tone: 'muted', stateLabel: 'Vente annulée', action: null, amountEdit: NONE, detail: null });
    } else if (group) {
      if (group.keys[0] === bucket) {
        const members = group.keys;
        placed.add(group.payment.id);
        const labels = members.map((member, index) => (index === 0 ? member.label : lower(member.label)));
        const cents = members.reduce((sum, member) => sum + member.totalCents, 0);
        rows.push({
          key: members.map((member) => member.key).join('+'), label: labels.join(' + '), amount: cents / 100, amountCents: cents, paidCents: cents, remainingCents: 0, lines: members.flatMap((member) => member.lines), ...facts(group.payment), amountEdit: FROZEN,
        });
      }
    } else if (list.length === 0) {
      rows.push(bucket.remainingCents === 0 && bucket.totalCents > 0
        ? { ...figuresOf(bucket), state: 'paid', tone: 'done', stateLabel: 'Perçu', action: null, amountEdit: pencil, detail: null, bank: { state: 'none', label: null } }
        : dueRow(bucket, { dueUpToCents: owedSoFar, paymentLink, first: bucket === firstDue, canAct, pencil, reste: false }));
    } else if (sole(bucket)) {
      placed.add(list[0].payment.id);
      rows.push({ ...figuresOf(bucket), ...facts(list[0].payment), amountEdit: pencil });
    } else {
      list.forEach(({ payment, cents }) => {
        placed.add(payment.id);
        rows.push({
          ...figuresOf(bucket), key: `${bucket.key}:payment-${payment.id}`, amount: cents / 100, amountCents: cents, paidCents: cents, remainingCents: 0, ...facts(payment), amountEdit: FROZEN,
        });
      });
      if (bucket.remainingCents > 0) rows.push(dueRow(bucket, { dueUpToCents: owedSoFar, paymentLink, first: bucket === firstDue, canAct, pencil, reste: true }));
    }
  });
  // A payment no bucket claims (a cancelled sale's, or one SETTLEMENT filed on no line) is still money received: it keeps a row of its own.
  payments.filter((payment) => !placed.has(payment.id)).forEach((payment) => {
    rows.push({
      key: `payment-${payment.id}`, label: `Paiement du ${shortDate(payment.paidAt, year)}`, amount: payment.receivedCents / 100, amountCents: payment.receivedCents, ...facts(payment), amountEdit: FROZEN,
    });
  });
  // Rule 5 — what a placed payment received beyond the shares it filed on the buckets (a bucket lowered after it was paid) is money in hand to give back: a « Trop-perçu » row, so the rows always add up to what was received.
  payments.filter((payment) => placed.has(payment.id)).forEach((payment) => {
    const filed = [...payers.values()].flat().filter((payer) => payer.payment === payment).reduce((sum, payer) => sum + payer.cents, 0);
    if (payment.receivedCents <= filed) return;
    const extra = payment.receivedCents - filed;
    rows.push({
      key: `overpayment-${payment.id}`, label: 'Trop-perçu', amount: extra / 100, amountCents: extra, state: 'due', tone: 'warning', stateLabel: 'À rembourser',
      action: null, amountEdit: NONE, detail: { lines: [`${formatEuros(extra / 100)} perçus le ${shortDate(payment.paidAt, year)} · ${originOf(payment)}, au-delà du montant dû`] },
    });
  });
  const nextDue = rows.find((row) => row.action && row.action.kind === 'mark');
  const awaitedCents = rows.filter((row) => row.tone === 'pending').reduce((sum, row) => sum + row.amountCents, 0);
  const settled = remainingCents === 0;
  return {
    rows,
    // specs/reservations/reservation-fiche-declutter.md rule 11 — the row whose button is filled, as on a stay's ledger.
    nextDueKey: nextDue ? nextDue.key : null,
    remaining: settled
      ? { label: awaitedCents > 0 ? `Tout est perçu · ${formatEuros(awaitedCents / 100)} ${AWAITED}` : 'Tout est perçu', amount: 0, tone: awaitedCents > 0 ? 'pending' : 'done', settled: true }
      : { label: 'Reste à percevoir', amount: remainingCents / 100, tone: 'due', settled: false },
  };
}

module.exports = { buildVisitLedger, SPLIT_METHODS };
