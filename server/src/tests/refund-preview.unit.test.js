// specs/payments/refund-and-complement-math-on-the-server.md rules 1-6 — the refund dialog's preview asks the post's own judge and writes nothing.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, WITH_ACOMPTE, S, D, free, fiche, put, pay, refund, register,
} = require('./moneyLedgerFixture');
const { respond } = require('./ledgerFixture');
const refundsController = require('../domains/finance/controllers/refundsController');
const { todayIso } = require('../shared/localDate');

const TODAY = todayIso();
const ACCOMMODATION = 'accommodation';
const TAX = 'touristTax';
const bodyOf = (lines, method = 'transfer', extra = {}) => ({ refundDate: TODAY, method, reason: 'p', lines, ...extra });

function preview(id, body) {
  const res = respond();
  refundsController.preview({ params: { id }, body }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}
const post = (id, body) => refund(id, body.lines, body.method, { refundDate: body.refundDate });

// Rows the post writes (and the history it adds), to prove a preview leaves the database as it found it.
const snapshot = () => JSON.stringify(['reservation_refunds', 'reservation_refund_lines', 'reservation_history', 'reservations']
  .map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()));

test('rule 1 — preview and post answer the same refusal code on the same body', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100)] });
  pay(stay.id, S);
  const cases = [
    [{ key: 'custom:libre', amountTtc: 100.01 }],
    [{ key: ACCOMMODATION, amountTtc: 99999 }],
    [{ key: 'custom:inconnu', amountTtc: 5 }],
    [{ label: '', bucket: 'options', amountTtc: 5 }],
  ];
  for (const lines of cases) {
    const body = bodyOf(lines);
    const answered = preview(stay.id, body);
    const posted = post(stay.id, body);
    assert.equal(answered.refusal && answered.refusal.code, posted.body.code, JSON.stringify(lines));
    assert.equal(answered.refusal && answered.refusal.text, posted.body.error);
    assert.equal(answered.canSubmit, false);
  }
  assert.equal(register(stay.id).refunds.length, 0);
});

test('rule 1 — an accepted body is accepted by both, with the same total', () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100)] });
  pay(stay.id, S);
  const body = bodyOf([{ key: 'custom:libre', amountTtc: 40 }]);
  const answered = preview(stay.id, body);
  assert.deepEqual([answered.refusal, answered.canSubmit, answered.totalTtc], [null, true, 40]);
  const posted = post(stay.id, body);
  assert.equal(posted.statusCode, 201);
  assert.equal(posted.body.refund.totalTtc, answered.totalTtc);
});

test('rule 2 — a preview writes nothing: the database is the same before and after, accepted or refused', () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100)] });
  pay(stay.id, S);
  const before = snapshot();
  preview(stay.id, bodyOf([{ key: 'custom:libre', amountTtc: 40 }]));
  preview(stay.id, bodyOf([{ key: 'custom:libre', amountTtc: 4000 }]));
  preview(stay.id, bodyOf([{ label: 'Geste', bucket: 'options', amountTtc: 3 }], 'internal', { fromOverpayment: true, overpaymentTtc: 3 }));
  assert.equal(snapshot(), before);
});

test('rule 4 — a keyed line with a quantity is read as quantity × unit price, on preview and on post', () => {
  const stay = fiche(WITH_ACOMPTE, 'direct');
  pay(stay.id, S, D);
  const tax = register(stay.id).refundableLines.find((l) => l.key === TAX);
  assert.ok(tax.unitPrice > 0);
  const answered = preview(stay.id, bodyOf([{ key: TAX, quantity: 2 }]));
  assert.equal(answered.lines[0].amountTtc, Math.round(2 * tax.unitPrice * 100) / 100);
  assert.equal(answered.lines[0].quantity, 2);
  const posted = post(stay.id, bodyOf([{ key: TAX, quantity: 2 }]));
  assert.equal(posted.statusCode, 201, JSON.stringify(posted.body));
  assert.equal(posted.body.refund.totalTtc, answered.totalTtc);
});

