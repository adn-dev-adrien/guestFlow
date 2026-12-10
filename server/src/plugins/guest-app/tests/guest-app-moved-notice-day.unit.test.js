// specs/guest-app/guest-app.md rule 118 (loop December 2, guest-app-stay-b5, c1) — the arrival-hour move notes say the day relatively (« aujourd'hui » / « demain », dated otherwise);
// an order's own notice says only that the delivery moved, its chip carrying the time.
const test = require('node:test');
const assert = require('node:assert/strict');
const labels = require('../orderLabels');

const NOW = new Date('2099-07-07T10:00:00Z'); // 12:00 in Paris

test('rule 118: a delivery moved to today says « à 20 h aujourd’hui », to tomorrow « demain »', () => {
  assert.equal(labels.movedNotice('2099-07-07T18:00:00Z', NOW, 'fr'), 'Livraison décalée à 20 h aujourd’hui');
  assert.equal(labels.movedNotice('2099-07-08T18:00:00Z', NOW, 'fr'), 'Livraison décalée à 20 h demain');
  assert.equal(labels.movedNotice('2099-07-07T18:00:00Z', NOW, 'en'), 'Delivery moved to 20:00 today');
});

test('rule 118: any other day keeps the dated sentence', () => {
  assert.equal(labels.movedNotice('2099-07-09T18:00:00Z', NOW, 'fr'), `Livraison décalée au ${labels.momentLabel('2099-07-09T18:00:00Z', 'fr')}`);
});

test('rule 118: an order card\'s notice says the delivery moved, never the time (the chip carries it)', () => {
  assert.equal(labels.textOf('fr').movedOnly, 'Livraison décalée');
  assert.equal(labels.textOf('en').movedOnly, 'Delivery moved');
});
