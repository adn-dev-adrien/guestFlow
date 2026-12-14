// specs/reservations/multi-property-stays.md rule 17 (amended 2026-12-09) — the stay's late departure offered through the page-wide `offeredOptionIds` is saved offered,
// is still offered once the devis is read back, and bills again when the next save no longer sends it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { db } = fx;
  fx.install();

  const optionId = Number(db.prepare("INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold) VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(optionId, optionId);
  db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (1, ?, 0, 0), (2, ?, 0, 0)').run(optionId, optionId);

  const lateOf = (devis) => (devis.options || []).find((o) => Number(o.optionId) === optionId);
  const create = (extra) => devisModel.create(fx.body({ startDate: fx.inDays(120), endDate: fx.inDays(122), checkOutTime: '14:00', ...extra }));

  test('rule 17 — an offered stay-wide late departure is stored offered and read back offered; unsent, it bills again', () => {
    const billed = create({});
    const offered = create({ offeredOptionIds: [optionId] });
    assert.ok(billed.data && offered.data, JSON.stringify([billed, offered]));
    const line = lateOf(devisModel.findById(billed.data.id));
    assert.ok(line && Number(line.totalPrice) > 0 && !line.offered, 'billed when not offered');
    const free = lateOf(devisModel.findById(offered.data.id));
    assert.ok(free && Boolean(free.offered), 'stored offered');
    assert.equal(Number(free.totalPrice), 0);
    assert.ok(devisModel.findById(offered.data.id).finalPrice < devisModel.findById(billed.data.id).finalPrice);
  });
}
