// specs/devis/devis-discount-line.md rules 7, 18 — the stay discount is booked against the families it lowers: each family's revenue is its gross less its
// own share, the VAT is cut on the net, and a stay without a discount books exactly what it booked.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  NO_ACOMPTE, S, free, fiche, pay, entry, db,
} = require('./journalFixture');

const ACCOMMODATION = '70600000';
const PRESTATION = '70600010';

// 600 € of lodging (2 nights at 300 €) and a 400 € free line: a base of 1 000 €.
const stay = (extra = {}) => fiche(NO_ACOMPTE, 'direct', { customOptions: [free(400, 'Prestation')], depositDisabled: 1, ...extra });
const creditsOf = (id) => { const booked = entry(id, 'balance'); return { accommodation: booked[ACCOMMODATION], prestation: booked[PRESTATION] }; };

test('rule 18 — a stay without a discount books the lodging and the prestation at their gross, as before', () => {
  const plain = stay();
  pay(plain.id, S);
  assert.deepEqual(creditsOf(plain.id), { accommodation: 545.45, prestation: 363.64 });
});

test('rule 18 — 500 € off a 1 000 € base: the accommodation books 600 − 300, the prestation 400 − 200, each at its own VAT on the net', () => {
  const discounted = stay({ stayDiscountMode: 'amount', stayDiscountValue: 500 });
  const row = db.prepare('SELECT stayDiscountAmount, stayDiscountShares FROM reservations WHERE id = ?').get(discounted.id);
  assert.equal(row.stayDiscountAmount, 500);
  assert.deepEqual(JSON.parse(row.stayDiscountShares), { accommodation: 300, options: 200, resources: 0 });
  pay(discounted.id, S);
  assert.deepEqual(creditsOf(discounted.id), { accommodation: 272.73, prestation: 181.82 });
});

test('rule 18 — a discount larger than the lodging (100 € of lodging, 400 € of options, 300 € off) never books a negative lodging', () => {
  const discounted = fiche(NO_ACOMPTE, 'direct', {
    customOptions: [free(400, 'Prestation')], customPrice: 100, depositDisabled: 1, stayDiscountMode: 'amount', stayDiscountValue: 300,
  });
  pay(discounted.id, S);
  const booked = creditsOf(discounted.id);
  assert.deepEqual(booked, { accommodation: 36.36, prestation: 145.45 }, '(100 − 60) and (400 − 240), each cut on its net');
});
