// specs/accounting/accounting-books-the-money-collected.md rule 26 (round 4 third pass of loop 2, 2026-12-10: accounting-export-e3; completes rule 18) — the commission of the
// SOLDE counts pro rata of the SOLDE's own split, never of a split COMPLEMENT: a complement of 120 € paid 60 € in the caisse interne + card, with a solde wholly by card,
// leaves the solde's commission whole in « Encaissé », the Synthèse and the Canaux figures, and « Encaissé » equals the journal's client debit on every platform mode.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { comptaCollected, remainingToPay, soldeCommissionOnBooks } = require('../../../domains/reservations/utils/reservationSettlement');
const financeModel = require('../../../domains/finance/models/financeModel');
const { r2 } = require('../../../tests/touristTaxLoopFixture');
const {
  NO_ACOMPTE, WITH_ACOMPTE, PLATFORM, TODAY, fiche, put, mark, rowOf, entriesOf, forced,
} = require('./journalFixture');

const clientDebit = (id) => r2(entriesOf(id).reduce((sum, e) => sum + e.lines.filter((l) => String(l.compte).startsWith('C'))
  .reduce((s, l) => s + Number(l.debit || 0) - Number(l.credit || 0), 0), 0));

for (const platform of [PLATFORM.reversed, PLATFORM.remitted, PLATFORM.owner, PLATFORM.ownReversed]) {
  for (const [label, property] of [['no acompte', NO_ACOMPTE], ['with an acompte', WITH_ACOMPTE]]) {
    test(`e3 — ${platform}, ${label}: a complement of 120 € split 60 € caisse interne + card leaves the solde's commission whole`, async () => {
      const stay = fiche(property, platform, { customOptions: [forced(120, 'Forcée')] });
      const base = rowOf(stay.id);
      await put(stay, { platformGrossAmount: r2(base.finalPrice + 50), platformCommissionAmount: 97.5 });
      if (Number(rowOf(stay.id).depositAmount) > 0) mark(stay.id, { depositPaid: true, depositPaidDate: TODAY });
      assert.equal(mark(stay.id, { balancePaid: true, balancePaidDate: TODAY }).statusCode, 200);
      const cents = Math.round(rowOf(stay.id).complementAmount * 100);
      const split = mark(stay.id, {
        complementPaid: true, complementPaidDate: TODAY, expectedAmountCents: cents,
        tenders: [{ method: 'cash', amountCents: 6000, internal: true }, { method: 'card', amountCents: cents - 6000, internal: false }],
      });
      assert.equal(split.statusCode, 200);
      const row = rowOf(stay.id);
      assert.equal(row.splitOffBooksAmount, 60, 'the stay-wide aggregate holds the complement\'s caisse');
      assert.equal(soldeCommissionOnBooks(row), 97.5, 'the solde is wholly by card: its commission stays whole');
      assert.equal(comptaCollected(row), clientDebit(stay.id), '« Encaissé » = the journal\'s client debit');
      assert.equal(r2(comptaCollected(row) + remainingToPay(row)), financeModel.helpers.totalSejour(row));
    });
  }
}

test('e3 — a stay saved before the column existed is read by the boot\'s sync: the share comes back', async () => {
  const { db } = require('./journalFixture');
  const settlements = require('../../../domains/payments/models/paymentSettlementsModel');
  const stay = fiche(NO_ACOMPTE, PLATFORM.reversed, { customOptions: [forced(120, 'Forcée')] });
  const base = rowOf(stay.id);
  await put(stay, { platformGrossAmount: r2(base.finalPrice + 50), platformCommissionAmount: 97.5 });
  mark(stay.id, { balancePaid: true, balancePaidDate: TODAY });
  const cents = Math.round(rowOf(stay.id).complementAmount * 100);
  mark(stay.id, {
    complementPaid: true, complementPaidDate: TODAY, expectedAmountCents: cents,
    tenders: [{ method: 'cash', amountCents: 6000, internal: true }, { method: 'card', amountCents: cents - 6000, internal: false }],
  });
  db.prepare('UPDATE reservations SET splitSoldeBooksShare = NULL WHERE id = ?').run(stay.id);
  settlements.syncAll();
  assert.equal(rowOf(stay.id).splitSoldeBooksShare, 1);
});
