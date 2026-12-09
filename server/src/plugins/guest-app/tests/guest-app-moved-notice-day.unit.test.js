// specs/guest-app/guest-app.md rule 118 (loop December 2, guest-app-stay-b5) — the « Livraison décalée » notice says the day the way the delivery chip does:
// « aujourd'hui » / « demain » when the new time falls then, the dated form for any other day.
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
