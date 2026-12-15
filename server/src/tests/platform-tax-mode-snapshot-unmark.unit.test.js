// specs/tourist-tax/per-platform-tourist-tax-three-way.md rule 9 (round 4 loop 2, 2026-12-10: tourist-tax-e7; completes rule 8) — the tax-mode snapshot belongs to the
// collected money (D-L2-9): undoing the payment mark that stamped it clears it, so an UNPAID stay follows its platform's current mode again (live quote, stored
// figures, report row and « who remits » all agree). A stay still collected, frozen or declared keeps it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, S, C, fiche, put, pay, rowOf, preview, mark, TODAY,
} = require('./touristTaxLoopFixture');
const { refreshDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');

const FLAGS = { platform: [1, 1], platform_reversed: [1, 0], owner: [0, 0] };
let counter = 0;
function platformIn(mode) {
  counter += 1;
  const name = `Unmark${counter}`;
  db.prepare('INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit, countsAsDirect) VALUES (?, ?, ?, 0, 0)').run(name, ...FLAGS[mode]);
  refreshDirectChannels(db);
  return name;
}
const switchTo = (name, mode) => db.prepare('UPDATE platforms SET collectsTouristTax = ?, touristTaxRemittedByPlatform = ? WHERE name = ?').run(...FLAGS[mode], name);

test('e7 — a reversing stay whose solde is marked then unmarked, then switched to a remitting platform: unpaid, it follows the new mode', async () => {
  const name = platformIn('platform_reversed');
  const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  const twin = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S);
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, 'platform_reversed');
  mark(stay.id, { balancePaid: false });
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, null, 'the unmark clears the snapshot');
  assert.equal(rowOf(stay.id).touristTaxSoldAdults, null, 'and the party the solde was paid for');
  switchTo(name, 'platform');
  const quote = await preview(stay);
  assert.equal(quote.touristTaxTotal, (await preview(twin)).touristTaxTotal, 'the live quote = a stay never paid of the same platform');
  assert.equal(quote.touristTaxTotal, 0, 'the remitting platform pays the commune');
});

test('e7 — an owner platform whose complement is marked then unmarked, then switched to « remits »: the stay no longer asks the tax at arrival', async () => {
  const name = platformIn('owner');
  const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  const twin = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, { complementPaid: true, complementPaidDate: TODAY });
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, 'owner');
  mark(stay.id, { complementPaid: false });
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, null);
  switchTo(name, 'platform');
  const quote = await preview(stay);
  const twinQuote = await preview(twin);
  assert.equal(quote.touristTaxTotal, twinQuote.touristTaxTotal);
  assert.equal(quote.complementAmount, twinQuote.complementAmount);
  assert.equal(quote.touristTaxTotal, 0);
});

test('e7 — a stay still collected keeps its snapshot: only the last mark undone clears it', () => {
  const name = platformIn('owner');
  const stay = fiche(NO_ACOMPTE, name, { adults: 2, platformGrossAmount: 650 });
  pay(stay.id, S, C);
  mark(stay.id, { balancePaid: false });
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, 'owner', 'the complement is still collected');
});

test('e7 — a direct stay holds none, before or after', () => {
  const stay = fiche(NO_ACOMPTE, 'direct', { adults: 2 });
  pay(stay.id, S);
  mark(stay.id, { balancePaid: false });
  assert.equal(rowOf(stay.id).touristTaxModeSnapshot, null);
});
