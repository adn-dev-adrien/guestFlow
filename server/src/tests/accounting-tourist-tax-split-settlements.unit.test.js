// specs/accounting/accounting-books-the-money-collected.md rule 30 — a part settled in several goes books its tourist tax once:
// the first settlement (part prepaid voucher, the rest left due) carries the whole tax, the collection of the rest none.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, rowOf, mark, NO_ACOMPTE, TODAY, fiche, S,
} = require('./moneyLedgerFixture');
const service = require('../domains/payments/utils/paymentSettlementService');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { create: createAccountingModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const { entryToStructured } = optionalPlugin(() => require('../plugins/accounting-export/accountingExport'));
const BOOKS = { skip: skipWithout(['accounting-export']) };

const cents = (euros) => Math.round(Number(euros) * 100);

test('rule 30 — solde half settled (voucher + card, rest due) then the rest by card: 4671 credited the tax once, balanced', BOOKS, () => {
  const stay = fiche(NO_ACOMPTE, 'direct');
  const bal = cents(rowOf(stay.id).balanceAmount);
  const quarter = Math.round(bal / 4);
  assert.equal(mark(stay.id, {
    ...S, expectedAmountCents: bal,
    tenders: [{ method: 'card', amountCents: quarter, internal: false }, { method: 'cash', amountCents: quarter, internal: false }],
    shortfall: { kind: 'due' },
  }).statusCode, 200);
  db.prepare("UPDATE payment_tenders SET method = 'prepaid' WHERE method = 'cash' AND settlementId IN (SELECT id FROM payment_settlements WHERE reservationId = ?)").run(stay.id);
  const rest = service.collectRemainder({
    reservationId: stay.id, targetKind: 'bucket', targetKey: 'balance', date: TODAY,
    tenders: [{ method: 'card', amountCents: bal - 2 * quarter, internal: false }],
  });
  assert.equal(rest.ok, true, JSON.stringify(rest));
  const tax = Number(rowOf(stay.id).touristTaxTotal);
  assert.ok(tax > 0 && cents(tax) < quarter);

  const [year, month] = TODAY.split('-').map(Number);
  const net = {};
  let debit = 0;
  let credit = 0;
  for (const e of createAccountingModel(db).encaissementsByMonth({ month, year })) {
    if (Number(e.reservationId || (e.reservation && e.reservation.id)) !== Number(stay.id)) continue;
    for (const l of entryToStructured(e).lines) {
      net[l.compte] = Math.round(((net[l.compte] || 0) + Number(l.credit || 0) - Number(l.debit || 0)) * 100) / 100;
      debit += cents(l.debit || 0);
      credit += cents(l.credit || 0);
    }
  }
  assert.equal(net['46710000'], tax, JSON.stringify(net));
  assert.equal(debit, credit, 'balanced');
  assert.equal(debit, bal - quarter, 'the debit is what the cards collected');
});
