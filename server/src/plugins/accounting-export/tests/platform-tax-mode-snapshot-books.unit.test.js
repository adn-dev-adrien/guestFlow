// specs/tourist-tax/per-platform-tourist-tax-three-way.md rules 6 and 8 (round 3 loop 2, D-L2-9: tourist-tax-d5) — an exported month never moves when a platform's
// tourist-tax mode is switched in Réglages: the stay keeps the mode its tax was collected under, so its 46710000 lines stay where they were booked.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, NO_ACOMPTE, S, C, fiche, pay, rowOf, journal, csv } = require('./journalFixture');
const { refreshDirectChannels } = require('../../../domains/catalogue/utils/platformNameFormat');

const FLAGS = { platform: [1, 1], platform_reversed: [1, 0], owner: [0, 0] };
let counter = 0;
function platformIn(mode) {
  counter += 1;
  const name = `BooksSw${counter}`;
  db.prepare('INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES (?, ?, ?, 0, 0)').run(name, ...FLAGS[mode]);
  refreshDirectChannels(db);
  return name;
}
const switchTo = (name, mode) => db.prepare('UPDATE platforms SET collectsTouristTax = ?, touristTaxRemittedByPlatform = ? WHERE name = ?').run(...FLAGS[mode], name);

for (const [from, to] of [['platform_reversed', 'owner'], ['platform_reversed', 'platform'], ['owner', 'platform_reversed'], ['owner', 'platform']]) {
  test(`d5 — ${from} → ${to}: the journal of the paid stay is byte-identical, its 46710000 line stays on the bucket that booked it`, () => {
    const name = platformIn(from);
    const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
    pay(stay.id, S);
    if (Number(rowOf(stay.id).complementAmount) > 0) pay(stay.id, C);
    const before = JSON.stringify(journal(stay.id));
    const csvBefore = csv();
    switchTo(name, to);
    assert.equal(JSON.stringify(journal(stay.id)), before);
    assert.equal(csv(), csvBefore);
  });
}
