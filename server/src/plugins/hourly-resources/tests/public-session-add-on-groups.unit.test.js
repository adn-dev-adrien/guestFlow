// specs/site/site-outside-resource-booking.md rule 46 (§3.L) — `resources()` answers, beside `addOns`, each entry's category and alwaysVisible and `addOnGroups` in the operator's order.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const sdk = require('../../sdk');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const suggested = sdk.coreModule('suggestedArticles');
const bath = fx.newResource({ hourlyEveningStart: '20:00' });
const wine = fx.newOption({ title: 'Vin', category: 'Boissons' });
const board = fx.newOption({ title: 'Planche', category: 'Restauration' });
const juice = fx.newOption({ title: 'Jus', category: ' Boissons ', alwaysVisible: 1 });
const candle = fx.newOption({ title: 'Bougie' });
fx.publishTerms();

const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders: createSessionOrdersModel(fx.db, { now: () => fx.NOW }),
  terms: fx.ctx.terms,
  payments: {},
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: (resourceId) => suggested.resolve({ context: { kind: 'resource', id: resourceId }, customerContext: 'external' }),
  notify() {},
  sendTemplate: async () => {},
  address: () => '',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});
const entry = () => service.resources().find((r) => r.id === bath);

test('rule 46 — every add-on carries its trimmed category and alwaysVisible; addOnGroups lists the ungrouped first, then each category where its first article sits', () => {
  assert.equal(suggested.save('resource', bath, [`option:${wine}`, `option:${candle}`, `option:${board}`, `option:${juice}`]).status, 200);
  const { addOns, addOnGroups } = entry();
  assert.deepEqual(addOns.map((a) => [a.label, a.category, a.alwaysVisible]), [['Vin', 'Boissons', false], ['Bougie', '', false], ['Planche', 'Restauration', false], ['Jus', 'Boissons', false]]);
  assert.deepEqual(addOnGroups, [
    { category: '', articleRefs: [`option:${candle}`] },
    { category: 'Boissons', articleRefs: [`option:${wine}`, `option:${juice}`] },
    { category: 'Restauration', articleRefs: [`option:${board}`] },
  ]);
});

test('rule 46 — a reordered list reorders the groups; an empty list answers no group', () => {
  suggested.save('resource', bath, [`option:${board}`, `option:${wine}`]);
  assert.deepEqual(entry().addOnGroups.map((g) => g.category), ['Restauration', 'Boissons']);
  suggested.save('resource', bath, []);
  assert.deepEqual(entry().addOnGroups, []);
});
