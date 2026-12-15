/**
 * PaymentLedger — what a stay has been paid, as the pricing reads it (specs/pricing/pricing-components.md §3 rule 48).
 *
 * Contract (plain functions over today's reads; `create(db)` binds them to a database):
 *   installments(id)   the installment plan summary `{ count, scheduled, paid, allPaid, closed }`, null without a plan
 *   planTaxBooks(id, planTaxCents)  `{ stayCents, bookedTaxCents, rateCents }` — the tax the plan's installments book and the stay price it asks, null without a plan target
 *   splitReceived(id)  what each bucket paid with several methods actually received, null without a split (`receipts(id).splitReceived`)
 *   refunds(id)        `{ book, withCash }` — book-money refunds vs everything including the caisse interne
 *   allocations(id)    the stay's `payment_allocations` rows, signed cents (rule 74); a stay a statement changed behind the
 *                      application's hooks is rebuilt first, so the read is never late
 *   receipts(id)       `{ allocations, settlements, splitReceived }` — everything received for the stay, in the one read that
 *                      SCHEDULE, SETTLEMENT and REFUNDS share (rule 48): the split each bucket received, read on the handle; the
 *                      settlements and the allocations (rebuilt when stale) read once, only by a reader that asks for them
 */
const { readInstallmentSummary, readPlanTaxBooks } = require('../../payments/utils/installmentSummary');
const { readSplitReceived } = require('../../finance/utils/splitReceived');
const { flushDirty } = require('../../payments/utils/paymentAllocationsSync');
const paymentLedgerModel = require('../models/paymentLedgerModel');

function allocationsOf(db, id) {
  const present = paymentLedgerModel.findSqliteMasterByTypeAndName(db);
  if (!present) return [];
  flushDirty(db, id);
  return paymentLedgerModel.listPaymentAllocationsByDocumentRef(db, `reservation:${Number(id)}`);
}

// The split is read on the handle alone (no model, no default database: the engine runs on any handle); the settlements and the
// allocations are read, once, only by a reader that asks for them (the allocations rebuild a stale stay first).
function receiptsOf(db, id) {
  let settlements;
  let allocations;
  return {
    get settlements() {
      if (settlements === undefined) settlements = Number(id) > 0 ? require('../../payments/models/paymentSettlementsModel').buildModel(db).listFor(id) : [];
      return settlements;
    },
    get allocations() {
      if (allocations === undefined) allocations = allocationsOf(db, id);
      return allocations;
    },
    splitReceived: readSplitReceived(db, id),
  };
}

function create(db) {
  return {
    allocations: (id) => allocationsOf(db, id),
    receipts: (id) => receiptsOf(db, id),
    installments: (id) => readInstallmentSummary(db, id),
    planTaxBooks: (id, planTaxCents) => readPlanTaxBooks(db, id, planTaxCents),
    splitReceived: (id) => receiptsOf(db, id).splitReceived,
    refunds: (id) => require('../../finance/models/refundsModel').createModel(db).totalsByReservation(id),
  };
}

module.exports = { create };
