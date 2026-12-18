// Routage moteur des prestations vendues en cours de séjour.
// See specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.3.
//
// Invariant asserted everywhere below: acompte + solde + complément d'arrivée + complément de fin de
// séjour === total du séjour. Before this spec an extra sold mid-stay grew the total and no bucket.

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

function createDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Tente' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'options', { id: 9, title: 'Petit-déjeuner', priceType: 'per_stay', price: 12 });
  // Carte de planning (le petit-déjeuner réel du Lodge) : facturée à l'occurrence, 8 €/pers/nuit.
  insertRow(db, 'options', { id: 10, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 8, showsPlanningCard: 1, cardRepeat: 'once_per_day' });
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 9), (1, 10)').run();
  return db;
}

// 2 nights × 100 € = 200 € accommodation. Deposit + balance already collected on that 200 €.
const BASE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  depositPaid: true, balancePaid: true, complementPaid: true, complementAmount: 0,
};
const DIRECT = { ...BASE, platform: 'direct', depositAmount: 60, balanceAmount: 140 };
const PLATFORM = { ...BASE, platform: 'airbnb', depositAmount: 0, balanceAmount: 200 };

const collected = (q) => Math.round(
  (q.depositAmount + q.balanceAmount + q.complementAmount + q.endOfStayComplementTotal) * 100,
) / 100;

// specs/sas/mid-stay-notes.md rule 9
test('direct — un petit-déjeuner vendu en cours de séjour part au complément de fin de séjour', () => {
  const q = calculateReservationQuote({
    ...DIRECT, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 1 }],
    arrivalExtrasBaseline: '{}',
  });
  assert.equal(q.totalStayPrice, 212);
  assert.equal(q.depositAmount, 60);
  assert.equal(q.balanceAmount, 140, 'the frozen pre-arrival buckets never move');
  assert.equal(q.complementAmount, 0, 'the arrival complement stays frozen at what was collected');
  assert.equal(q.midStayExtrasTotal, 12);
  assert.equal(q.endOfStayComplementTotal, 12);
  assert.equal(collected(q), 212, 'every euro of the stay is now claimed by a bucket');
});

test('plateforme — même résultat quand l\'extra est routé au complément par défaut', () => {
  const q = calculateReservationQuote({
    ...PLATFORM, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 1 }],
    arrivalExtrasBaseline: '{}',
  });
  assert.equal(q.complementAmount, 0);
  assert.equal(q.midStayExtrasTotal, 12);
  assert.equal(collected(q), 212);
  assert.equal(q.preArrivalAmount, 200, 'the platform is never asked to settle an on-site sale');
});

test('le complément d\'arrivée NON réglé part quand même en fin de séjour (décision Q2)', () => {
  const q = calculateReservationQuote({
    ...PLATFORM, db: createDb(), complementPaid: false,
    selectedOptions: [{ optionId: 9, quantity: 1 }],
    arrivalExtrasBaseline: '{}',
  });
  assert.equal(q.complementAmount, 0, 'it no longer inflates the arrival complement');
  assert.equal(q.endOfStayComplementTotal, 12);
  assert.equal(collected(q), 212);
});

// specs/sas/mid-stay-notes.md rule 12
test('hausse de quantité — seule l\'unité ajoutée bascule', () => {
  const q = calculateReservationQuote({
    ...DIRECT, db: createDb(), depositAmount: 63.6, balanceAmount: 148.4,
    selectedOptions: [{ optionId: 9, quantity: 2 }],
    arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 12 }),
  });
  assert.equal(q.totalStayPrice, 224);
  assert.equal(q.midStayExtrasTotal, 12);
  assert.equal(collected(q), 224);
});

