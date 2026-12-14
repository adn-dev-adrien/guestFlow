// specs/site/site-outside-resource-booking.md rule 45 (loop r1 M1 hardening) — `confirmed: true` is the payment's internal mark: the admin counter routes
// (`POST /api/standalone-sales` and `/quote`) strip it, so an article « not sellable outside a stay » is still refused at the counter.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const controller = require('../domains/payments/controllers/standaloneSalesController');
const standaloneSale = require('../domains/payments/utils/standaloneSale');

const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } });
const call = (handler, req) => { const out = res(); handler({ query: {}, body: {}, params: {}, ...req }, out); return out; };
const miel = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Miel', 9, 'per_stay', 0, 'drinks')").run().lastInsertRowid);
const lines = [{ articleRef: `option:${miel}`, quantity: 1, confirmed: true }];

test('rule 45 — the counter quote refuses an article not sellable outside a stay even when the body says confirmed', () => {
  const out = call(controller.quote, { body: { lines } });
  assert.equal(out.body.refusals[0].code, 'NOT_SELLABLE');
});

test('rule 45 — the counter sale refuses it too', () => {
  const out = call(controller.sell, { body: { lines }, user: { email: 'admin@exemple.fr' } });
  assert.notEqual(out.statusCode, 200);
});

test('rule 45 — control: the payment path itself (internal caller) still books a confirmed line', () => {
  const result = standaloneSale.quote({ lines });
  assert.ok(!result.refusals.some((r) => r.code === 'NOT_SELLABLE'));
});
