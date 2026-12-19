/**
 * Whether a stay carries money, and whether it holds its dates (specs/payments/payment-link-lifecycle.md rules 31, 37).
 *
 *   carriesMoneySql(database, alias)  → a SQL predicate on the row `alias`: money recorded on it or on a devis
 *                                       converted into it (rule 31), shared with supersededDuplicates
 *   carriesMoney(database, rowId)     → the same for one row, read on the stay a devis became when it was converted
 *   holdsDates(database, row)         → a `kind = 'reservation'` row that carries money or comes from a platform
 *
 * « Money » is every paid flag and its cash twin, a paid installment, a payment link paid or carrying a payment
 * (`paidAt`), a settled mid-stay note (R36-DB-M2: a platform stay's only money while its payout is not ticked). A minimal schema without a column or a table simply has no such money (the unit suites' fixtures).
 * deletionGuard keeps its own reading: it answers whether a row may be deleted, not whether it holds dates.
 */

const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const stayMoneyModel = require('../models/stayMoneyModel');
const paymentsPort = require('../ports/payments');

const MONEY_FLAGS = [
  'depositPaid', 'balancePaid', 'complementPaid', 'endOfStayComplementPaid',
  'depositPaidCash', 'balancePaidCash', 'complementPaidCash', 'endOfStayComplementPaidCash',
];

// Both tables exist on the real schema: the payments terms are asked for both.
const PAYMENT_TABLES = { installments: true, links: true };

function ownMoneySql(alias) {
  const terms = MONEY_FLAGS.map((flag) => `COALESCE(${alias}.${flag}, 0) = 1`);
  const payments = paymentsPort.paymentMoneyTerms(PAYMENT_TABLES, alias);
  terms.push(payments.installments);
  terms.push(`(${alias}.midStaySettledNotes IS NOT NULL AND trim(${alias}.midStaySettledNotes) NOT IN ('', '[]'))`);
  terms.push(payments.links);
  return `(${terms.join(' OR ')})`;
}

function carriesMoneySql(database, alias = 'r') {
  return `(${ownMoneySql(alias)} OR EXISTS (SELECT 1 FROM reservations src WHERE src.convertedReservationId = ${alias}.id AND ${ownMoneySql('src')}))`;
}

// A devis converted since answers as the reservation it became: its money and the stay's are the same money.
function carriesMoney(database, rowId) {
  const row = stayMoneyModel.findReservationsById(database, Number(rowId));
  if (!row) return false;
  const ids = [Number(row.id), ...(row.convertedReservationId ? [Number(row.convertedReservationId)] : [])];
  return ids.some((id) => Boolean(stayMoneyModel.findReservationsExistsById(database, carriesMoneySql(database, 'r'), id)));
}

// Rule 37 — only a cancellation frees the nights of such a stay; a devis never holds them.
function holdsDates(database, row) {
  if (!row || String(row.kind || 'reservation') !== 'reservation') return false;
  return !isDirectChannel(row.platform) || carriesMoney(database, row.id);
}

module.exports = { carriesMoneySql, carriesMoney, holdsDates, MONEY_FLAGS };
