// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 3 — a quote whose promo code is gone and that is paid by its Acompte: the conversion re-prices the stay,
// so the plan totals the re-priced price (the gap rides on the last installment) and the stay never shows as fully paid.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const devisModel = require('../domains/devis/models/devisModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const { confirmDevisPayment } = require('../domains/devis/utils/devisPaymentConfirmation');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const propertyId = 9413;
db.prepare("INSERT INTO properties (id, name) VALUES (?, 'Code épuisé acompte')").run(propertyId);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Jo', 'Ng', 'jo@example.test')").run().lastInsertRowid);
const quotes = devisModel.buildModel(db);

registry.reset();
registry.configure({ isActive: () => true, allows: () => true });
createContext('promo', {}).promoCodes({
  judge: () => ({ none: true }), hold: () => ({ none: true }), confirm: () => undefined, release: () => {}, activeKinds: () => [], reclaim: () => 'gone',
});

const cents = (euros) => Math.round(Number(euros) * 100);

for (const markPaid of [true, false]) {
  test(`item 4 — the Acompte of a quote whose code is gone (markPaid ${markPaid}): the plan totals the re-priced 200 €, installment 1 is the printed one, nothing else is paid`, () => {
    const start = addDaysToIsoDate(todayIso(), markPaid ? 150 : 180);
    const id = quotes.create({
      propertyId, clientId, startDate: start, endDate: addDaysToIsoDate(start, 2), adults: 2, stayDiscountMode: 'percent', stayDiscountValue: 10, stayDiscountLabel: 'NOEL25',
    }).data.id;
    const snapshot = quotes.recordOfferSnapshot(id);
    assert.ok(snapshot.installments && snapshot.installments.length >= 2, 'the quote offers instalments');
    const printed = snapshot.installments.map((i) => cents(i.amount));
    assert.equal(printed.reduce((sum, c) => sum + c, 0), 18000);

    const out = confirmDevisPayment(db, { devisId: id, choice: 'installments', amountCents: printed[0], source: 'transfer', markPaid, announce: false, emitCreated: false });
    assert.equal(out.ok, true, JSON.stringify(out));
    const stay = db.prepare('SELECT * FROM reservations WHERE id = ?').get(out.reservationId);
    assert.equal(stay.finalPrice, 200);
    const plan = installmentsModel.listFor(out.reservationId);
    assert.equal(plan.reduce((sum, r) => sum + r.amountCents, 0), 20000, 'the plan totals the re-priced stay');
    assert.equal(plan[0].amountCents, printed[0], 'installment 1 is the one the guest paid');
    assert.equal(plan[plan.length - 1].amountCents, printed[printed.length - 1] + 2000, 'the gap rides on the last installment');
    assert.deepEqual(plan.map((r) => r.paid).slice(1), plan.slice(1).map(() => 0));
  });
}
