// Remboursements dans les agrégats finance + le total de séjour du moteur.
// specs/payments/reservation-refunds.md §3.3 (rules 16–19) : l'argent rendu sort du « total de séjour » et de
// l'« encaissé », mais ne touche JAMAIS le statut de règlement — une résa payée puis partiellement
// remboursée reste soldée.

const test = require('node:test');
const assert = require('node:assert/strict');

const financeModel = require('../domains/finance/models/financeModel');
const refundsModel = require('../domains/finance/models/refundsModel');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, settings, property, client } = require('./testDb');

// Séjour à 480 €, acompte 144 € + solde 336 €, les deux encaissés. Départ le 17/08.
function freshDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Gîte du Pré' });
  client(db, { id: 1, firstName: 'Camille', lastName: 'Durand' });
  db.prepare(`
    INSERT INTO reservations (
      id, propertyId, clientId, startDate, endDate, platform, finalPrice,
      depositAmount, depositPaid, depositPaidDate, balanceAmount, balancePaid, balancePaidDate
    ) VALUES (1, 1, 1, '2026-08-10', '2026-08-17', 'direct', 480, 144, 1, '2026-07-01', 336, 1, '2026-08-10')
  `).run();
  return { db, model: financeModel.buildModel(db), refunds: refundsModel.createModel(db) };
}

const PERIOD = { from: '2026-08-01', to: '2026-08-31' };

const refund = (overrides = {}) => ({
  refundDate: '2026-08-18',
  method: 'transfer',
  reason: 'Départ anticipé',
  totalTtc: 24,
  lines: [{ lineKey: 'opt:7', label: 'Petit-déjeuner', bucket: 'options', quantity: 2, unitPrice: 12, amountTtc: 24, vatRate: 10 }],
  ...overrides,
});

test('rule 18 — un remboursement par virement sort du total de séjour et de l’encaissé', () => {
  const { model, refunds } = freshDb();
  const before = model.getSummary(PERIOD);
  assert.equal(before.revenueTotal, 480);
  assert.equal(before.totalCollected, 480);

  refunds.create(1, refund());
  const after = model.getSummary(PERIOD);
  assert.equal(after.revenueTotal, 456);
  assert.equal(after.totalCollected, 456);
  // Le HT suit le TTC (même ratio élément par élément).
  assert.ok(after.revenueTotalHt < before.revenueTotalHt);
});

test('rule 19 — un remboursement en caisse interne reste hors des agrégats comptables', () => {
  const { model, refunds } = freshDb();
  refunds.create(1, refund({ method: 'internal' }));
  const summary = model.getSummary(PERIOD);
  assert.equal(summary.revenueTotal, 480);
  assert.equal(summary.totalCollected, 480);
});

test('rule 19 — les espèces sont de l’argent comptable, comme le virement', () => {
  const { model, refunds } = freshDb();
  refunds.create(1, refund({ method: 'cash' }));
  assert.equal(model.getSummary(PERIOD).revenueTotal, 456);
});

test('rule 16 — le statut de règlement ignore les remboursements : la résa reste soldée', () => {
  const { model, refunds } = freshDb();
  refunds.create(1, refund());
  const operational = model.getOperational();
  assert.equal(operational.pending.totals.remainingToPay, 0, 'aucun reste à payer ne doit apparaître');
  assert.equal(operational.pending.reservations.length, 0);
  assert.equal(operational.overdue.count, 0);
});

test('le revenu par logement et la projection suivent le même net', () => {
  const { model, refunds } = freshDb();
  refunds.create(1, refund());
  const summary = model.getSummary(PERIOD);
  assert.deepEqual(
    summary.revenueByProperty.map((p) => [p.propertyName, p.revenue]),
    [['Gîte du Pré', 456]],
  );
  assert.equal(model.getProjection({ date: '2026-08-31' }).total, 456);
});

test('le tableau des réservations de la période affiche lui aussi le total net de remboursement', () => {
  const { model, refunds } = freshDb();
  refunds.create(1, refund());
  const summary = model.getSummary(PERIOD);
  assert.equal(summary.revenueTotal, 456);
  assert.equal(summary.reservations[0].totalSejour, 456);
});

// ── Moteur de prix : le « total de séjour » de la fiche ───────────────────────

function quoteDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Gîte' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

const QUOTE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  platform: 'direct', depositAmount: 60, balanceAmount: 140,
  depositPaid: true, balancePaid: true,
};

test('rule 17 — le total de séjour de la fiche est net des remboursements, le reste du devis intact', () => {
  const plain = calculateReservationQuote({ ...QUOTE, db: quoteDb() });
  const refunded = calculateReservationQuote({ ...QUOTE, db: quoteDb(), refundsTotal: 24 });

  assert.equal(plain.refundsTotal, 0);
  assert.equal(refunded.refundsTotal, 24);
  assert.equal(refunded.sejourNetTotal, plain.sejourNetTotal - 24);
  // Aucune autre valeur du devis ne bouge : la vente n'est pas réécrite.
  assert.equal(refunded.finalPrice, plain.finalPrice);
  assert.equal(refunded.depositAmount, plain.depositAmount);
  assert.equal(refunded.balanceAmount, plain.balanceAmount);
  assert.equal(refunded.complementAmount, plain.complementAmount);
  assert.equal(refunded.totalStayPrice, plain.totalStayPrice);
});

// specs/payments/reservation-refunds.md rule 20 — un remboursement est rattaché à la PÉRIODE DE LA
// RÉSERVATION pour les fenêtres finance, pas à sa propre date. Sans quoi rembourser en novembre un
// séjour d'août ferait remonter le chiffre d'août rétroactivement dans un mois déjà clos, et
// creuserait un trou dans un mois où il ne s'est rien passé.
test('rule 20 — un remboursement tardif se déduit du mois du SÉJOUR, pas du sien', () => {
  const { model, refunds } = freshDb();
  refunds.create(1, refund({ refundDate: '2026-11-05' }));

  assert.equal(model.getSummary(PERIOD).revenueTotal, 456, 'août porte la déduction');
  assert.equal(
    model.getSummary({ from: '2026-11-01', to: '2026-11-30' }).revenueTotal,
    0,
    'et novembre, où le séjour n’existe pas, reste vide',
  );
});
