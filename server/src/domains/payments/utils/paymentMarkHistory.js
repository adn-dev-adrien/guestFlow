/**
 * The history lines of a payment mark taken or undone on the fiche (specs/payments/reservation-payment-ledger.md rule 23 reading of 2026-11-28,
 * loop r1 prod-data-6): who received what and when must leave a trace. Pure — the two stored rows in, the entries out.
 */
const { formatDateLong } = require('../../../shared/dateFr');

const MARKS = [
  ['depositPaid', 'depositPaidDate', 'depositPaidCash', 'Acompte', 'perçu'],
  ['balancePaid', 'balancePaidDate', 'balancePaidCash', 'Solde', 'perçu'],
  ['complementPaid', 'complementPaidDate', 'complementPaidCash', 'Complément d’arrivée', 'perçu'],
  ['endOfStayComplementPaid', 'endOfStayComplementPaidDate', 'endOfStayComplementPaidCash', 'Complément de fin de séjour', 'perçu'],
  ['cautionReceived', 'cautionReceivedDate', null, 'Caution', 'reçue'],
  ['cautionReturned', 'cautionReturnedDate', null, 'Caution', 'restituée'],
];

const flag = (value) => Number(value || 0) === 1;

const stateOf = (row, paid, date, cash, word) => {
  if (!flag(row[paid])) return `Non ${word}`;
  const day = date && row[date] ? ` le ${formatDateLong(row[date])}` : '';
  return `${word[0].toUpperCase()}${word.slice(1)}${day}${cash && flag(row[cash]) ? ' (caisse interne)' : ''}`;
};

function paymentMarkEntries(before, after) {
  if (!before || !after) return [];
  return MARKS.filter(([paid]) => flag(before[paid]) !== flag(after[paid])).map(([paid, date, cash, label, word]) => ({
    field: paid,
    label: paid === 'cautionReturned' ? 'Caution restituée' : label,
    from: stateOf(before, paid, date, cash, word),
    to: stateOf(after, paid, date, cash, word),
  }));
}

module.exports = { paymentMarkEntries };
