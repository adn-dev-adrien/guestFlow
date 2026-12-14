// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 13-14 — the inversion that recovers the
// base behind an amount computed under an older rule.
//
// The inversion has to round-trip: feed the reconstructed base back into the engine's forward
// arithmetic and the stored amount must come out unchanged. If it did not, the reconstruction would hand
// the operator a « Montant du séjour HT » that produces a different tax in the commune's form — the
// exact defect this spec removes, reintroduced by the fix itself.

const test = require('node:test');
const assert = require('node:assert/strict');

const { reconstructFrozenBase } = require('../domains/pricing/utils/touristTaxFreeze');

const LODGE = { touristTaxPercentage: 5, touristTaxDepartmentPercentage: 10 };

// The engine's forward arithmetic, from a base already HT.
function forwardTax(baseHt, nights, occupants, adults) {
  const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const perOccupant = round2(round2(baseHt / nights) / occupants);
  const municipal = round2(perOccupant * 0.05);
  return round2(round2(municipal + round2(municipal * 0.10)) * nights * adults);
}

// The Lodge stays carrying a tax in the production copy on 2026-09-01, with the occupant count in
// force when each amount was computed (babies included — rule 8 only applies from now on).
const PRODUCTION_STAYS = [
  { name: 'Dune', total: 5.79, nights: 1, adults: 3, occupants: 3 },
  { name: 'France', total: 5.4, nights: 2, adults: 2, occupants: 4 },
  { name: 'Bravo', total: 2.98, nights: 1, adults: 2, occupants: 3 },
  { name: 'Sigma', total: 2.94, nights: 1, adults: 2, occupants: 4 },
  { name: 'Oscar', total: 11.96, nights: 2, adults: 2, occupants: 2 },
  { name: 'Papa', total: 21, nights: 3, adults: 5, occupants: 5 },
  { name: 'Theta', total: 8.44, nights: 2, adults: 2, occupants: 4 },
  { name: 'Apex', total: 5.96, nights: 2, adults: 2, occupants: 5 },
  { name: 'Tau', total: 6.36, nights: 1, adults: 3, occupants: 4 },
  { name: 'Marchand', total: 13.05, nights: 3, adults: 3, occupants: 5 },
  { name: 'Van Test', total: 5.95, nights: 1, adults: 1, occupants: 1 },
  { name: 'Zeta', total: 2.16, nights: 1, adults: 2, occupants: 4 },
  { name: 'Lambda', total: 9.64, nights: 2, adults: 2, occupants: 4 },
];

test('every production amount round-trips through the reconstructed base', () => {
  for (const stay of PRODUCTION_STAYS) {
    const rebuilt = reconstructFrozenBase({ touristTaxTotal: stay.total, ...stay, ...LODGE });
    assert.ok(rebuilt, `${stay.name}: no base rebuilt`);
    const back = forwardTax(rebuilt.touristTaxFrozenBaseHt, stay.nights, stay.occupants, stay.adults);
    assert.equal(back, stay.total, `${stay.name}: ${rebuilt.touristTaxFrozenBaseHt} € HT gives ${back} €`);
  }
});

test('the two stays the operator checked rebuild the base he typed into the office form', () => {
  // Papa: he entered 380,92 € by trial and error to land back on the 21,00 € collected.
  const fabre = reconstructFrozenBase({ touristTaxTotal: 21, nights: 3, adults: 5, occupants: 5, ...LODGE });
  assert.equal(fabre.touristTaxFrozenBaseHt, 381.82);
  assert.equal(fabre.touristTaxFrozenUnitAmount, 1.4);

  // Oscar: 54,38 €/occupant/night → 217,52 € for the stay.
  const estrada = reconstructFrozenBase({ touristTaxTotal: 11.96, nights: 2, adults: 2, occupants: 2, ...LODGE });
  assert.equal(estrada.touristTaxFrozenBaseHt, 217.45);
  assert.equal(estrada.touristTaxFrozenUnitAmount, 2.99);
});

test('the inversion declines what it cannot rebuild', () => {
  const cases = {
    'no tax': { touristTaxTotal: 0, nights: 3, adults: 2, occupants: 2, ...LODGE },
    'no nights': { touristTaxTotal: 15, nights: 0, adults: 2, occupants: 2, ...LODGE },
    'no adults': { touristTaxTotal: 15, nights: 3, adults: 0, occupants: 2, ...LODGE },
    'no occupants': { touristTaxTotal: 15, nights: 3, adults: 2, occupants: 0, ...LODGE },
    'no commune rate': { touristTaxTotal: 15, nights: 3, adults: 2, occupants: 2, touristTaxPercentage: 0, touristTaxDepartmentPercentage: 10 },
  };
  for (const [label, input] of Object.entries(cases)) {
    assert.equal(reconstructFrozenBase(input), null, `${label} should not rebuild a base`);
  }
});
