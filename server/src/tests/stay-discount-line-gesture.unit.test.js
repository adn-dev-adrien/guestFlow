// specs/devis/devis-discount-line.md §10 rule 7 (amended: a gesture on a discounted stay rewrites the stored discount) and rules 17-18,
// and rule 10 of line-gesture refusals — loop-dec finance-devis-2 and finance-devis-10.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const J = optionalPlugin(() => require('../plugins/accounting-export/tests/journalFixture'));
const extraSale = require('../domains/reservations/utils/extraSale');
const { buildStoredSummary } = require('../domains/reservations/utils/storedSummary');
const vatRegimeModel = require('../domains/finance/models/vatRegimeModel');

const { NO_ACOMPTE, free, fiche, db } = J;
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const refOf = (id, label) => extraSale.saleDetailOf(id).lines.find((line) => line.label === label).ref;
const sumLines = (id) => extraSale.saleDetailOf(id).lines.reduce((sum, line) => sum + line.totalCents, 0);
const percentStay = () => fiche(NO_ACOMPTE, 'direct', { customOptions: [free(400, 'Prestation'), free(100, 'Autre')], stayDiscountMode: 'percent', stayDiscountValue: 50 });

function assertConsistent(id, expectedDiscount) {
  const row = rowOf(id);
  assert.equal(Number(row.stayDiscountAmount), expectedDiscount, 'stored discount follows the quote');
  const shares = JSON.parse(row.stayDiscountShares);
  assert.equal(Math.round((Number(shares.accommodation) + Number(shares.options) + Number(shares.resources)) * 100), Math.round(expectedDiscount * 100));
  assert.equal(sumLines(id), Math.round((Number(row.finalPrice) + Number(row.touristTaxTotal)) * 100), 'the sale detail adds up to finalPrice + the tax line');
  const summary = buildStoredSummary({ row, db, vatRegime: vatRegimeModel.forRow(db, row), headline: null });
  assert.equal(Number(summary.stayDiscount && summary.stayDiscount.amount), expectedDiscount, 'the stored summary line is the stored amount');
}

test('rule 7 — « Offert » on a line of a percent-discounted stay moves the stored discount and its shares with finalPrice', { skip: skipWithout(['accounting-export']) }, () => {
  const stay = percentStay();
  assert.equal(Number(rowOf(stay.id).stayDiscountAmount), 550);
  extraSale.changeLine(stay.id, refOf(stay.id, 'Prestation'), { offered: true }, {});
  assert.equal(Number(rowOf(stay.id).finalPrice), 350);
  assertConsistent(stay.id, 350);
});

test('rule 7 — removing a line, then selling one from the fiche, keeps the stored discount equal to the quote\'s', { skip: skipWithout(['accounting-export']) }, () => {
  const stay = percentStay();
  extraSale.removeLine(stay.id, refOf(stay.id, 'Prestation'));
  assertConsistent(stay.id, 350);
  const request = [{ articleRef: 'custom', label: 'Vin', description: 'Vin', amount: 100 }];
  const quote = extraSale.quote(stay.id, request, {});
  const sold = extraSale.sell(stay.id, request, { source: 'fiche', acceptedTotalCents: quote.totalCents ?? (quote.body && quote.body.totalCents) });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  const row = rowOf(stay.id);
  assert.equal(Number(row.finalPrice), 450, 'a sale from the fiche is outside the base (rule 2): the discount stays 350');
  assertConsistent(stay.id, 350);
});

test('rule 7 — a stay with no discount keeps its stay lines untouched by a gesture', { skip: skipWithout(['accounting-export']) }, () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(400, 'Prestation')] });
  extraSale.changeLine(stay.id, refOf(stay.id, 'Prestation'), { offered: true }, {});
  assert.equal(rowOf(stay.id).stayDiscountAmount, null);
});

test('finance-devis-10 — an amount discount that a gesture would leave above the base is refused without the discount field', { skip: skipWithout(['accounting-export']) }, () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(400, 'Prestation'), free(100, 'Autre')], stayDiscountMode: 'amount', stayDiscountValue: 900 });
  const result = extraSale.removeLine(stay.id, refOf(stay.id, 'Prestation'));
  assert.equal(result.status, 400);
  assert.equal(result.body.field, undefined, 'the sale dialog has no discount field');
  assert.match(result.body.error || result.body.message, /Réduction sur le séjour/);
  assert.equal(Number(rowOf(stay.id).stayDiscountValue), 900, 'nothing written');
});
