/**
 * The state of each expected receipt (specs/accounting/qonto-bank-reconciliation.md rules 19, 21, 22, 37) and the
 * words the page prints for it. Pure: decisions in, one state out. A proposal never clears or raises a
 * gap, except that it turns a waiting / late receipt into « À confirmer ».
 */

// specs/accounting/qonto-online-payouts.md rule 5 — a Qonto « Paiements en ligne » credit arrives the next morning: late 5 days after the expected date.
const QONTO_LATE_AFTER_DAYS = 5;
const GAP_STATES = Object.freeze(['amount_gap', 'received_not_recorded', 'recorded_not_received', 'late', 'date_gap']);
const MS_DAY = 24 * 60 * 60 * 1000;

const { day } = require('./dates');
const daysUntil = (from, to) => Math.round((Date.parse(`${day(to)}T00:00:00Z`) - Date.parse(`${day(from)}T00:00:00Z`)) / MS_DAY);

const sdk = require('../../sdk');
const { eurosWithSpaces: euros } = sdk.coreModule('money');
const shortDate = (iso) => { const d = day(iso); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : ''; };

const TONES = {
  reconciled: ['Rapproché', 'success'],
  partial: ['Reçu en partie', 'info'],
  amount_gap: ['Écart de montant', 'error'],
  received_not_recorded: ['Reçu, non saisi', 'error'],
  recorded_not_received: ['Saisi, rien sur le compte', 'error'],
  late: ['En retard', 'error'],
  date_gap: ['Date à corriger', 'warning'],
  proposed: ['À confirmer', 'info'],
  waiting: ['Attendu', 'neutral'],
};

/**
 * Rule 4 — how many days past its expected date a Mollie tranche still without a credit is, once its window
 * (`lateAfterDays`) has passed; 0 while it is on time. The one definition of « en retard » for a tranche: the
 * reconciliation, the payments ledger and « Versements à venir » all read it.
 */
function trancheDaysLate(receipt, today) {
  if (!receipt.mollie || !day(receipt.expectedDate)) return 0;
  const since = daysUntil(receipt.expectedDate, today);
  return since > receipt.mollie.lateAfterDays ? since : 0;
}

/**
 * @param {object} p
 * @param {object} p.receipt         expected receipt (`expectedCents`, `paid`, `paidDate`, `dueDate`, `expectedDate`, `channel`)
 * @param {{ amountCents: number, settledAt: string }[]} p.lines  confirmed reconciliations of this receipt
 * @param {boolean} p.hasProposal
 * @param {string} p.today
 * @param {(cents: number) => number} [p.netOf]  the acquirer's net of a payment-link amount (rule 15)
 */
function stateOfReceipt({ receipt, lines, hasProposal, today, netOf = (c) => c }) {
  const isLink = receipt.channel === 'link';
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 5 — a Mollie tranche arrives whole, or short of at most
  // the estimated fees of its payment (`feeCents`); never above.
  const isMollie = receipt.channel === 'mollie';
  const expected = isLink && receipt.acquirer !== 'qonto' ? netOf(receipt.expectedCents) : receipt.expectedCents;
  const tolerance = isLink ? Math.max(1, lines.length) : 0;
  const got = lines.reduce((s, l) => s + l.amountCents, 0);
  const lastSettled = lines.map((l) => day(l.settledAt)).filter(Boolean).sort().pop() || null;

  let key;
  if (lines.length > 0) {
    if (!receipt.paid && got < expected - tolerance) key = 'partial';
    else if (isMollie ? (got > expected || got < expected - (receipt.feeCents || 0)) : Math.abs(got - expected) > tolerance) key = 'amount_gap';
    else if (!receipt.paid) key = 'received_not_recorded';
    else if (!isMollie && receipt.acquirer !== 'qonto' && !receipt.viaRow && !receipt.cheque && lastSettled && day(receipt.paidDate) && lastSettled.slice(0, 7) !== day(receipt.paidDate).slice(0, 7)) key = 'date_gap';
    else key = 'reconciled';
  } else if (hasProposal) key = 'proposed';
  else if (isMollie) {
    // Rule 4 — a tranche is late once its expected date and its window have passed.
    key = trancheDaysLate(receipt, today) > 0 ? 'late' : 'waiting';
  } else if (receipt.acquirer === 'qonto') {
    key = daysUntil(receipt.expectedDate, today) > QONTO_LATE_AFTER_DAYS ? 'late' : 'waiting';
  } else if (receipt.paid) {
    // cheque-planned-bank-date rule 13 — a cheque is waited for until its planned date, not since the day it was handed over.
    const at = receipt.cheque ? day(receipt.expectedDate) : day(receipt.paidDate) || day(receipt.expectedDate);
    key = at && daysUntil(at, today) > 7 ? 'recorded_not_received' : 'waiting';
  } else {
    const due = day(receipt.dueDate);
    key = due && daysUntil(due, today) > 7 ? 'late' : 'waiting';
  }
  const [words, tone] = TONES[key];
  const stateLabel = receipt.cheque && key === 'waiting' ? `${words} le ${shortDate(receipt.expectedDate)}` : words;
  return { state: key, stateLabel, tone, gapCents: got - expected, receivedCents: got, expectedBankCents: expected, lastSettled };
}

/** What to fix on the fiche, in words (rule 26), or null. */
function fixText({ state, receipt, gapCents, receivedCents, expectedBankCents, lastSettled }) {
  if (state === 'amount_gap' && receipt.channel === 'mollie') {
    return `Le virement fait ${euros(receivedCents)}, la tranche attend ${euros(expectedBankCents)} (frais Mollie compris jusqu'à ${euros(receipt.feeCents || 0)}).`;
  }
  if (state === 'amount_gap') {
    return `Le virement fait ${euros(receivedCents)}, la fiche attend ${euros(expectedBankCents)}. ${receipt.paid ? 'Corriger le montant sur la fiche.' : ''}`.trim();
  }
  if (state === 'partial') return `${euros(receivedCents)} sur ${euros(expectedBankCents)} reçus : la fiche sera cochée quand le reste arrivera.`;
  if (state === 'received_not_recorded') return `Arrivé le ${shortDate(lastSettled)} : marquer « ${receipt.label} » reçu sur la fiche.`;
  if (state === 'date_gap') return `Perçu le ${shortDate(lastSettled)} sur le compte : corriger la date de la fiche (mois différent).`;
  if (state === 'recorded_not_received') return 'Coché reçu sur la fiche, mais aucun virement correspondant sur le compte.';
  return null;
}

const isGap = (state) => GAP_STATES.includes(state);

/**
 * specs/payments/payment-row-status.md rules 6-11 — what a receipt tells the paid row of its due: `done` (reconciled, with the day of the credit when it has one), `gap` (the state's own words,
 * `warning` for a date to correct), else `awaited` — the money is collected, the account has not shown it yet (nothing seen, a proposal to confirm, a part of it).
 */
function bankStateOf({ state, stateLabel, bank = [] }) {
  if (state === 'reconciled') {
    const last = bank.length ? bank[bank.length - 1].dateLabel : null;
    return { state: 'done', label: last ? `Rapproché le ${last}` : 'Rapproché' };
  }
  if (isGap(state)) return { state: 'gap', label: stateLabel, tone: state === 'date_gap' ? 'warning' : 'gap' };
  return { state: 'awaited', label: 'attendu en banque' };
}

module.exports = { stateOfReceipt, trancheDaysLate, fixText, isGap, bankStateOf, GAP_STATES, TONES, euros, shortDate };
