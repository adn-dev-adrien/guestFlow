// specs/reservations/reservation-save-keeps-pricing.md rule 23 (loop 2 finance-devis-c5) — on a paid stay, a platform switch that changes WHO OWNS the tourist
// tax (a platform that remits it itself <-> one that reverses it to us, a direct sale or an owner-collected one) is refused 409 PLATFORM_CHANGE_MOVES_PAID_MONEY,
// nothing written, even when today's quote moves nothing: the frozen tax would otherwise be re-priced into the paid solde by the next party change.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, controller, respond, ADMIN, NO_ACOMPTE, WITH_ACOMPTE, PLATFORM, S, fiche, put, pay,
} = require('./moneyLedgerFixture');

const save = async (stay, over) => {
  const res = respond();
  await controller.update({ params: { id: stay.id }, body: { ...stay.body, ...over, forceOverpayment: true }, user: ADMIN }, res);
  return res;
};
const platformOf = (id) => db.prepare('SELECT platform, finalPrice, touristTaxTotal, balanceAmount FROM reservations WHERE id = ?').get(id);

// [from, to, the tax owner moves]
const SWITCHES = [
  ['remitted', 'reversed'], ['remitted', 'owner'], ['reversed', 'remitted'], ['owner', 'remitted'],
];

for (const propertyId of [NO_ACOMPTE, WITH_ACOMPTE]) {
  for (const [from, to] of SWITCHES) {
    for (const paidSolde of [true, false]) {
      test(`c5 — ${propertyId === NO_ACOMPTE ? 'no acompte' : 'acompte'}, ${from} -> ${to}, solde ${paidSolde ? 'paid' : 'unpaid'}: ${paidSolde ? 'refused, nothing written' : 'passes, nothing was paid'}`, async () => {
        const stay = fiche(propertyId, PLATFORM[from], { adults: 2, platformGrossAmount: 650 });
        if (paidSolde) pay(stay.id, S);
        const before = platformOf(stay.id);
        const res = await save(stay, { platform: PLATFORM[to] });
        if (paidSolde) {
          assert.equal(res.statusCode, 409, JSON.stringify(res.body));
          assert.equal(res.body.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY');
          assert.deepEqual(platformOf(stay.id), before);
        } else if (!paidSolde) {
          assert.equal(res.statusCode, 200, JSON.stringify(res.body));
        }
      });
    }
  }
}

test('c5 — remitted, solde paid: a later party change cannot move the paid solde because the switch never happened', async () => {
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  const paid = platformOf(stay.id).balanceAmount;
  const res = await save(stay, { platform: PLATFORM.reversed });
  assert.equal(res.statusCode, 409);
  await put(stay, { adults: 4 });
  assert.equal(platformOf(stay.id).balanceAmount, paid);
});

test('c5 — a switch that keeps the tax owner passes as before (remitted -> another remitting platform, solde paid)', async () => {
  db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES ('CanalPlat2', 1, 1, 0, 0)").run();
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  const res = await save(stay, { platform: 'CanalPlat2' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});

test('c5 — a direct stay with its solde paid keeps its existing refusal when moved to a remitting platform', async () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  const res = await save(stay, { platform: PLATFORM.remitted, platformGrossAmount: 650 });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY');
});

test('c5 — the guard judges the tax owner even when today\'s quote moves nothing (a tax frozen at 0 does not move on the switch)', () => {
  const { platformSwitchRefusal } = require('../domains/reservations/utils/savePriceGuards');
  const stay = fiche(NO_ACOMPTE, PLATFORM.remitted, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  const stored = db.prepare('SELECT * FROM reservations WHERE id = ?').get(stay.id);
  const same = {
    finalPrice: stored.finalPrice, touristTaxTotal: stored.touristTaxTotal, depositAmount: stored.depositAmount,
    balanceAmount: stored.balanceAmount, complementAmount: stored.complementAmount, endOfStayComplementTotal: stored.endOfStayComplementAmount,
  };
  for (const to of [PLATFORM.reversed, PLATFORM.owner, 'direct']) {
    const refusal = platformSwitchRefusal(stored, same, to, db);
    assert.ok(refusal, `${to} refused`);
    assert.equal(refusal.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY');
  }
  assert.equal(platformSwitchRefusal(stored, same, 'CanalPlat2', db), null, 'same tax owner: a relabel');
  const reversed = db.prepare('SELECT * FROM reservations WHERE id = ?').get(fiche(NO_ACOMPTE, PLATFORM.reversed, { adults: 2, platformGrossAmount: 650 }).id);
  assert.equal(platformSwitchRefusal(reversed, { ...same, finalPrice: reversed.finalPrice, touristTaxTotal: reversed.touristTaxTotal, balanceAmount: reversed.balanceAmount, complementAmount: reversed.complementAmount, depositAmount: reversed.depositAmount, endOfStayComplementTotal: reversed.endOfStayComplementAmount }, PLATFORM.owner, db), null, 'reversed -> owner: same owner (us)');
});
