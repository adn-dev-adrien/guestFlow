// specs/payments/fiche-payment-coverage.md rule 15 (loop 2 round 2, reservations-calendar-sas-c1) — a line's coverage total is what is DUE on it:
// its price net of its own discount and of the legacy stay-discount share (specs/pricing/pricing-components.md rules 39 and 16); offered = 0. Same figure on the
// stored summary and on the live quote, so a settled stay never reads « 80,00 € sur 100,00 € ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  fiche, pay, ficheView, NO_ACOMPTE, S, free,
} = require('./moneyLedgerFixture');
const { liveQuote } = require('./ledgerFixture');
const extraSale = require('../domains/reservations/utils/extraSale');
const { db } = require('./moneyLedgerFixture');

const lineIdOf = (id, description) => db.prepare('SELECT lineId FROM reservation_custom_options WHERE reservationId = ? AND description = ?').get(id, description).lineId;
const optionOf = (lines, title) => lines.find((line) => line.title === title);

async function judge(id, opts, over = {}) {
  const view = ficheView(id);
  assert.equal(view.ledger.remaining, 0, 'the stay is fully paid');
  const stored = view.storedSummary;
  const live = await liveQuote(id, { customOptions: opts, ...over });
  return { stored, live };
}

function assertSettled(side, label, dueCents) {
  const prestation = optionOf(side.optionLines, 'Prestation');
  assert.equal(prestation.coverage.state, 'paid', `${label}: line paid`);
  assert.equal(prestation.coverage.totalCents, dueCents, `${label}: due`);
  assert.equal(prestation.coverage.settledCents, dueCents, `${label}: settled`);
  assert.equal(side.accommodationCoverage.state, 'paid', `${label}: accommodation paid`);
}

test('rule 15 — a line with its own discount reads paid once the solde is paid, stored and live', async () => {
  const opts = [free(100, 'Prestation')];
  const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: opts });
  extraSale.changeLine(id, `custom:${lineIdOf(id, 'Prestation')}`, { discount: { amount: 20 } });
  pay(id, S);
  const { stored, live } = await judge(id, opts);
  assertSettled(stored, 'stored', 8000);
  assertSettled(live, 'live', 8000);
  assert.equal(optionOf(stored.optionLines, 'Prestation').totalPrice, 80, 'the stored line exposes what is due');
  assert.equal(stored.accommodation, 600, 'the stored « Prix hébergement » is the nights, not the nights less the line discount');
});

for (const target of ['extras', 'all']) {
  test(`rule 15 — the legacy « Réduction % » aimed at ${target} leaves the line paid, stored and live`, async () => {
    const opts = [free(100, 'Prestation')];
    const over = { discountPercent: 10, discountTarget: target };
    const { id } = fiche(NO_ACOMPTE, 'direct', { customOptions: opts, ...over });
    pay(id, S);
    const { stored, live } = await judge(id, opts, over);
    assertSettled(stored, 'stored', 9000);
    assertSettled(live, 'live', 9000);
  });
}