// specs/sas/mid-stay-notes.md rule 5bis
test('séjour non commencé (aucune base) — moteur strictement inchangé', () => {
  const withBaseline = calculateReservationQuote({
    ...DIRECT, db: createDb(), depositPaid: false, balancePaid: false, complementPaid: false,
    selectedOptions: [{ optionId: 9, quantity: 1 }], arrivalExtrasBaseline: null,
  });
  const legacy = calculateReservationQuote({
    ...DIRECT, db: createDb(), depositPaid: false, balancePaid: false, complementPaid: false,
    selectedOptions: [{ optionId: 9, quantity: 1 }],
  });
  assert.equal(withBaseline.midStayExtrasTotal, 0);
  assert.equal(withBaseline.depositAmount, legacy.depositAmount);
  assert.equal(withBaseline.balanceAmount, legacy.balanceAmount);
  assert.equal(withBaseline.complementAmount, legacy.complementAmount);
  assert.equal(withBaseline.preArrivalAmount, legacy.preArrivalAmount);
});

// specs/sas/mid-stay-notes.md rule 11
// specs/sas/mid-stay-notes.md rule 11
test('complément de fin de séjour encaissé — la part vendue est gelée sur les lignes stockées', () => {
  const q = calculateReservationQuote({
    ...DIRECT, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 2 }],
    arrivalExtrasBaseline: '{}',
    endOfStayComplementSettled: true,
    endOfStaySasAmount: 0,
    frozenMidStayLines: [{ label: 'Petit-déjeuner', qty: 1, unitPrice: 12, amount: 12, source: 'midStayExtra', key: 'opt:9' }],
  });
  assert.equal(q.midStayExtrasTotal, 12, 'the collected amount is never re-priced');
  assert.equal(q.endOfStayComplementTotal, 12);
});

test('le complément de fin de séjour du SAS s\'ajoute aux ventes en cours de séjour', () => {
  const q = calculateReservationQuote({
    ...DIRECT, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 1 }],
    arrivalExtrasBaseline: '{}',
    endOfStaySasAmount: 60, // ménage facturé au départ
  });
  assert.equal(q.endOfStayComplementTotal, 72);
  assert.equal(q.sejourNetTotal, 272, 'le total de la fiche intègre tout le complément de fin de séjour');
});

// specs/sas/mid-stay-notes.md rule 19
// specs/sas/mid-stay-notes.md rule 19
test('sejourNetTotal — plateforme avec commission : versement net + compléments perçus sur place', () => {
  const q = calculateReservationQuote({
    ...PLATFORM, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 1 }],
    arrivalExtrasBaseline: '{}', platformCommissionAmount: 20,
  });
  assert.equal(q.platformNetReceivedAmount, 180, '200 pré-arrivée − 20 de commission');
  assert.equal(q.sejourNetTotal, 192, '180 + 12 vendus sur place');
});

// ── Notes en séjour (specs/sas/mid-stay-notes.md §3.3) ───────────────────────────
// L'invariant devient : acompte + solde + complément + RESTE fin de séjour + notes = total du séjour.

const noteOf = (amount, key, label = 'Petit-déjeuner') => ([{
  id: 1, paidDate: '2026-07-11', paidCash: 0, total: amount, lines: [{ label, amount, key }],
}]);

const collectedWithNotes = (q) => Math.round(
  (q.depositAmount + q.balanceAmount + q.complementAmount + q.endOfStayComplementTotal + q.midStaySettledTotal) * 100,
) / 100;

// specs/sas/mid-stay-notes.md rule 16
// specs/sas/mid-stay-notes.md rule 16
test('note réglée — sort du reste à percevoir, jamais des échéances gelées', () => {
  const q = calculateReservationQuote({
    ...DIRECT, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 2 }],
    depositAmount: 63.6, balanceAmount: 148.4,
    arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 12 }),
    midStaySettledNotes: noteOf(12, 'opt:9'),
  });
  assert.equal(q.totalStayPrice, 224);
  assert.equal(q.midStayExtrasTotal, 12, 'ce qui a été vendu en cours de séjour');
  assert.equal(q.midStaySettledTotal, 12, '…et déjà encaissé');
  assert.equal(q.midStayRemainingTotal, 0);
  assert.equal(q.endOfStayComplementTotal, 0, 'plus rien à percevoir au départ');
  assert.equal(q.depositAmount, 63.6, 'les échéances gelées ne récupèrent jamais cet argent');
  assert.equal(q.balanceAmount, 148.4);
  assert.equal(collectedWithNotes(q), 224);
});

