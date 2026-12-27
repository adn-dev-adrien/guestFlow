/**
 * specs/sas/offer-whole-complement.md rule 13 — the fiche offers the stored end-of-stay lines the departure SAS writes (ménage, serviettes manquantes…),
 * stored exactly as the SAS stores them, validated server-side, unpaid only.
 */
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, controller, createStay, seed, mark, liveQuote } = require('./ledgerFixture');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');

seed();

function save(id, edit) {
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true };
  edit(body);
  const result = controller.performUpdate(String(id), body, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
}
const detailOf = (id) => JSON.parse(db.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(id).endOfStayComplementDetail);
const amountOf = (id) => db.prepare('SELECT endOfStayComplementAmount FROM reservations WHERE id = ?').get(id).endOfStayComplementAmount;

function stayWithEndOfStayLines() {
  const id = createStay({});
  assert.equal(mark(id, { depositPaid: true }).statusCode, 200);
  assert.equal(mark(id, { balancePaid: true }).statusCode, 200);
  const lines = [{ label: 'Ménage de fin de séjour', qty: 1, unitPrice: 30, amount: 30 }, { label: 'Serviette manquante', qty: 2, unitPrice: 4, amount: 8 }];
  db.prepare('UPDATE reservations SET endOfStayComplementAmount = 38, endOfStayComplementDetail = ? WHERE id = ?').run(JSON.stringify(lines), id);
  return id;
}
const eosLines = (quote) => quote.checkoutComplement.lines.filter((l) => l.origin === 'endOfStay');

test('the live card serves each stored end-of-stay line with its key, offerable; offering one lowers the quote', async () => {
  const id = stayWithEndOfStayLines();
  const plain = await liveQuote(id, {});
  assert.deepEqual(eosLines(plain).map((l) => [l.label, l.offerable, l.offered]), [['Ménage de fin de séjour', true, false], ['Serviette manquante', true, false]]);
  assert.equal(plain.endOfStayComplementTotal, 38);
  const key = eosLines(plain)[0].key;
  const offered = await liveQuote(id, { endOfStayOfferedLines: [key] });
  const line = eosLines(offered).find((l) => l.key === key);
  assert.deepEqual([line.offered, line.amount, line.originalAmount], [true, 0, 30]);
  assert.equal(offered.endOfStayComplementTotal, 8);
});

test('the save stores the offered lines the way the departure SAS does, and un-offering bills them back', async () => {
  const id = stayWithEndOfStayLines();
  const [first, second] = eosLines(await liveQuote(id, {})).map((l) => l.key);
  save(id, (b) => { b.endOfStayOfferedLines = [first]; });
  assert.deepEqual(detailOf(id)[0], { label: 'Ménage de fin de séjour', qty: 1, unitPrice: 30, amount: 0, offered: 1, originalAmount: 30 });
  assert.equal(amountOf(id), 8);
  save(id, (b) => { b.endOfStayOfferedLines = [first, second]; });
  assert.equal(amountOf(id), 0);
  save(id, (b) => { b.endOfStayOfferedLines = []; });
  assert.deepEqual(detailOf(id).map((l) => [l.amount, l.offered]), [[30, undefined], [8, undefined]]);
  assert.equal(amountOf(id), 38);
  save(id, (b) => { b.endOfStayOfferedLines = ['stored:9:deadbeef', 'nonsense']; });
  assert.equal(amountOf(id), 38, 'a key that matches no line is ignored');
});

test('a plain save leaves the offered lines alone; a collected end of stay refuses the offer', async () => {
  const id = stayWithEndOfStayLines();
  const [first] = eosLines(await liveQuote(id, {})).map((l) => l.key);
  save(id, (b) => { b.endOfStayOfferedLines = [first]; });
  save(id, () => {});
  assert.equal(amountOf(id), 8);
  db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1 WHERE id = ?').run(id);
  const quote = await liveQuote(id, {});
  assert.ok(eosLines(quote).every((l) => l.offerable === undefined), 'no toggle once collected');
  save(id, (b) => { b.endOfStayOfferedLines = []; });
  assert.equal(amountOf(id), 8, 'the offer on a paid line is ignored');
});
