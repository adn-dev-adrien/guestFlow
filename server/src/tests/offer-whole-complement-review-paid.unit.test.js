// specs/sas/offer-whole-complement.md rule 4 — a collected end-of-stay complement is closed: the departure plan serves its stored lines without a
// toggle and the commit ignores an offer on them (what the complement grew by after the payment stays the unpaid, offerable part).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, respond, ADMIN, TODAY, inDays, rowOf, NO_ACOMPTE, S, C, forced, fiche, pay,
} = require('./moneyLedgerFixture');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const sasController = optionalPlugin(() => require('../plugins/sas/controller'));
const SAS = { skip: skipWithout(['sas']) };
const call = (side, id, body) => { const res = respond(); sasController[side]({ params: { id: String(id) }, body, user: ADMIN }, res); return res; };

function collectedEndOfStay() {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S, C);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-2), TODAY, stay.id);
  db.prepare(`UPDATE reservations SET endOfStayComplementAmount = 8, endOfStayComplementDetail = ?, endOfStayComplementPaid = 1,
    endOfStayComplementPaidDate = ?, endOfStayComplementPaidAtDeparture = 0 WHERE id = ?`)
    .run(JSON.stringify([{ label: 'Serviette manquante', qty: 2, unitPrice: 4, amount: 8 }]), inDays(-1), stay.id);
  return stay;
}

test('a collected end-of-stay complement: its stored lines carry no toggle, an offer on them is ignored', SAS, () => {
  const stay = collectedEndOfStay();
  const stored = call('previewDeparture', stay.id, {}).body.lines.filter((l) => l.group === 'stored');
  assert.ok(stored.length > 0);
  assert.ok(stored.every((l) => l.offerable === false));
  const body = { storedLines: stored.map((l) => ({ key: l.key, offered: true })), complementsSettled: true };
  const preview = call('previewDeparture', stay.id, body);
  assert.equal(preview.body.lines.filter((l) => l.group === 'stored').every((l) => l.offered === false), true);
  assert.equal(call('commitDeparture', stay.id, body).statusCode, 200);
  assert.equal(rowOf(stay.id).endOfStayComplementAmount, 8);
});
