// specs/platforms/platform-host-statement-and-commission-vat.md rule 26 (loop r1 C3, 2026-11-28, second pass): the fiche save (PUT) and the
// live quote (calculate-price) share `settleStatementOptions` with the post-payout endpoint, so they too recognise the stored
// « Options <plateforme> » line by its label — it is moved, never doubled, never offered.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, stay } = require('./saleRound1Fixtures');

const ctrl = require('../domains/reservations/controllers/reservationsController');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');

const linesOf = (id) => db.prepare('SELECT description, amount, offered FROM reservation_custom_options WHERE reservationId = ? ORDER BY id').all(id)
  .map((l) => [l.description, l.amount, Number(l.offered || 0)]);

function platformStayWithOptionsLine() {
  const id = stay(20);
  db.prepare("UPDATE reservations SET platform = 'Booking' WHERE id = ?").run(id);
  const saved = ctrl.performUpdate(id, { ...storedBody(id), customOptions: [{ description: 'Options Booking', amount: 50, offered: false, inComplement: 0 }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(linesOf(id), [['Options Booking', 50, 0]], 'stored without any key');
  return id;
}

test('fiche PUT: the statement options typed again move the stored « Options Booking » line, no twin', () => {
  const id = platformStayWithOptionsLine();
  const saved = ctrl.performUpdate(id, { ...storedBody(id), platformOptionsAmount: 80 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(linesOf(id), [['Options Booking', 80, 0]]);
  const lowered = ctrl.performUpdate(id, { ...storedBody(id), platformOptionsAmount: 30 });
  assert.equal(lowered.status, 200, JSON.stringify(lowered.body));
  assert.deepEqual(linesOf(id), [['Options Booking', 30, 0]]);
});

test('calculate-price: the live quote moves the stored line to the typed options, one line, not offered', async () => {
  const id = platformStayWithOptionsLine();
  const quote = await new Promise((resolve) => {
    ctrl.calculatePrice({
      body: { ...storedBody(id), reservationId: id, platformOptionsAmount: 80 },
      user: { id: 1, role: 'admin' }, params: {}, query: {},
    }, { status() { return this; }, json: resolve });
  });
  assert.equal(quote.error, undefined, JSON.stringify(quote));
  const lines = quote.optionLines.filter((l) => l.isCustom);
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.equal(Number(lines[0].totalPrice), 80);
  assert.equal(Boolean(lines[0].offered), false);
});