test('rule 6 — lines answer in the request order with their whole units, and a line over its ceiling is refused', () => {
  const stay = fiche(WITH_ACOMPTE, 'direct');
  pay(stay.id, S, D);
  const body = bodyOf([{ label: 'Geste', bucket: 'options', amountTtc: 3 }, { key: TAX, quantity: 1 }, { key: ACCOMMODATION, amountTtc: 99999 }]);
  const answered = preview(stay.id, body);
  assert.deepEqual(answered.lines.map((l) => l.key), [null, TAX, ACCOMMODATION]);
  assert.deepEqual(answered.lines.map((l) => l.refused), [false, false, true]);
  assert.equal(answered.lines[0].quantity, null);
  assert.equal(answered.refusal.tone, 'error');
  assert.match(answered.refusal.text, /^Hébergement : dépasse le remboursable de /);
});

test('rule 6 — the caisse interne above what was collected is a warning the save accepts', () => {
  const stay = fiche(WITH_ACOMPTE, 'direct');
  pay(stay.id, D);
  const collected = register(stay.id).collectedTtc;
  const body = bodyOf([{ label: 'Geste', bucket: 'options', amountTtc: collected + 5 }], 'internal');
  const answered = preview(stay.id, body);
  assert.equal(answered.refusal.tone, 'warning', JSON.stringify(answered));
  assert.equal(answered.refusal.code, 'REFUND_ABOVE_COLLECTED_OFF_BOOKS');
  assert.match(answered.refusal.text, /^Dépasse l’encaissé de 5,00.€\.$/);
  assert.equal(answered.canSubmit, true);
  assert.equal(post(stay.id, body).statusCode, 201);
});

test('rule 6 — a book refund above what was collected is an error with the excess', () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100)] });
  pay(stay.id, S);
  const collected = register(stay.id).collectedTtc;
  const answered = preview(stay.id, bodyOf([{ label: 'Geste', bucket: 'options', amountTtc: collected + 0.01 }]));
  assert.equal(answered.refusal.tone, 'error');
  assert.equal(answered.refusal.code, 'REFUND_EXCEEDS_COLLECTED');
  assert.match(answered.refusal.text, /^Dépasse l’encaissé de 0,01.€\.$/);
  assert.equal(answered.canSubmit, false);
});

test('rule 6 — an empty draft, or a total of 0, answers no message and cannot be submitted', () => {
  const stay = fiche(NO_ACOMPTE, 'direct');
  pay(stay.id, S);
  for (const lines of [[], [{ key: ACCOMMODATION, quantity: 0 }]]) {
    const answered = preview(stay.id, bodyOf(lines));
    assert.deepEqual([answered.totalTtc, answered.refusal, answered.canSubmit], [0, null, false]);
  }
});

test('rule 6 — a ticked line at 0 next to another line is refused as the post refuses it', () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100)] });
  pay(stay.id, S);
  const body = bodyOf([{ key: 'custom:libre', amountTtc: 10 }, { key: ACCOMMODATION, amountTtc: 0 }]);
  const answered = preview(stay.id, body);
  assert.equal(answered.refusal.code, 'REFUND_INVALID_AMOUNT');
  assert.equal(answered.refusal.text, post(stay.id, body).body.error);
});

test('rule 3 — the register ships each line\'s ceiling by means', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [free(100)] });
  pay(stay.id, S);
  await put(stay, { adults: 3 });
  const lines = register(stay.id).refundableLines;
  for (const line of lines) {
    assert.deepEqual(Object.keys(line.capByMethod).sort(), ['card', 'cash', 'internal', 'transfer']);
    assert.equal(line.capByMethod.internal, line.refundableTtc);
    for (const m of ['transfer', 'cash', 'card']) assert.equal(line.capByMethod[m], line.availableTtc == null ? line.refundableTtc : line.availableTtc);
  }
  assert.ok(lines.some((l) => l.availableTtc != null && l.availableTtc < l.refundableTtc), 'a line carries a book ceiling below its caisse interne one');
});