test('note partielle — le reste part au complément de fin de séjour', () => {
  const q = calculateReservationQuote({
    ...DIRECT, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 3 }],
    depositAmount: 63.6, balanceAmount: 148.4,
    arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 12 }),
    midStaySettledNotes: noteOf(12, 'opt:9'),
  });
  assert.equal(q.midStayExtrasTotal, 24);
  assert.equal(q.midStaySettledTotal, 12);
  assert.equal(q.endOfStayComplementTotal, 12);
  assert.equal(collectedWithNotes(q), 236);
});

test('note + facturation du SAS de départ cohabitent dans le total du séjour', () => {
  const q = calculateReservationQuote({
    ...DIRECT, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 1 }],
    arrivalExtrasBaseline: '{}', endOfStaySasAmount: 60,
    midStaySettledNotes: noteOf(12, 'opt:9'),
  });
  assert.equal(q.midStaySettledTotal, 12);
  assert.equal(q.endOfStayComplementTotal, 60, 'le ménage du départ, sans la prestation déjà réglée');
  assert.equal(q.sejourNetTotal, 272, '200 pré-arrivée + 60 ménage + 12 encaissés en séjour');
});

test('aucune note — comportement strictement identique (non-régression)', () => {
  const base = { ...DIRECT, db: createDb(), selectedOptions: [{ optionId: 9, quantity: 1 }], arrivalExtrasBaseline: '{}' };
  const withEmpty = calculateReservationQuote({ ...base, midStaySettledNotes: [] });
  const without = calculateReservationQuote(base);
  assert.equal(withEmpty.midStaySettledTotal, 0);
  assert.equal(withEmpty.endOfStayComplementTotal, without.endOfStayComplementTotal);
  assert.equal(withEmpty.sejourNetTotal, without.sejourNetTotal);
});

// Régression prod (16/08/2026) — une hausse du tarif d'une option à carte de planning ne doit PAS
// être facturée aux séjours déjà vendus : le moteur re-tarifait la ligne au prix du jour, l'écart
// dépassait la baseline d'arrivée et ressortait en complément de fin de séjour.
// See specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13bis.
const SOLD_BREAKFASTS = [{ date: '2026-07-10', time: '07:30' }, { date: '2026-07-11', time: '07:30' }];
const soldBreakfastLine = {
  optionId: 10, quantity: 2, unitPrice: 8, billedUnits: 4, priceType: 'per_person_per_night',
  totalPrice: 32, offered: 0,
};

test('hausse du tarif petit-déj — la résa déjà vendue ne génère aucun complément', () => {
  const db = createDb();
  insertRow(db, 'property_option_prices', { propertyId: 1, optionId: 10, price: 10 });
  const q = calculateReservationQuote({
    ...DIRECT, db,
    selectedOptions: [{ optionId: 10, quantity: 1, cardOccurrences: SOLD_BREAKFASTS }],
    lockedOptionLines: [soldBreakfastLine],
    arrivalExtrasBaseline: JSON.stringify({ 'opt:10': 32 }),
  });
  const line = q.optionLines.find((l) => l.optionId === 10);
  assert.equal(line.totalPrice, 32, 'toujours les 32 € vendus, pas 40 €');
  assert.equal(q.midStayExtrasTotal, 0, 'rien n\'a été vendu pendant le séjour');
  assert.equal(q.endOfStayComplementTotal, 0);
  assert.equal(q.totalStayPrice, 232);
  db.close();
});

test('un petit-déj ajouté pendant le séjour reste, lui, un complément de fin de séjour', () => {
  const db = createDb();
  insertRow(db, 'property_option_prices', { propertyId: 1, optionId: 10, price: 10 });
  const q = calculateReservationQuote({
    ...DIRECT, db,
    selectedOptions: [{ optionId: 10, quantity: 1, cardOccurrences: [...SOLD_BREAKFASTS, { date: '2026-07-12', time: '07:30' }] }],
    lockedOptionLines: [soldBreakfastLine],
    arrivalExtrasBaseline: JSON.stringify({ 'opt:10': 32 }),
  });
  assert.equal(q.midStayExtrasTotal, 16, 'la 3e matinée, aux 8 € du séjour');
  assert.equal(q.endOfStayComplementTotal, 16);
});
