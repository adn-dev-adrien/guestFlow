// specs/reservations/multi-property-stays.md rules 5, 7, 8, 9 — the placement of a multi stay inside its chosen properties, the refusals of a taken or empty
// property, the suggestion without an extra bed, and the bed inventory the strip recaps.

const test = require('node:test');
const assert = require('node:assert/strict');

const placement = require('../placement');
const view = require('../placementView');

const row = (propertyId, name, extra = {}) => ({
  propertyId, name, maxGuests: 4, maxBabies: 1, singleBeds: 2, doubleBeds: 1, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
});
const party = (adults, children = 0, babies = 0) => ({ adults, children, babies });

test('rule 5 — the bed inventory is the full inventory of the chosen properties, used or not, plus the extra beds apart', () => {
  const rows = [row(1, 'Granja', { doubleBeds: 4, singleBeds: 5, maxBabies: 2 }), row(2, 'Estiva', { doubleBeds: 1, singleBeds: 3, maxBabies: 1 }), row(3, 'Lodge', { occupied: false, doubleBeds: 9 })];
  assert.deepEqual(placement.bedInventory({ properties: rows, extraBeds: [{ beds: 2 }] }), { doubleBeds: 5, singleBeds: 8, babyBeds: 3, extraBeds: 2 });
  const { bedInventory, bedRecap } = view.describe({ party: party(2), rows, mode: 'multi' });
  assert.deepEqual(bedInventory, { doubleBeds: 5, singleBeds: 8, babyBeds: 3, extraBeds: 0 });
  assert.equal(bedRecap.text, 'Lits des logements choisis : 5 doubles · 8 simples · 3 lits bébé');
  assert.equal(bedRecap.extraText, null);
});

test('rule 5 — the privatization recap says « occupés » and names the extra beds', () => {
  const rows = [row(1, 'Granja', { doubleBeds: 4, singleBeds: 5, maxBabies: 2 })];
  const { bedRecap } = view.describe({ party: party(2), rows, extraBeds: [{ propertyId: 1, beds: 2, adults: 0, children: 0 }] });
  assert.equal(bedRecap.text, 'Lits des logements occupés : 4 doubles · 5 simples · 2 lits bébé');
  assert.equal(bedRecap.extraText, '2 couchages d’appoint');
});

test('rule 5 — the strip sentence of a multi stay counts the chosen properties', () => {
  const rows = [row(1, 'Granja', { adults: 3 }), row(2, 'Estiva', { adults: 2 })];
  assert.equal(view.describe({ party: party(5), rows, mode: 'multi' }).summary.text, '5 personnes, toutes couchées · 2 logements choisis');
});

test('rule 8 — the placement stays inside the chosen properties, largest first, and nothing sleeps in a property left out', () => {
  const properties = [row(1, 'Granja', { maxGuests: 6 }), row(2, 'Estiva', { maxGuests: 4 }), row(3, 'Lodge', { maxGuests: 2, occupied: false })];
  const placed = placement.propose({ party: party(8), properties, auto: false });
  assert.deepEqual(placed.map((p) => [p.propertyId, p.adults]), [[1, 6], [2, 2], [3, 0]]);
});

test('rule 8 — a chosen property nobody sleeps in is refused: « personne n\'y dort »', () => {
  const rows = [row(1, 'Granja', { adults: 3 }), row(2, 'Aventura Lodge', { adults: 0 })];
  const { refusals } = placement.check({ party: party(3), properties: rows, mode: 'multi' });
  assert.deepEqual(refusals.map((r) => [r.field, r.code, r.message]), [['properties.2', 'EMPTY_PROPERTY', 'Aventura Lodge : personne n’y dort']]);
});

test('rule 7 — none chosen is refused: « Choisir au moins un logement »', () => {
  const { refusals } = placement.check({ party: party(0), properties: [row(1, 'Granja', { occupied: false })], mode: 'multi' });
  assert.deepEqual(refusals.map((r) => [r.code, r.message]), [['NONE_CHOSEN', 'Choisir au moins un logement']]);
});

test('rule 7 — every person must sleep somewhere (the gap of a band is still refused)', () => {
  const { refusals } = placement.check({ party: party(5), properties: [row(1, 'Granja', { adults: 3 })], mode: 'multi' });
  assert.deepEqual(refusals.map((r) => [r.field, r.code]), [['adults', 'UNPLACED']]);
});

