// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 3 — the re-pricing of a quote whose promo code is gone belongs to the conversion:
// a conversion that fails (dates taken) leaves the quote, its total and the offer the guest was shown untouched.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const devisModel = require('../domains/devis/models/devisModel');
const { confirmDevisPayment } = require('../domains/devis/utils/devisPaymentConfirmation');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const propertyId = 9412;
db.prepare("INSERT INTO properties (id, name) VALUES (?, 'Code épuisé conversion refusée')").run(propertyId);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Jo', 'Ng', 'jo@example.test')").run().lastInsertRowid);
const quotes = devisModel.buildModel(db);

registry.reset();
registry.configure({ isActive: () => true, allows: () => true });
createContext('promo', {}).promoCodes({
  judge: () => ({ none: true }), hold: () => ({ none: true }), confirm: () => undefined, release: () => {}, activeKinds: () => [], reclaim: () => 'gone',
});

const start = addDaysToIsoDate(todayIso(), 200);
const end = addDaysToIsoDate(start, 2);
const read = (id) => db.prepare('SELECT finalPrice, stayDiscountMode, quoteOfferSnapshot, convertedReservationId FROM reservations WHERE id = ?').get(id);

test('item 2 — a conversion refused for taken dates leaves the quote at 180 € with its snapshot, and a later transfer of 180 € is still accepted once the dates are free', () => {
  const id = quotes.create({
    propertyId, clientId, startDate: start, endDate: end, adults: 2, stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'NOEL25',
  }).data.id;
  quotes.recordOfferSnapshot(id);
  const before = read(id);
  assert.equal(before.finalPrice, 180);

  const blocker = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, finalPrice, balanceAmount)
    VALUES ('reservation', ?, ?, ?, ?, 2, 'direct', 100, 100)`).run(propertyId, clientId, start, end).lastInsertRowid);
  const refused = confirmDevisPayment(db, { devisId: id, choice: 'full', amountCents: 18000, source: 'transfer', announce: false, emitCreated: false });
  assert.equal(refused.reason, 'dates-taken');
  assert.deepEqual(read(id), before, 'nothing of the quote moved');

  db.prepare('DELETE FROM reservations WHERE id = ?').run(blocker);
  const done = confirmDevisPayment(db, { devisId: id, choice: 'full', amountCents: 18000, source: 'transfer', announce: false, emitCreated: false });
  assert.equal(done.ok, true, JSON.stringify(done));
});
