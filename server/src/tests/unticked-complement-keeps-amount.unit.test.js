// specs/payments/reservation-payment-ledger.md rule 67 (audit R23 N8 withdrawn, 2026-11-05) — a complement un-ticked keeps its amount, so
// a mis-click corrected by a re-tick rewrites no collected money. A stale amount after a forced line removal is accepted.
process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, respond, ADMIN, TODAY, rowOf, NO_ACOMPTE, S, C, forced, fiche, put, pay, ficheView,
} = require('./moneyLedgerFixture');

const money = (id) => {
  const { complementAmount, endOfStayComplementAmount, complementAllocation } = rowOf(id);
  return { complementAmount, endOfStayComplementAmount, complementAllocation };
};

test('un-tick then re-tick: every amount stays, the only history lines are the two marks (reservation-payment-ledger rule 76)', () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(50)] });
  pay(stay.id, S, C);
  const before = money(stay.id);
  const entries = () => db.prepare('SELECT COUNT(*) AS n FROM reservation_history WHERE reservationId = ?').get(stay.id).n;
  const history = entries();
  pay(stay.id, { complementPaid: false });
  assert.deepEqual(money(stay.id), before);
  pay(stay.id, C);
  assert.deepEqual(money(stay.id), before);
  assert.equal(entries(), history + 2);
});

test('a growth claimed at the end of stay stays there: the re-tick moves nothing and claims nothing twice', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S, C);
  await put(stay, { adults: 3 });
  const before = money(stay.id);
  assert.equal(before.endOfStayComplementAmount, 42.4);
  pay(stay.id, { complementPaid: false });
  assert.deepEqual(money(stay.id), before);
  assert.equal(ficheView(stay.id).ledger.remaining, 62.4);
  pay(stay.id, C);
  assert.deepEqual(money(stay.id), before);
});

test('accepted: forced 50 €, line removed by a forced save, un-tick: the 50 € stays due until the operator adjusts it', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(50)] });
  pay(stay.id, S, C);
  await put(stay, { customOptions: [] });
  pay(stay.id, { complementPaid: false });
  assert.equal(rowOf(stay.id).complementAmount, 50);
  await put(stay, { complementAmountOverride: 10 });
  assert.equal(rowOf(stay.id).complementAmount, 10);
});

test('an operator’s adjusted complement keeps his amount', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(50)] });
  pay(stay.id, S);
  await put(stay, { complementAmountOverride: 80 });
  pay(stay.id, C);
  pay(stay.id, { complementPaid: false });
  assert.equal(rowOf(stay.id).complementAmount, 80);
});

test('the arrival undo keeps the amount too', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(50)] });
  const settle = (mode) => {
    const res = respond();
    controller.settleArrivalPayment({ params: { id: stay.id }, body: { mode, date: TODAY }, user: ADMIN }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  };
  settle('card');
  await put(stay, { customOptions: [] });
  settle('undo');
  assert.equal(rowOf(stay.id).complementPaid, 0);
  assert.equal(rowOf(stay.id).complementAmount, 50);
});

// Audit R24-DB-3 (2026-11-05) — the correction rule 67 names: an adjustment equal to the engine's figure used to read as « no
// pricing input moved », so the save pinned the stale amount back beside the new adjustment.
test('the stale 50 € adjusted to 0: the complement is 0, the ledger asks nothing more', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(50)] });
  pay(stay.id, S, C);
  await put(stay, { customOptions: [] });
  pay(stay.id, { complementPaid: false });
  assert.equal(rowOf(stay.id).complementAmount, 50);
  await put(stay, { complementAmountOverride: 0 });
  assert.equal(rowOf(stay.id).complementAmount, 0);
  assert.equal(rowOf(stay.id).complementAmountOverride, 0);
  assert.equal(ficheView(stay.id).ledger.remaining, 0);
});

test('an unpaid end-of-stay complement adjusted to 0 is 0', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S, C);
  await put(stay, { adults: 3 });
  assert.equal(rowOf(stay.id).endOfStayComplementAmount, 42.4);
  await put(stay, { endOfStayComplementAmountOverride: 0 });
  assert.equal(rowOf(stay.id).endOfStayComplementAmount, 0);
});

test('an adjustment sent back unchanged keeps the stay as priced', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(50)] });
  pay(stay.id, S);
  await put(stay, { complementAmountOverride: 80 });
  const before = rowOf(stay.id);
  await put(stay, { complementAmountOverride: 80 });
  const after = rowOf(stay.id);
  assert.equal(after.complementAmount, 80);
  assert.equal(after.finalPrice, before.finalPrice);
});

// specs/sas/mid-stay-extras-to-end-of-stay-complement.md rule 20, reading of 2026-11-06 (audit R26 L1, accepted) — un-ticking a paid arrival complement leaves the « Ajouté après l'encaissement du complément
// d'arrivée » excess on the end of stay until the next save, which folds it back into the complement. The amount owed never moves, no euro is lost nor asked twice.
const owedTotal = (id) => {
  const row = rowOf(id);
  return Math.round((row.finalPrice + row.touristTaxTotal) * 100) / 100;
};

test('untick then save: the excess waits on the end of stay, then follows the complement; the total owed never moves', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S, C);
  await put(stay, { adults: 3 });
  assert.equal(rowOf(stay.id).endOfStayComplementAmount, 42.4);
  const total = owedTotal(stay.id);

  pay(stay.id, { complementPaid: false });
  let row = rowOf(stay.id);
  assert.equal(row.complementPaid, 0);
  assert.equal(row.complementAmount, 20);
  assert.equal(row.endOfStayComplementAmount, 42.4);
  assert.equal(owedTotal(stay.id), total);
  assert.equal(ficheView(stay.id).ledger.remaining, 62.4);

  await put(stay);
  row = rowOf(stay.id);
  assert.equal(row.complementAmount, 62.4);
  assert.equal(row.endOfStayComplementAmount, 0);
  assert.equal(owedTotal(stay.id), total);
  assert.equal(ficheView(stay.id).ledger.remaining, 62.4);

  await put(stay);
  const again = rowOf(stay.id);
  assert.equal(again.complementAmount, 62.4);
  assert.equal(again.endOfStayComplementAmount, 0);
  assert.equal(owedTotal(stay.id), total);
});
