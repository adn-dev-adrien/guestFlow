// specs/reservations/domain-privatization.md rules 8, 8bis (R5-5, R5-6), amended 2026-12-08 by composed-stay-solo-parity rules 10-12 — the event's clock is the
// domain's: its default times (latest check-in, earliest check-out of the included properties) bill no early arrival / late departure; a real early arrival or late
// departure is read property by property against each one's own night (first night for the arrival, the night after the stay for the departure), the line being the
// sum; and the parts never carry such a line into the base of a percentage tourist tax.

const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./saveFixture');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { db } = fx;
  test.before(() => {
    fx.install();
    const option = db.prepare(`INSERT INTO options (title, description, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold, price)
      VALUES (?, '', ?, 1, 'proportional', ?, 0)`);
    const early = option.run('Arrivée anticipée', 'early_check_in', '10:00').lastInsertRowid;
    const late = option.run('Départ tardif', 'late_check_out', '17:00').lastInsertRowid;
    [1, 2].forEach((propertyId) => {
      db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, early);
      db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, late);
    });
  });

  // Estiva (lead, 200 a night) defaults 16:00 / 10:00; Granja (150) 15:00 / 11:00: the event runs 16:00 → 10:00 (rule 12).
  const timedLines = (extra) => {
    const created = devisModel.create(fx.body({ kind: 'devis', ...extra }));
    assert.ok(created.data, JSON.stringify(created));
    return devisModel.findById(created.data.id);
  };
  const autoOf = (full, type) => (full.options || []).find((o) => o.autoOptionType === type);

  test('rule 8: the event default times bill no timed option, whatever the lead property defaults', () => {
    const full = timedLines({});
    assert.equal(full.checkInTime, '16:00');
    assert.equal(full.checkOutTime, '10:00');
    assert.equal(autoOf(full, 'early_check_in'), undefined);
    assert.equal(autoOf(full, 'late_check_out'), undefined);
  });

  test('rules 8bis, 10, 11: an early arrival is read on each property\'s own first night, the line is the sum', () => {
    const full = timedLines({ checkInTime: '13:00' });
    const early = autoOf(full, 'early_check_in');
    // Estiva: 3 h of the 6 h window (16:00 default, 10:00 threshold) of its 200 € night = 100; Granja: 2 h of 5 h (15:00) of its 150 € night = 60.
    assert.equal(early.totalPrice, 160);
  });

  test('rules 8bis, 10, 11: a late departure is read on each property\'s own night after the stay, the line is the sum', () => {
    const full = timedLines({ checkOutTime: '14:00' });
    // Estiva: 4 h of the 7 h window (10:00 default, 17:00 threshold) of its 200 € night = 114.29; Granja: 3 h of 6 h (11:00) of its 150 € night = 75.
    assert.equal(autoOf(full, 'late_check_out').totalPrice, 189.29);
  });

  test('rule 8bis: a timed option never swells the base of a percentage tourist tax', () => {
    db.prepare("UPDATE properties SET touristTaxMode = 'percentage_accommodation', touristTaxPercentage = 5 WHERE id = 1").run();
    try {
      const standard = timedLines({});
      const early = timedLines({ checkInTime: '13:00' });
      const late = timedLines({ checkOutTime: '14:00' });
      assert.ok(autoOf(early, 'early_check_in'));
      assert.equal(early.touristTaxTotal, standard.touristTaxTotal);
      assert.equal(late.touristTaxTotal, standard.touristTaxTotal);
    } finally {
      db.prepare("UPDATE properties SET touristTaxMode = NULL, touristTaxPercentage = 0 WHERE id = 1").run();
    }
  });

  test('rule 8bis: a fiche preview carrying the former lead\'s propertyId prices the late departure from the composer\'s lead, as the save does', async () => {
    const rc = require('../../../domains/reservations/controllers/reservationsController');
    const party = (properties) => ({ adults: 4, children: 0, babies: 0, stayComposition: { plugin: fx.ID, properties, extraBeds: [] } });
    // Estiva (200, the stale propertyId) is blocked only: Granja (150) leads.
    const GRANJA_LEADS = party([{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: true, adults: 4 }]);
    const body = fx.body({ ...GRANJA_LEADS, checkOutTime: '14:00' });
    const res = fx.fakeRes();
    await rc.calculatePrice({ user: { email: 'a@e.test' }, query: {}, body: { ...body, propertyId: 1 } }, res);
    assert.equal(res.body.error, undefined, JSON.stringify(res.body));
    const preview = (res.body.selectedOptions || res.body.optionLines || res.body.options || []).find((o) => o.autoOptionType === 'late_check_out');
    const saved = autoOf(timedLines({ ...GRANJA_LEADS, checkOutTime: '14:00' }), 'late_check_out');
    // 3 h of the 6 h window of Granja's 150 € night.
    assert.equal(saved.totalPrice, 75);
    assert.equal(preview.totalPrice, saved.totalPrice);
  });
}
