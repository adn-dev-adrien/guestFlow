/**
 * specs/sas/adjustable-complement-amounts.md §3.2 — le montant annoncé au client l'emporte sur le calcul,
 * y compris sur un complément déjà encaissé, sans jamais rouvrir la porte que
 * specs/sas/frozen-complement-trusts-client.md a fermée (le `complementAmount` CALCULÉ par le navigateur
 * reste ignoré sur un bucket gelé).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

function createDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Lodge' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'options', { id: 9, title: 'Linge de toilette', priceType: 'per_stay', price: 24 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 9 });
  return db;
}

// 2 nuits × 100 € + un linge de toilette à 24 € forcé au complément.
const BASE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0,
  customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  platform: 'direct', depositPaid: true, balancePaid: true,
  depositAmount: 60, balanceAmount: 140,
  selectedOptions: [{ optionId: 9, quantity: 1, inComplement: 1 }],
};

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const quote = (extra) => calculateReservationQuote({ ...BASE, db: createDb(), ...extra });

test('règle 3 — pas d\'ajustement : le complément calculé ne bouge pas', () => {
  const q = quote({});
  assert.equal(q.complementAmount, 24);
  assert.equal(q.complementAmountAuto, 24);
});

// specs/sas/adjustable-complement-amounts.md rule 12
test('règle 13 — l\'ajustement gagne sur les lignes forcées', () => {
  const q = quote({ complementAmountOverride: 20 });
  assert.equal(q.complementAmount, 20);
  assert.equal(q.complementAmountAuto, 24, 'le calcul auto reste exposé pour l\'aide du champ');
});

test('règles 6 + 13 — l\'ajustement gagne AUSSI sur un complément gelé', () => {
  const frozen = quote({ complementPaid: true, complementAmount: 24 });
  assert.equal(frozen.complementAmount, 24);
  const adjusted = quote({ complementPaid: true, complementAmount: 24, complementAmountOverride: 20 });
  assert.equal(adjusted.complementAmount, 20);
});

test('règle 14 — sans ajustement, le montant CALCULÉ envoyé par le client reste ignoré (gelé)', () => {
  // frozen-complement-trusts-client : sur un bucket gelé le moteur reprend le montant STOCKÉ qu'on lui
  // passe. Ici on lui passe le montant stocké 24 : ajouter une ligne ne le gonfle pas.
  const q = quote({ complementPaid: true, complementAmount: 24, selectedOptions: [{ optionId: 9, quantity: 2, inComplement: 1 }] });
  assert.equal(q.complementAmount, 24);
});

test('règle 4 — ajouter une option après l\'ajustement ne déplace pas le complément', () => {
  const q = quote({ complementAmountOverride: 20, selectedOptions: [{ optionId: 9, quantity: 2, inComplement: 1 }] });
  assert.equal(q.complementAmount, 20);
  assert.equal(q.complementAmountAuto, 48);
});

test('un ajustement négatif est ramené à 0 (le validateur le refuse déjà en amont)', () => {
  assert.equal(quote({ complementAmountOverride: -5 }).complementAmount, 0);
});

// specs/sas/adjustable-complement-amounts.md rule 8
test('un ajustement vide / illisible laisse le calcul auto', () => {
  assert.equal(quote({ complementAmountOverride: '' }).complementAmount, 24);
  assert.equal(quote({ complementAmountOverride: null }).complementAmount, 24);
  assert.equal(quote({ complementAmountOverride: 'abc' }).complementAmount, 24);
});

test('règle 15 — le split des trois buckets somme toujours au même total après ajustement', () => {
  const q = quote({ complementAmountOverride: 20, stayStarted: false });
  const s = q.complementSplit;
  assert.equal(Math.round((s.arrival + s.duringStay + s.endOfStay) * 100) / 100, 20);
});

test('specs/defer-arrival-complement-to-checkout §3.3 règle 16 — le marqueur bascule le split avant le séjour', () => {
  const before = quote({ stayStarted: false });
  assert.equal(before.complementSplit.arrival, 24);
  const deferred = quote({ stayStarted: false, complementDeferredToCheckout: true });
  assert.equal(deferred.complementSplit.arrival, 0);
  assert.equal(deferred.complementSplit.endOfStay, 24);
});

// specs/sas/adjustable-complement-amounts.md rule 5 — l'écart est ABSORBÉ : le montant ajusté devient le
// montant du bucket, point. Aucune ligne de compensation n'est créée ailleurs, aucun autre bucket
// n'est touché, et le total du séjour de la fiche reprend la valeur annoncée au client.
test('règle 5 — l’écart est absorbé : le total suit, les autres échéances ne bougent pas', () => {
  const auto = quote({});
  const adjusted = quote({ complementAmountOverride: 14 });

  assert.equal(adjusted.complementAmount, 14);
  assert.equal(
    round2(auto.sejourNetTotal - adjusted.sejourNetTotal), 10,
    'le total du séjour baisse exactement de l’écart consenti',
  );
  assert.equal(adjusted.depositAmount, auto.depositAmount, 'l’acompte est intact');
  assert.equal(adjusted.balanceAmount, auto.balanceAmount, 'le solde aussi');
});
