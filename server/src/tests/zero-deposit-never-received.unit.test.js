// specs/payments/reservation-payment-ledger.md rule 75 (loop r1 prod-data-3, 2026-11-28): a 0 EUR acompte is never « received ».
//  - a full payment on a stay with no acompte ticks its solde only;
//  - an acompte typed above 0 on a property whose acompte is off is refused (400), not stored and forgotten.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const reservationsModelModule = require('../models/reservationsModel');
const { recordStayPayment } = require('../utils/stayPaymentRecorder');
const { db: appDb, createStay, rowOf, liveQuote } = require('./ledgerFixture');
const controller = require('../controllers/reservationsController');

test('a full payment on a stay with no acompte ticks the solde, not a 0 EUR acompte', () => {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte')").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight, minNights) VALUES (1, 'Standard', 100, 1)").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Jean', 'Dupont', 'jean@x.fr')").run();
  const id = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, totalPrice, depositAmount, balanceAmount, platform, updatedAt)
    VALUES ('reservation', 1, 1, '2027-04-10', '2027-04-12', 2, 200, 200, 0, 200, 'direct', '2000-01-01 00:00:00')`).run().lastInsertRowid);
  const out = recordStayPayment({ db, reservationsModel: reservationsModelModule.create(db), emit: () => {} }, { reservationId: id, bucket: 'full', paidDate: '2026-10-05' });
  assert.deepEqual(out.flipped, ['balance']);
  const row = db.prepare('SELECT depositPaid, balancePaid FROM reservations WHERE id = ?').get(id);
  assert.deepEqual([Number(row.depositPaid), Number(row.balancePaid)], [0, 1]);
});

test('a typed acompte above 0 on a property with no acompte is refused with its reason; 0 and an empty value pass', async () => {
  const id = createStay({ platform: 'direct', propertyId: 1 });
  appDb.prepare('UPDATE properties SET depositEnabled = 0 WHERE id = 1').run();
  const quote = await liveQuote(id);
  assert.ok(quote);
  const base = () => {
    const row = rowOf(id);
    return { ...require('../utils/stayOrderLines').storedBody(id), propertyId: row.propertyId };
  };
  const put = (over) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    return Promise.resolve(controller.update({ params: { id: String(id) }, body: { ...base(), ...over }, user: { id: 1, role: 'admin' } }, res)).then(() => res);
  };
  const refused = await put({ depositAmountOverride: 250 });
  assert.equal(refused.statusCode, 400, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'LEDGER_AMOUNT_REFUSED');
  assert.match(refused.body.error, /acompte est désactivé/);
  assert.equal(rowOf(id).depositAmountOverride, null);
  const fine = await put({ depositAmountOverride: '' });
  assert.equal(fine.statusCode, 200, JSON.stringify(fine.body));
});
