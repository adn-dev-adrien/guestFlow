// specs/tourist-tax/platform-added-guests-tourist-tax.md rules 7, 3 and 30 (round 3, finance loop 2, 2026-12-10, tourist-tax-d3 + d6) — a
// reversing platform sold 2 adults, 2 children are added, the arrival complement is collected BEFORE the payout (the normal order):
// only the ADDED tax is pinned once the complement is paid (rule 7), the rest of the tax stays the live party's. So the quote, the fiche
// and the stored row say the same figure, and an unrelated save never decides what is declared. The platform's own part (struck amount,
// estimate) is the tax of the party the platform SOLD, collected or not.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PLATFORM, PCT, NO_ACOMPTE, C, fiche, put, pay, rowOf, preview, ficheOf, reportOf, r2 } = require('./touristTaxLoopFixture');

async function afterComplement(propertyId, platform, change) {
  const stay = fiche(propertyId, platform, { adults: 2, platformGrossAmount: 650 });
  await put(stay, change);
  const before = rowOf(stay.id);
  const quoteBefore = await preview(stay);
  pay(stay.id, C);
  return { stay, before, quoteBefore };
}

test('d3 — reversing, percentage, +2 children, complement collected first: preview == stored == fiche, a free line keeps it', async () => {
  const { stay, before } = await afterComplement(PCT, PLATFORM.reversed, { children: 2 });
  assert.equal(before.touristTaxTotal, 16.24);
  const quote = await preview(stay);
  assert.equal(quote.touristTaxTotal, 16.24, 'the live quote is no longer the sold party\'s tax');
  assert.equal(quote.balanceAmount, 666.24);
  assert.equal(ficheOf(stay.id).touristTaxTotal, 16.24);
  await put(stay, { customOptions: [{ customKey: 'Libre', description: 'Libre', amount: 10, offered: false, inComplement: 0 }] });
  assert.equal(rowOf(stay.id).touristTaxTotal, 16.24, 'a save that re-prices does not decide what is declared');
});

test('d3 — +1 adult +1 child: 24,36 stays 24,36 through the complement mark and a re-pricing save', async () => {
  const { stay } = await afterComplement(PCT, PLATFORM.reversed, { adults: 3, children: 1 });
  assert.equal((await preview(stay)).touristTaxTotal, 24.36);
  await put(stay, { customOptions: [{ customKey: 'Libre', description: 'Libre', amount: 10, offered: false, inComplement: 0 }] });
  assert.equal(rowOf(stay.id).touristTaxTotal, 24.36);
});

test('d3 — per person +2 adults is unaffected: 9,60 everywhere', async () => {
  const { stay } = await afterComplement(NO_ACOMPTE, PLATFORM.reversed, { adults: 4 });
  assert.equal((await preview(stay)).touristTaxTotal, 9.6);
  await put(stay, { customOptions: [{ customKey: 'Libre', description: 'Libre', amount: 10, offered: false, inComplement: 0 }] });
  assert.equal(rowOf(stay.id).touristTaxTotal, 9.6);
});

test('d6 — remitting platform, percentage, +2 children: the platform\'s estimate is the SOLD party\'s tax before and after the complement', async () => {
  const { stay, quoteBefore } = await afterComplement(PCT, PLATFORM.remitted, { children: 2 });
  assert.equal(quoteBefore.touristTaxPlatformEstimate, 32.52, 'before the complement');
  const quote = await preview(stay);
  assert.equal(quote.touristTaxPlatformEstimate, 32.52, 'after the complement: unchanged');
  assert.equal(r2(quote.touristTaxPlatformAmount), 32.52);
  assert.equal(reportOf(stay.id).platform, 32.52, 'the report\'s platform row and the CSV column read the same figure');
});
