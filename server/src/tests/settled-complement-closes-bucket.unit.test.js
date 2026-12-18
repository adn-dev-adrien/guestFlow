/**
 * Un complément d'arrivée encaissé est CLOS — specs/sas/mid-stay-extras-to-end-of-stay-complement.md
 * §3.1 rule 3 (élargi le 2026-08-22).
 *
 * Le bug de production qui a motivé la règle : sur une réservation dont le complément d'arrivée était
 * marqué encaissé, ajouter une option de 30 € montait le total du séjour de 30 € **sans qu'aucune
 * échéance ne les réclame**. Le moteur gèle un complément encaissé (il ne peut donc pas l'absorber) et
 * la base de référence des ventes en séjour n'existait que si le séjour avait commencé — entre les
 * deux, l'argent tombait dans un trou.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const {
  create: createReservationsModel,
  __test: { arrivalComplementDetailFromReservation },
} = require('../domains/reservations/models/reservationsModel');
const { testDb, insertRow, settings, property, option, reservation } = require('./testDb');

function pricingDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, name: 'Lodge', depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00',
    touristTaxPerDayPerPerson: 0, touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0,
    touristTaxFixedAmount: 0, basePriceIncludedGuests: 0, extraGuestPrice: 0, depositEnabled: 1,
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100 });
  option(db, { id: 9, title: 'Linge', price: 24 });
  option(db, { id: 12, title: 'Bain nordique', price: 30 });
  for (const optionId of [9, 12]) insertRow(db, 'property_options', { propertyId: 1, optionId });
  return db;
}

// Séjour EN OCTOBRE (non commencé), acompte + solde + complément encaissés, 24 € de linge dans le
// complément. On ajoute ensuite un bain nordique à 30 €.
const BASE = {
  propertyId: 1, startDate: '2026-10-10', endDate: '2026-10-12',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0,
  customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  platform: 'direct', depositPaid: true, balancePaid: true, complementPaid: true,
  depositAmount: 60, balanceAmount: 140, complementAmount: 24,
  selectedOptions: [
    { optionId: 9, quantity: 1, inComplement: 1 },
    { optionId: 12, quantity: 1, inComplement: 1 },
  ],
};
const buckets = (q) => Math.round(
  (q.depositAmount + q.balanceAmount + q.complementAmount + q.endOfStayComplementTotal) * 100,
) / 100;

test('sans base de référence, l\'option vendue sur un complément encaissé part quand même au départ (règle 20, audit 2026-10-27)', () => {
  // Le témoin du bug laissait 30 € que personne ne réclamait : le moteur les envoie désormais au
  // complément de fin de séjour, même quand aucune base n'a été posée.
  const q = calculateReservationQuote({ ...BASE, db: pricingDb() });
  assert.equal(q.complementAmount, 24, 'le complément encaissé reste gelé');
  assert.equal(q.endOfStayComplementTotal, 30);
  assert.equal(q.totalStayPrice, 254);
  assert.equal(buckets(q), 254, 'chaque euro vendu est réclamé par une échéance');
});

test('avec la base figée à l\'encaissement, les 30 € partent au complément de fin de séjour', () => {
  const q = calculateReservationQuote({
    ...BASE, db: pricingDb(), arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 24 }),
  });
  assert.equal(q.complementAmount, 24);
  assert.equal(q.endOfStayComplementTotal, 30);
  assert.deepEqual(q.midStayExtrasLines.map((l) => [l.label, l.amount]), [['Bain nordique', 30]]);
  assert.equal(buckets(q), q.totalStayPrice, 'chaque euro vendu est réclamé par une échéance');
});

// ── la base est-elle posée au bon moment ? (couche modèle) ──────────────────

const { withNow } = require('../shared/localDate');
// Le jour d'arrivée par défaut de `modelDb` à une heure de Paris (+01:00 ou +02:00 selon la saison : 10:00 et 18:00 restent du
// bon côté de 16:00 dans les deux cas).
const ARRIVAL_DAY_AT = (time) => new Date(`2099-10-10T${time}:00+01:00`);

function modelDb({ complementPaid = 0, startDate = '2099-10-10', checkedIn = false, checkInTime = null } = {}) {
  const db = testDb();
  option(db, { id: 9, title: 'Linge', price: 24 });
  reservation(db, { id: 1, startDate, endDate: '2099-10-12', checkInTime, complementPaid, checkInDone: checkedIn ? 1 : 0 });
  insertRow(db, 'reservation_options', { reservationId: 1, optionId: 9, totalPrice: 24 });
  return db;
}

test('séjour à venir, complément NON encaissé → toujours pas de base (comportement inchangé)', () => {
  const model = createReservationsModel(modelDb());
  assert.equal(model.resolveArrivalExtrasBaseline(1), null);
  assert.equal(model.captureArrivalExtrasBaselineIfDue(1), null);
});

test('séjour à venir mais complément ENCAISSÉ → la base existe, le bucket est clos', () => {
  const model = createReservationsModel(modelDb({ complementPaid: 1 }));
  assert.deepEqual(JSON.parse(model.resolveArrivalExtrasBaseline(1)), { 'opt:9': 24 });
  assert.deepEqual(JSON.parse(model.captureArrivalExtrasBaselineIfDue(1)), { 'opt:9': 24 });
});

// specs/pricing/pricing-components.md §3 rules 20, 44 (supersedes arrival-moment-is-the-check-in.md for routing): « started » is the
// check-in time having passed, answered by the stay clock; the arrival mark and the arrival SAS only change the display.
test('séjour commencé par l\'horloge → la base existe, encaissé ou non', () => {
  const model = createReservationsModel(modelDb({ startDate: '2026-08-01', checkedIn: true }));
  assert.deepEqual(JSON.parse(model.resolveArrivalExtrasBaseline(1)), { 'opt:9': 24 });
});

// Le jour de l'arrivée, avant l'heure du check-in : pas de base (l'option ajoutée à la main part au solde). Le moment du geste
// est fixé (`withNow`) : l'horloge du séjour juge à Paris, quel que soit le fuseau du processus ou l'heure du runner
// (specs/tech/server-test-isolation.md rule 6, reading of 2026-11-19).
test('jour d\'arrivée atteint mais heure du check-in pas passée → pas de base', () => {
  const model = createReservationsModel(modelDb({ checkInTime: '16:00' }));
  withNow(ARRIVAL_DAY_AT('10:00'), () => {
    assert.equal(model.resolveArrivalExtrasBaseline(1), null);
    assert.equal(model.captureArrivalExtrasBaselineIfDue(1), null);
  });
  assert.deepEqual(withNow(ARRIVAL_DAY_AT('18:00'), () => JSON.parse(model.resolveArrivalExtrasBaseline(1))), { 'opt:9': 24 },
    'le même jour, l\'heure passée : la base existe');
});

test('la case check-in cochée AVANT l\'heure du check-in ne pose pas la base (E1, règle 20)', () => {
  const model = createReservationsModel(modelDb({ checkedIn: true }));
  assert.equal(model.resolveArrivalExtrasBaseline(1), null);
});

test('SAS d\'arrivée commité sur un séjour commencé → la base existe', () => {
  const db = modelDb({ startDate: '2026-08-01' });
  db.prepare("UPDATE reservations SET arrivalSasDoneAt = '2026-08-01 16:10:00' WHERE id = 1").run();
  assert.deepEqual(JSON.parse(createReservationsModel(db).resolveArrivalExtrasBaseline(1)), { 'opt:9': 24 });
});

// ── le détail du complément d'arrivée ne compte pas deux fois ───────────────
// Une ligne « en complément » dont une part est partie en fin de séjour était listée à son prix
// PLEIN côté arrivée : sur la carte fusionnée elle apparaissait deux fois, et le détail ne sommait
// plus au montant du complément — l'invariant que cette fonction promet (Adrien, 2026-08-22).

const detailed = (over = {}) => ({
  complementAmount: 24, complementPaid: 0,
  touristTaxInComplementAmount: 0,
  arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 24 }),
  endOfStayComplementDetail: null, midStaySettledNotes: null,
  options: [
    { optionId: 9, title: 'Linge', totalPrice: 24, offered: 0, inComplement: 1, quantity: 1, unitPrice: 24 },
    { optionId: 12, title: 'Bain nordique', totalPrice: 30, offered: 0, inComplement: 1, quantity: 1, unitPrice: 30 },
  ],
  resources: [],
  ...over,
});

test('le détail retire la part déjà partie en fin de séjour, et somme au complément', () => {
  const out = arrivalComplementDetailFromReservation(detailed());
  assert.deepEqual(out.detail.map((l) => [l.label, l.amount]), [['Linge', 24]]);
  assert.equal(out.detail.reduce((s, l) => s + l.amount, 0), out.amount);
});

test('sans base de référence, rien ne bouge : les deux lignes restent côté arrivée', () => {
  const out = arrivalComplementDetailFromReservation(detailed({ arrivalExtrasBaseline: null, complementAmount: 54 }));
  assert.deepEqual(out.detail.map((l) => [l.label, l.amount]), [['Linge', 24], ['Bain nordique', 30]]);
  assert.equal(out.detail.reduce((s, l) => s + l.amount, 0), out.amount);
});

test('une part seulement : la ligne est listée à ce qui reste côté arrivée', () => {
  // 30 € vendus, 18 € étaient là à l'arrivée → 12 € sont partis en fin de séjour.
  const out = arrivalComplementDetailFromReservation(detailed({
    arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 24, 'opt:12': 18 }), complementAmount: 42,
  }));
  assert.deepEqual(out.detail.map((l) => [l.label, l.amount]), [['Linge', 24], ['Bain nordique', 18]]);
  assert.equal(out.detail.reduce((s, l) => s + l.amount, 0), out.amount);
});

// ── le bloc fusionné LIVE suit chaque édition ───────────────────────────────
// specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 7bis — le bloc stocké date du dernier
// enregistrement ; pendant l'édition la carte fusionnée doit suivre le moteur (retirer un repas des
// trappeurs laissait la carte à 183,05 € pendant que le résumé affichait déjà 158,05 € — 2026-08-23).

const { buildLiveCheckoutComplement } = require('../domains/reservations/utils/checkoutComplement');

test('le moteur émet le détail live du complément d\'arrivée, part vendue en séjour déduite', () => {
  const q = calculateReservationQuote({
    ...BASE, db: pricingDb(), arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 24 }),
  });
  // Le bain (30 €) est parti en fin de séjour : seule la part arrivée du linge est listée.
  assert.deepEqual(q.complementDetailLines.map((l) => [l.label, l.amount]), [['Linge', 24]]);
  assert.equal(
    Math.round(q.complementDetailLines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100,
    q.complementAmount,
    'le détail live somme au montant résolu',
  );
});

test('buildLiveCheckoutComplement — montants et lignes du devis, drapeaux de la ligne stockée', () => {
  const q = calculateReservationQuote({
    ...BASE, db: pricingDb(), arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 24 }),
  });
  const row = {
    complementPaid: 0, complementPaidCash: 0, complementPaidDate: null,
    complementDeferredToCheckout: 1,
    endOfStayComplementPaid: 0, endOfStayComplementPaidCash: 0, endOfStayComplementPaidDate: null,
    // Ligne stockée périmée (le repas au prix d'avant l'édition) : elle ne doit PAS survivre.
    endOfStayComplementDetail: JSON.stringify([{ label: 'Bain nordique', amount: 99, source: 'midStayExtra', key: 'opt:12' }]),
  };
  const block = buildLiveCheckoutComplement({ row, quote: q });
  assert.equal(block.deferred, true);
  assert.equal(block.amount, Math.round((q.complementAmount + q.endOfStayComplementTotal) * 100) / 100);
  assert.deepEqual(
    block.lines.map((l) => [l.label, l.amount, l.origin]),
    [['Linge', 24, 'arrival'], ['Bain nordique', 30, 'endOfStay']],
    'les lignes viennent du devis, pas du stocké — aucun doublon, aucun montant périmé',
  );
});

test('buildLiveCheckoutComplement — un complément encaissé n\'est pas fusionné, marqueur ou pas', () => {
  const q = calculateReservationQuote({
    ...BASE, db: pricingDb(), arrivalExtrasBaseline: JSON.stringify({ 'opt:9': 24 }),
  });
  const block = buildLiveCheckoutComplement({
    row: {
      complementPaid: 1, complementPaidCash: 0, complementPaidDate: '2026-08-22',
      complementDeferredToCheckout: 1,
      endOfStayComplementPaid: 0, endOfStayComplementPaidCash: 0, endOfStayComplementPaidDate: null,
      endOfStayComplementDetail: null,
    },
    quote: q,
  });
  assert.equal(block.deferred, false);
});
