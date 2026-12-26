// specs/payments/complement-payment-request.md rule 3 + specs/payments/payment-links-vat.md rule 2 (loop dec3 money-5) — the complement request link
// carries its VAT components: the taxable part at the stay's regime rate, « Taxe de séjour » at 0 % when the complement holds the tax.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { storedLinkComponents } = require('../domains/reservations/utils/storedLinkComponents');
const { __test: { storedReservationComponents } } = require('../domains/payments/controllers/paymentsController');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const TITLES = { complement: 'Prestations du séjour' };

function seed({ touristTaxInComplement, complementAmount }) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare('INSERT OR REPLACE INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Zoë', 'Martin', 'z@x.fr')").run();
  const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults,
      finalPrice, depositAmount, balanceAmount, touristTaxTotal, touristTaxInComplement, complementAmount)
    VALUES ('reservation', 1, 1, '2099-03-08', '2099-03-11', 2, 400, 100, 300, 7.20, ?, ?)`).run(touristTaxInComplement, complementAmount).lastInsertRowid);
  return { db, id };
}

test('rule 2 — pure: the complement is one taxable line, plus the tax it holds at 0 %', () => {
  const opts = { vatRatePercent: 10, taxOnArrival: false, titles: TITLES };
  assert.deepEqual(storedLinkComponents({ complementAmount: 180 }, 'complement', opts), { components: [{ title: 'Prestations du séjour', grossCents: 18000, taxable: true }], vatRatePercent: 10 });
  assert.deepEqual(storedLinkComponents({ complementAmount: 180 }, 'complement', { ...opts, complementTaxCents: 720 }).components, [
    { title: 'Prestations du séjour', grossCents: 17280, taxable: true }, { title: 'Taxe de séjour', grossCents: 720, taxable: false },
  ]);
  assert.deepEqual(storedLinkComponents({ complementAmount: 7.2 }, 'complement', { ...opts, complementTaxCents: 720 }).components, [{ title: 'Taxe de séjour', grossCents: 720, taxable: false }]);
  assert.equal(storedLinkComponents({ complementAmount: 0 }, 'complement', opts), null);
});

test('rule 2 — a stay whose tax rides the complement: the link splits 172,80 € at 10 % and 7,20 € of tax at 0 %', () => {
  const { db, id } = seed({ touristTaxInComplement: 1, complementAmount: 180 });
  const basket = storedReservationComponents(id, 'complement', db);
  assert.deepEqual(basket.components.map((c) => [c.grossCents, c.taxable]), [[17280, true], [720, false]]);
  assert.equal(basket.vatRatePercent, 10);
});

test('rule 2 — a complement of prestations only: one line at the stay rate, no tax line', () => {
  const { db, id } = seed({ touristTaxInComplement: 0, complementAmount: 180 });
  const basket = storedReservationComponents(id, 'complement', db);
  assert.deepEqual(basket.components.map((c) => [c.grossCents, c.taxable]), [[18000, true]]);
  assert.equal(basket.vatRatePercent, 10);
});
