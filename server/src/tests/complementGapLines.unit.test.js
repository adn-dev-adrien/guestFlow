/**
 * specs/sas/arrival-complement-gap-lines.md rules 1-5, 8 — the arrival complement's auto-gap, itemised by one pure function.
 * The reference case is the stay 202611001 (Granja, 11 guests for 10 included, 2 nights): a gap of 60,40 € =
 * accommodation 50 € (1 extra guest × 25 € × 2 nights) + Linge de toilette 8 € + tourist tax 2,40 €.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { extraGuestFactsOf, gapBasis, gapParts, itemiseGap } = require('../domains/catalogue/utils/complementGapLines');
const { extraLineKey } = require('../domains/pricing/utils/pricing/storedLines');

const LINEN = { optionId: 3, label: 'Linge de toilette', bucket: 'options', totalPrice: 88, unitPrice: 8, soldeContribTtc: 80, acompteContribTtc: 0 };
const TARIFF = { includedGuests: 10, extraGuestPrice: 25, extraGuestPriceUnit: 'per_night', extraGuestTiers: [] };

function basisOf({ lines = [LINEN], midStayByKey, accommodation, tax, extraGuest, nights = 2 } = {}) {
  return gapBasis({
    lines,
    midStayByKey,
    keyOf: extraLineKey,
    accommodation: accommodation || { currentTtc: 1473, acompteContribTtc: 400, soldeContribTtc: 1023 },
    tax: tax === undefined ? { currentCents: 2160, contribCents: 1920, rateCents: 120 } : tax,
    extraGuest: extraGuest === undefined ? extraGuestFactsOf({ tariff: TARIFF, persons: 11 }) : extraGuest,
    nights,
    hasContribs: true,
  });
}

test('rule 1 — the reference stay: accommodation, linen and tax add up to the 60,40 € gap', () => {
  const lines = itemiseGap({ gapCents: 6040, basis: basisOf() });
  assert.deepEqual(lines.map((l) => [l.kind, l.label, l.detail, l.amount]), [
    ['gapAccommodation', 'Voyageur supplémentaire', '1 × 25 € × 2 nuits', 50],
    ['gapOption', 'Linge de toilette', '1 × 8 €', 8],
    ['gapTax', 'Complément de taxe de séjour', '1,20 € × 1 adulte × 2 nuits', 2.4],
  ]);
  assert.equal(Math.round(lines.reduce((sum, l) => sum + l.amount, 0) * 100), 6040);
});

test('rule 1 — the English detail and labels are shaped by the server too', () => {
  const [accommodation, , tax] = itemiseGap({ gapCents: 6040, basis: basisOf() });
  assert.equal(accommodation.labelEn, 'Additional guest');
  assert.equal(accommodation.detailEn, '1 × 25 € × 2 nights');
  assert.equal(tax.labelEn, 'Tourist tax supplement');
  assert.equal(tax.detailEn, '1.20 € × 1 adult × 2 nights');
});

test('rule 2 — the unexplained rest stays a « Complément d\'arrivée » line, for the rest only', () => {
  const lines = itemiseGap({ gapCents: 6540, basis: basisOf() });
  const rest = lines.find((l) => l.kind === 'remainder');
  assert.equal(rest.label, 'Complément d\'arrivée');
  assert.equal(rest.amount, 5);
  assert.equal(lines.length, 4);
});

test('rule 2 — itemised parts above the gap say nothing: the caller keeps its single line', () => {
  assert.equal(itemiseGap({ gapCents: 5000, basis: basisOf() }), null);
});

test('rule 2 — a rounding of 2 cents either way goes to the largest line', () => {
  const below = itemiseGap({ gapCents: 6038, basis: basisOf() });
  assert.equal(below.find((l) => l.kind === 'gapAccommodation').amount, 49.98);
  assert.equal(below.find((l) => l.kind === 'gapAccommodation').detail, undefined);
  const above = itemiseGap({ gapCents: 6042, basis: basisOf() });
  assert.equal(above.some((l) => l.kind === 'remainder'), false);
  assert.equal(Math.round(above.reduce((sum, l) => sum + l.amount, 0) * 100), 6042);
});

test('rule 1 — nothing captured, no gap, or no part: nothing to say', () => {
  assert.equal(itemiseGap({ gapCents: 0, basis: basisOf() }), null);
  assert.equal(itemiseGap({ gapCents: 6040, basis: null }), null);
  assert.equal(itemiseGap({ gapCents: 6040, basis: { ...basisOf(), hasContribs: false } }), null);
  const nothingRose = basisOf({
    lines: [{ ...LINEN, totalPrice: 80 }], accommodation: { currentTtc: 1423, acompteContribTtc: 400, soldeContribTtc: 1023 }, tax: { currentCents: 1920, contribCents: 1920, rateCents: 120 },
  });
  assert.equal(itemiseGap({ gapCents: 6040, basis: nothingRose }), null);
});

test('rule 1 — an offered line is ignored; a line forced to the complement is not a gap line', () => {
  const lines = [
    LINEN,
    { optionId: 4, label: 'Petit-déjeuner', bucket: 'options', totalPrice: 30, unitPrice: 10, offered: 1 },
    { optionId: 5, label: 'Bois', bucket: 'options', totalPrice: 20, unitPrice: 20, inComplement: 1 },
  ];
  const result = itemiseGap({ gapCents: 6040, basis: basisOf({ lines }) });
  assert.deepEqual(result.map((l) => l.label), ['Voyageur supplémentaire', 'Linge de toilette', 'Complément de taxe de séjour']);
});

test('rule 1 — the part sold during the stay is excluded from the line\'s gap', () => {
  const result = itemiseGap({ gapCents: 5240, basis: basisOf({ midStayByKey: { 'opt:3': 8 } }) });
  assert.deepEqual(result.map((l) => l.kind), ['gapAccommodation', 'gapTax']);
  const parts = gapParts({ lines: [LINEN], midStayByKey: { 'opt:3': 8 }, keyOf: extraLineKey, accommodation: { currentTtc: 1473, acompteContribTtc: 400, soldeContribTtc: 1023 } });
  assert.equal(parts.items.length, 0);
});

test('rule 1 — a line routed to the complement is not counted twice: it is forced, not in the gap lines', () => {
  const forced = { ...LINEN, inComplement: 1, acompteContribTtc: null, soldeContribTtc: null };
  const parts = gapParts({ lines: [forced], keyOf: extraLineKey, accommodation: { currentTtc: 1473, acompteContribTtc: 400, soldeContribTtc: 1023 } });
  assert.deepEqual(parts.items.map((i) => [i.cents, i.forced]), [[8800, true]]);
  const result = itemiseGap({ gapCents: 5240, basis: basisOf({ lines: [forced] }) });
  assert.deepEqual(result.map((l) => l.kind), ['gapAccommodation', 'gapTax']);
});

test('rule 3 — the accommodation gap that is not k extra guests × the unit price × the nights reads « Hébergement »', () => {
  const basis = basisOf({ accommodation: { currentTtc: 1475, acompteContribTtc: 400, soldeContribTtc: 1023 }, lines: [], tax: null });
  const [line] = itemiseGap({ gapCents: 5200, basis });
  assert.equal(line.label, 'Hébergement');
  assert.equal(line.detail, 'écart avec le solde réglé');
  assert.equal(line.amount, 52);
});

test('rule 3 — k cannot exceed the stay\'s extra guests; without a per-night unit price there is no extra-guest reading', () => {
  const twoGuests = basisOf({ accommodation: { currentTtc: 1523, acompteContribTtc: 400, soldeContribTtc: 1023 }, lines: [], tax: null });
  assert.equal(itemiseGap({ gapCents: 10000, basis: twoGuests })[0].label, 'Hébergement');
  const twoOk = basisOf({ accommodation: { currentTtc: 1523, acompteContribTtc: 400, soldeContribTtc: 1023 }, lines: [], tax: null, extraGuest: extraGuestFactsOf({ tariff: TARIFF, persons: 12 }) });
  assert.equal(itemiseGap({ gapCents: 10000, basis: twoOk })[0].detail, '2 × 25 € × 2 nuits');
  assert.equal(extraGuestFactsOf({ tariff: { ...TARIFF, extraGuestPriceUnit: 'per_stay' }, persons: 11 }), null);
  assert.equal(extraGuestFactsOf({ tariff: { ...TARIFF, extraGuestTiers: [{ from: 1, price: 20 }] }, persons: 11 }), null);
  assert.equal(extraGuestFactsOf({ tariff: null, persons: 11 }), null);
  assert.equal(extraGuestFactsOf({ tariff: TARIFF, persons: 10 }), null);
});

test('rule 3 — the unit follows the nights\' own price when they all agree, nothing when they differ', () => {
  const agree = { ...TARIFF, extraGuestPrice: 99, extraGuestNights: { '2026-12-24': { unit: 25 }, '2026-12-25': { unit: 25 } } };
  assert.equal(extraGuestFactsOf({ tariff: agree, persons: 11 }).unitCents, 2500);
  const differ = { ...TARIFF, extraGuestNights: { '2026-12-24': { unit: 25 }, '2026-12-25': { unit: 30 } } };
  assert.equal(extraGuestFactsOf({ tariff: differ, persons: 11 }), null);
});

test('rule 4 — units are shown when the gap divides by the unit price, the amount alone otherwise', () => {
  const twoUnits = itemiseGap({ gapCents: 6840, basis: basisOf({ lines: [{ ...LINEN, totalPrice: 96 }] }) });
  const linen = twoUnits.find((l) => l.kind === 'gapOption');
  assert.deepEqual([linen.detail, linen.qty, linen.unitPrice, linen.amount], ['2 × 8 €', 2, 8, 16]);
  const odd = itemiseGap({ gapCents: 6240, basis: basisOf({ lines: [{ ...LINEN, totalPrice: 90 }] }) });
  const oddLinen = odd.find((l) => l.kind === 'gapOption');
  assert.deepEqual([oddLinen.detail, oddLinen.qty, oddLinen.amount], [undefined, 1, 10]);
  const noUnit = itemiseGap({ gapCents: 6040, basis: basisOf({ lines: [{ ...LINEN, unitPrice: null }] }) });
  assert.equal(noUnit.find((l) => l.kind === 'gapOption').detail, undefined);
});

test('rule 4 — a resource that rose is a gapResource, with the resource\'s bucket', () => {
  const resource = { resourceId: 7, label: 'Bain nordique', bucket: 'resources', totalPrice: 120, unitPrice: 60, soldeContribTtc: 60, acompteContribTtc: 0 };
  const result = itemiseGap({ gapCents: 12040, basis: basisOf({ lines: [LINEN, resource] }) });
  const line = result.find((l) => l.label === 'Bain nordique');
  assert.deepEqual([line.kind, line.bucket, line.detail, line.amount], ['gapResource', 'resources', '1 × 60 €', 60]);
});

test('rule 5 — the tax line shows its arithmetic only when the gap divides by rate × nights', () => {
  const basis = basisOf({ tax: { currentCents: 2200, contribCents: 1920, rateCents: 120 } });
  const tax = itemiseGap({ gapCents: 6080, basis }).find((l) => l.kind === 'gapTax');
  assert.equal(tax.amount, 2.8);
  assert.equal(tax.detail, undefined);
  assert.equal(tax.label, 'Complément de taxe de séjour');
  const two = itemiseGap({ gapCents: 6280, basis: basisOf({ tax: { currentCents: 2400, contribCents: 1920, rateCents: 120 } }) }).find((l) => l.kind === 'gapTax');
  assert.equal(two.detail, '1,20 € × 2 adultes × 2 nuits');
});

test('rule 1 — the tax kept in the plan only: no tax gap without a tax in the plan', () => {
  const result = itemiseGap({ gapCents: 5800, basis: basisOf({ tax: { currentCents: 0, contribCents: 0, rateCents: 120 } }) });
  assert.equal(result.some((l) => l.kind === 'gapTax'), false);
});

test('rule 8 — gapParts is the books\' reading: billed now less the acompte and the solde contributions, per line, accommodation included', () => {
  const parts = gapParts({
    lines: [LINEN, { optionId: 9, label: 'Neuf', bucket: 'options', totalPrice: 15, unitPrice: 15, acompteContribTtc: null, soldeContribTtc: null }],
    keyOf: extraLineKey,
    accommodation: { currentTtc: 1473, acompteContribTtc: 400, soldeContribTtc: 1023 },
  });
  assert.equal(parts.accommodationCents, 5000);
  assert.deepEqual(parts.items.map((i) => [i.key, i.label, i.bucket, i.cents]), [['opt:3', 'Linge de toilette', 'options', 800], ['opt:9', 'Neuf', 'options', 1500]]);
});
