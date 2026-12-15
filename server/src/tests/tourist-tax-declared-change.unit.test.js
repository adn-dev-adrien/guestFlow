// specs/tourist-tax/tourist-tax-declared-checkbox.md rule 11 (round 3 loop 2, D-L2-8, 2026-12-10: tourist-tax-d4) — a stay ticked « Déclarée » whose tax
// changes afterwards (a party correction, « Recalculer la taxe ») keeps the part it declared: the difference collected since is a ROW OF ITS OWN
// (« Complément de taxe de séjour », like the added guests of a platform, platform-added-guests-tourist-tax rule 12) to declare, with its reminder.
// The new amount is never shown as declared.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const { mock } = test;
const assert = require('node:assert/strict');
const {
  db, inDays, NO_ACOMPTE, PLATFORM, S, C, fiche, put, pay, rowOf, PCT, r2,
} = require('./touristTaxLoopFixture');
const finance = require('../domains/finance/models/financeModel');
const report = require('../domains/finance/models/touristTaxReportModel');

const atDay = (stay, offsetDays, fn) => {
  const row = rowOf(stay.id);
  mock.timers.enable({ apis: ['Date'], now: new Date(`${row.endDate}T12:00:00`).getTime() + offsetDays * 86400000 });
  try { return fn(); } finally { mock.timers.reset(); }
};
const declare = (stay, extra = {}) => atDay(stay, 3, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true, ...extra }));
const monthOf = (stay) => {
  const last = new Date(new Date(`${rowOf(stay.id).endDate}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 7);
  return last;
};
const rowsOf = (stay) => atDay(stay, 40, () => report.getReport({ period: 'month', month: monthOf(stay) }).data.stays.filter((row) => row.reservationId === stay.id));
const dueOf = (stay) => atDay(stay, 40, () => report.getDeclarationsDue({ today: new Date(Date.now()).toISOString().slice(0, 10) }).lines
  .map((line) => `${line.propertyName}:${line.amount}/${line.staysCount}`));

async function declaredThen(propertyId, change, { rate, platform = 'direct', extra = {} } = {}) {
  db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = 1.2, touristTaxPercentage = 5 WHERE id IN (?, ?)').run(NO_ACOMPTE, PCT);
  const stay = fiche(propertyId, platform, { adults: 2, ...extra });
  pay(stay.id, S);
  if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
  assert.equal(declare(stay).ok, true);
  if (rate) db.prepare(`UPDATE properties SET ${rate[0]} = ? WHERE id = ?`).run(rate[1], propertyId);
  await put(stay, change);
  if (Number(rowOf(stay.id).complementAmount) > 0 && !rowOf(stay.id).complementPaid) pay(stay.id, C);
  return stay;
}

test('d4 — declared 4,80 then +1 adult: the declared row keeps 4,80, the 2,40 collected since is its own row, reminded', async () => {
  const stay = await declaredThen(NO_ACOMPTE, { adults: 3 });
  assert.equal(rowOf(stay.id).touristTaxTotal, 7.2);
  const rows = rowsOf(stay);
  const main = rows.find((row) => !row.addedGuestsRow);
  const extra = rows.find((row) => row.addedGuestsRow);
  assert.equal(main.taxAmount, 4.8, 'never the new amount as declared');
  assert.equal(main.taxedPersons, 2, 'the persons it declared');
  assert.ok(main.declarable);
  assert.equal(extra.taxAmount, 2.4);
  assert.equal(extra.touristTaxDeclaredAt, null);
  assert.equal(r2(rows.reduce((sum, row) => sum + row.taxAmount, 0)), 7.2, 'the rows add up to the tax of the stay');
  assert.deepEqual(dueOf(stay), ['Sans acompte:2.4/1']);
  assert.equal(atDay(stay, 40, () => finance.setTouristTaxDeclared({ reservationId: stay.id, declared: true, addedGuests: true })).ok, true);
  assert.deepEqual(dueOf(stay), [], 'ticked: nothing left to remind');
});

test('d4 — rate 1,20 → 2,00 then a child added: 8,00 collected, 4,80 declared, 3,20 to declare on its own row', async () => {
  const stay = await declaredThen(NO_ACOMPTE, { children: 1 }, { rate: ['touristTaxPerDayPerPerson', 2] });
  assert.equal(rowOf(stay.id).touristTaxTotal, 8);
  const rows = rowsOf(stay);
  assert.equal(rows.find((row) => !row.addedGuestsRow).taxAmount, 4.8);
  assert.equal(rows.find((row) => row.addedGuestsRow).taxAmount, 3.2);
});

test('d4 — a tax that FELL after the tick keeps the declared row as it was: 30,00 declared, nothing negative to declare', async () => {
  const stay = await declaredThen(PCT, { children: 1 }, { rate: ['touristTaxPercentage', 6] });
  assert.equal(rowOf(stay.id).touristTaxTotal, 24);
  const rows = rowsOf(stay);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].taxAmount, 30, 'what the commune was told');
});

test('d4 — a stay never changed after its tick reads as before: one row, nothing added', async () => {
  const stay = await declaredThen(NO_ACOMPTE, { notes: 'rien' });
  const rows = rowsOf(stay);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].taxAmount, 4.8);
});

test('d4 — owner-mode platform (we collect and remit at arrival): the same, declared 4,80 then +1 adult', async () => {
  const stay = await declaredThen(NO_ACOMPTE, { adults: 3 }, { platform: PLATFORM.owner, extra: { platformGrossAmount: 650 } });
  const rows = rowsOf(stay);
  assert.equal(rows.find((row) => !row.addedGuestsRow).taxAmount, 4.8);
  assert.equal(rows.find((row) => row.addedGuestsRow).taxAmount, 2.4);
});

test('d4 — tax forced to the complement: the same, declared 4,80 then +1 adult', async () => {
  const stay = await declaredThen(NO_ACOMPTE, { adults: 3 }, { extra: { touristTaxInComplement: true } });
  const rows = rowsOf(stay);
  assert.equal(rows.find((row) => !row.addedGuestsRow).taxAmount, 4.8);
  assert.equal(rows.find((row) => row.addedGuestsRow).taxAmount, 2.4);
});

// Verifier pass 1, item 4 — « collected since » is a complement paid on or after the tick: one paid BEFORE the change proves nothing about the difference.
async function declaredThenUncollected(propertyId, change, { platform = 'direct', extra = {} } = {}) {
  db.prepare('UPDATE properties SET touristTaxPerDayPerPerson = 1.2, touristTaxPercentage = 5 WHERE id IN (?, ?)').run(NO_ACOMPTE, PCT);
  const stay = fiche(propertyId, platform, { adults: 2, ...extra });
  pay(stay.id, S);
  if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
  assert.equal(declare(stay).ok, true);
  // The complement is paid at TODAY, so the tick sits the day after: written as a date it would stop holding the day it passes (loop 2 round 4 suites-ci-e3).
  db.prepare('UPDATE reservations SET touristTaxDeclaredAt = ? WHERE id = ?').run(`${inDays(1)} 10:00:00`, stay.id);
  await put(stay, change);
  return stay;
}

for (const [label, platform, extra] of [
  ['owner-mode platform', PLATFORM.owner, { platformGrossAmount: 650 }],
  ['tax forced to the complement', 'direct', { touristTaxInComplement: true }],
]) {
  test(`d4 — ${label}: +1 adult after the tick, the difference not collected yet is neither listed nor reminded; collected, it is`, async () => {
    const stay = await declaredThenUncollected(NO_ACOMPTE, { adults: 3 }, { platform, extra });
    assert.equal(rowOf(stay.id).touristTaxTotal, 7.2);
    assert.equal(rowsOf(stay).filter((row) => row.addedGuestsRow).length, 0, 'nothing collected since the tick');
    const dueBefore = dueOf(stay);
    const open = rowOf(stay.id);
    if (Number(open.complementAmount) > 0 && !open.complementPaid) {
      pay(stay.id, C);
      db.prepare('UPDATE reservations SET complementPaidDate = ? WHERE id = ?').run(inDays(2), stay.id);
    } else {
      db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1, endOfStayComplementPaidDate = ? WHERE id = ?').run(inDays(2), stay.id);
    }
    assert.equal(rowsOf(stay).find((row) => row.addedGuestsRow).taxAmount, 2.4);
    assert.notDeepEqual(dueOf(stay), dueBefore, 'collected: the reminder counts it');
  });
}

test('d4 + d5 — a platform switched to « platform remits » after the stay was collected: the kept row still reads the mode it was collected under', async () => {
  const stay = await declaredThen(NO_ACOMPTE, { adults: 3 }, { platform: PLATFORM.owner, extra: { platformGrossAmount: 650 } });
  db.prepare('UPDATE platforms SET collectsTouristTax = 1, touristTaxRemittedByPlatform = 1 WHERE name = ?').run(PLATFORM.owner);
  try {
    const rows = rowsOf(stay);
    assert.equal(rows.find((row) => !row.addedGuestsRow).taxAmount, 4.8, 'the declared row is kept');
    assert.equal(rows.find((row) => row.addedGuestsRow).taxAmount, 2.4);
  } finally {
    db.prepare('UPDATE platforms SET collectsTouristTax = 0, touristTaxRemittedByPlatform = 0 WHERE name = ?').run(PLATFORM.owner);
  }
});
