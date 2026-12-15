// specs/reservations/reservation-save-keeps-pricing.md rule 22 (loop r5 platforms-3) — a paid stay that is not a platform sale (direct, Lodgify, which counts
// as direct) is refused a platform switch that would move its money with a sentence that names no correction path: the statement panel refuses it too.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStay, rowOf, save, mark } = require('./ledgerFixture');
const { setDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');

const PLATFORM_SENTENCE = 'Séjour payé : changer la plateforme ne change pas son prix. Corriger le relevé ou les encaissements.';
const NO_PATH_SENTENCE = 'Séjour payé hors plateforme : sa plateforme ne se change plus depuis la fiche.';

test('rule 22 — a paid Lodgify stay switched to Abritel: 409 whose message names no statement path', async () => {
  setDirectChannels(['Lodgify']);
  try {
    const id = createStay({ platform: 'Lodgify' });
    mark(id, { depositPaid: true });
    const res = await save(id, { platform: 'Abritel' });
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'PLATFORM_CHANGE_MOVES_PAID_MONEY');
    assert.equal(res.body.error, NO_PATH_SENTENCE);
    assert.equal(rowOf(id).platform, 'Lodgify');
  } finally {
    setDirectChannels([]);
  }
});

test('rule 22 — a paid direct stay switched to a platform gets the same sentence', async () => {
  const id = createStay();
  mark(id, { depositPaid: true });
  const res = await save(id, { platform: 'Airbnb' });
  assert.equal(res.body.error, NO_PATH_SENTENCE);
});

test('rule 22 — a paid platform stay keeps the statement sentence', () => {
  const { platformSwitchRefusal } = require('../domains/reservations/utils/savePriceGuards');
  const stored = { platform: 'Booking', depositPaid: 1, depositAmount: 100, balanceAmount: 200, finalPrice: 300, touristTaxTotal: 0 };
  const moved = { finalPrice: 350, depositAmount: 100, balanceAmount: 250, touristTaxTotal: 0 };
  assert.equal(platformSwitchRefusal(stored, moved, 'Airbnb').error, PLATFORM_SENTENCE);
  setDirectChannels(['Lodgify']);
  try {
    assert.equal(platformSwitchRefusal({ ...stored, platform: 'Lodgify' }, moved, 'Airbnb').error, NO_PATH_SENTENCE);
  } finally {
    setDirectChannels([]);
  }
});
