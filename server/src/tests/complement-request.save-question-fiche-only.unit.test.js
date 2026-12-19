// specs/payments/complement-payment-request.md rule 7 — the question « where does the raise go? » belongs to the operator's fiche save over HTTP only:
// every other caller of `performUpdate` (a plugin, the SAS, a sale of the guest app, the shop) saves as before, the rise going to the balance.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, createStay, seed,
} = require('./ledgerFixture');
const model = require('../domains/reservations/models/reservationsModel');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');
const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');

seed();

function stayWithRequestedBalance() {
  const id = createStay({});
  const balance = Number(model.getRow(id).balanceAmount);
  assert.ok(balance > 0, 'the fixture stay owes a balance');
  paymentLinksModel.create({
    reservationId: id, type: 'balance', amountCents: Math.round(balance * 100), provider: 'qonto', providerLinkId: `pl-${id}`, url: 'https://pay.example.test/b', status: 'open',
    expiresAt: new Date(Date.now() + 30 * 3600 * 1000).toISOString(),
  });
  return id;
}
const raisedBody = (id) => {
  const body = { ...toUpdateBody(model.getByIdWithDetails(id)), forceOverpayment: true };
  body.customOptions = [...(body.customOptions || []), { customKey: 'Ajout', description: 'Ajout', amount: 180, offered: false, inComplement: 0 }];
  return body;
};

test('a server caller of performUpdate (a sale, a plugin) is never asked: the rise goes to the balance', () => {
  const id = stayWithRequestedBalance();
  const result = controller.performUpdate(id, raisedBody(id));
  assert.equal(result.status, 200, JSON.stringify(result.body));
});

test('the operator\'s fiche save over HTTP is asked once', async () => {
  const id = stayWithRequestedBalance();
  const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
  await controller.update({ params: { id: String(id) }, body: raisedBody(id), query: {}, headers: {} }, res);
  assert.equal(res.code, 409);
  assert.equal(res.body.code, 'BALANCE_RAISE_CHOICE');
});
