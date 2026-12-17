// specs/accounting/accounting-books-the-money-collected.md rule 30 (audit 2026-12-17) — a stay settled partly by a prepaid instrument
// (a gift voucher whose own sale already booked its whole amount as revenue + VAT) owes the commune the WHOLE tourist tax: the
// card part carries it first, the prepaid share reduces revenue only. Journal CSV lines and the sales JSON read the same entries.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, respond, ADMIN, rowOf, mark, NO_ACOMPTE, TODAY, fiche, S,
} = require('./moneyLedgerFixture');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { create: createAccountingModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const { entryToStructured } = optionalPlugin(() => require('../plugins/accounting-export/accountingExport'));
const { monthEntries } = optionalPlugin(() => require('../plugins/accounting-export/controller'));
const { csvJournal } = optionalPlugin(() => require('../plugins/accounting-export/accountingExport'));
const { createAccountSettings, readTtcSplitFrom } = optionalPlugin(() => require('../plugins/accounting-export/settings'));
const BOOKS = { skip: skipWithout(['accounting-export']) };

const cents = (euros) => Math.round(Number(euros) * 100);

function creditsOf(id) {
  const [year, month] = TODAY.split('-').map(Number);
  const net = {};
  let debit = 0;
  let credit = 0;
  for (const e of createAccountingModel(db).encaissementsByMonth({ month, year })) {
    if (Number(e.reservationId || (e.reservation && e.reservation.id)) !== Number(id)) continue;
    for (const l of entryToStructured(e).lines) {
      net[l.compte] = Math.round(((net[l.compte] || 0) + Number(l.credit || 0) - Number(l.debit || 0)) * 100) / 100;
      debit += cents(l.debit || 0);
      credit += cents(l.credit || 0);
    }
  }
  return { net, debit, credit };
}

test('rule 30 — half the solde paid by a prepaid voucher: 4671 still credited the whole tourist tax, entry balanced', BOOKS, () => {
  const stay = fiche(NO_ACOMPTE, 'direct');
  const bal = cents(rowOf(stay.id).balanceAmount);
  const card = Math.round(bal / 2);
  assert.equal(mark(stay.id, { ...S, expectedAmountCents: bal, tenders: [{ method: 'card', amountCents: card, internal: false }, { method: 'cash', amountCents: bal - card, internal: false }] }).statusCode, 200);
  db.prepare("UPDATE payment_tenders SET method = 'prepaid' WHERE method = 'cash' AND settlementId IN (SELECT id FROM payment_settlements WHERE reservationId = ?)").run(stay.id);
  const tax = Number(rowOf(stay.id).touristTaxTotal);
  assert.ok(tax > 0 && cents(tax) < card);
  const { net, debit, credit } = creditsOf(stay.id);
  assert.equal(net['46710000'], tax, JSON.stringify(net));
  assert.equal(debit, credit, 'balanced');
  assert.equal(debit, card, 'the debit is what the card collected');
  // The CSV rows are the very stream the sales JSON (`salesOfMonth`) renders: same cents there.
  const [year, month] = TODAY.split('-').map(Number);
  const plan = { ...createAccountSettings(db).read(), ttcSplitFrom: readTtcSplitFrom(db) };
  const rows = csvJournal.buildRows(monthEntries(createAccountingModel(db), { year, month }, plan), plan);
  const taxCredit = rows.filter((r) => String(r[csvJournal.CSV_HEADERS.indexOf('Compte')]) === '46710000')
    .reduce((sum, r) => sum + Number(String(r[csvJournal.CSV_HEADERS.indexOf('Crédit')]).replace(',', '.') || 0), 0);
  assert.equal(Math.round(taxCredit * 100) / 100, tax);
});