test('rule 9 — when people are unplaced the suggestion offers « Ajouter <logement> » for the largest free property, and no extra bed', () => {
  const rows = [row(1, 'Granja', { adults: 4 }), row(2, 'Estiva', { occupied: false, maxGuests: 6 }), row(3, 'Lodge', { occupied: false, maxGuests: 2 })];
  const { suggestion, tiles } = view.describe({ party: party(7), rows, mode: 'multi', extraBedPrice: 35 });
  assert.equal(suggestion.text, 'Il manque 3 couchages.');
  assert.deepEqual(suggestion.actions.map((a) => [a.kind, a.label]), [['openProperty', 'Ajouter Estiva']]);
  assert.deepEqual(tiles.extraBeds, []);
});

test('rule 3 — a tile reads « 8 / 10 personnes · 1 / 2 bébé », its inventory, and « Non choisi » when left out', () => {
  const rows = [row(1, 'Granja', { maxGuests: 10, maxBabies: 2, doubleBeds: 4, singleBeds: 5, adults: 6, children: 2, babies: 1 }), row(2, 'Estiva', { occupied: false })];
  const { tiles } = view.describe({ party: party(6, 2, 1), rows, mode: 'multi' });
  assert.equal(tiles.properties[0].capacityText, '8 / 10 personnes · 1 / 2 bébés');
  assert.equal(tiles.properties[0].inventoryText, '4 doubles · 5 simples · 2 lits bébé');
  assert.equal(tiles.properties[1].capacityText, 'Non choisi');
});

test('rule 7 — a tile carries what takes its property over the dates', () => {
  const rows = [row(1, 'Granja', { adults: 2 })];
  const availability = [{ propertyId: 1, taken: { label: 'Martin', startDate: '2027-05-14', endDate: '2027-05-17' } }]; // date-literal-ok: a date shown or shifted, nothing compares it with today
  const { tiles } = view.describe({ party: party(2), rows, mode: 'multi', availability });
  assert.deepEqual(tiles.properties[0].takenBy, availability[0].taken);
});

test('rule 31 — « Répartir automatiquement » in multi leaves no chosen property empty when the party allows it', () => {
  const properties = [row(1, 'Gite', { maxGuests: 10 }), row(2, 'Aventura', { maxGuests: 5 })];
  const placed = placement.propose({ party: party(7), properties, auto: false, spread: true });
  assert.deepEqual(placed.map((p) => [p.propertyId, p.adults + p.children]), [[1, 6], [2, 1]]);
  const checked = placement.check({ party: party(7), properties: properties.map((p, i) => ({ ...p, ...placed[i] })), mode: 'multi' });
  assert.equal(checked.refusals.some((r) => r.code === 'EMPTY_PROPERTY'), false);
});

test('rule 31 — a child moves when the fullest property holds no adult, and a party smaller than the chosen set still leaves one empty', () => {
  const properties = [row(1, 'Gite', { maxGuests: 10 }), row(2, 'Aventura', { maxGuests: 5 })];
  const kids = placement.propose({ party: party(0, 3), properties, auto: false, spread: true });
  assert.deepEqual(kids.map((p) => [p.adults, p.children]), [[0, 2], [0, 1]]);
  const alone = placement.propose({ party: party(1), properties, auto: false, spread: true });
  assert.deepEqual(alone.map((p) => p.adults + p.children), [1, 0]);
});

test('rule 31 — the property pinned by « Ajuster » neither gives nor takes', () => {
  const properties = [row(1, 'Gite', { maxGuests: 10 }), row(2, 'Aventura', { maxGuests: 5 })];
  const placed = placement.propose({ party: party(4), properties, auto: false, spread: true, override: { propertyId: 2, people: 0 } });
  assert.deepEqual(placed.map((p) => p.adults), [4, 0]);
});

test('rule 8 — without spread (privatization), the placement still fills the largest property first', () => {
  const properties = [row(1, 'Gite', { maxGuests: 10 }), row(2, 'Aventura', { maxGuests: 5 })];
  const placed = placement.propose({ party: party(7), properties, auto: false });
  assert.deepEqual(placed.map((p) => p.adults), [7, 0]);
});
