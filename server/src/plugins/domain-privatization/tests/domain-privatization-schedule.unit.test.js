// specs/reservations/domain-privatization.md rules 20, 25 — one payment schedule for the fiche, from the plugin's settings (30 %, 7 days, 30 days by default)
// rather than from one property; the baby beds placed are the fiche's baby beds, billed as on any reservation.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { stayScheduleSettings } = require('../../../domains/reservations/utils/stayComposers');
  const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
  const { SETTING_KEYS, scheduleSettings } = require('../settings');

  const { db } = fx;
  fx.install();

  const FAR = { startDate: fx.inDays(300), endDate: fx.inDays(302) };
  let shift = 0;
  const range = () => { shift += 10; return { startDate: fx.inDays(300 + shift), endDate: fx.inDays(302 + shift) }; };
  const stored = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

  test('rules 20, 26 — the plugin declares exactly depositPercent 30, depositDueDays 7, balanceDaysBefore 30 and extraBedPricePerPersonNight 35 (and one internal bookkeeping key, never shown)', () => {
    assert.deepEqual(SETTING_KEYS.filter((s) => !s.internal).map((s) => [s.key, s.default]), [['depositPercent', '30'], ['depositDueDays', '7'], ['balanceDaysBefore', '30'], ['extraBedPricePerPersonNight', '35']]);
    assert.deepEqual(scheduleSettings(() => ''), { depositPercent: 30, depositEnabled: 1, depositDueDays: 7, balanceDaysBefore: 30 });
    assert.equal(scheduleSettings((key) => ({ depositPercent: '0' })[key]).depositEnabled, 0, 'no acompte at 0 %');
  });

  test('rule 20 — with the defaults, a privatization devis owes 30 % of the accommodation and its solde 30 days before arrival, whatever its property says', () => {
    db.prepare('UPDATE properties SET depositPercent = 50, balanceDaysBefore = 7').run();
    const dates = range();
    const row = devisModel.findById(devisModel.create(fx.body(dates)).data.id);
    assert.equal(row.depositAmount, 210, '30 % of 400 + 300, the tax riding on the solde');
    assert.equal(row.balanceDueDate, addDaysToIsoDate(dates.startDate, -30));
  });

  test('rule 20 — the plugin\'s settings move the schedule of the devis, of its conversion and of a reservation created directly', () => {
    fx.setSetting('depositPercent', 40);
    fx.setSetting('depositDueDays', 5);
    fx.setSetting('balanceDaysBefore', 20);
    const dates = range();
    const devis = devisModel.findById(devisModel.create(fx.body(dates)).data.id);
    assert.equal(devis.depositAmount, 280);
    assert.equal(devis.balanceDueDate, addDaysToIsoDate(dates.startDate, -20));

    const converted = devisModel.convertToReservation(devis.id);
    assert.equal(converted.ok, true, JSON.stringify(converted));
    const reservation = stored(converted.data.reservationId);
    assert.deepEqual([reservation.depositAmount, reservation.balanceDueDate], [280, addDaysToIsoDate(dates.startDate, -20)]);

    const res = fx.fakeRes();
    const direct = range();
    reservationsController.create({ body: fx.body(direct), user: { email: 'admin@example.test' }, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const created = stored(res.body.id);
    assert.deepEqual([created.depositAmount, created.depositDueDate, created.balanceDueDate], [280, fx.inDays(5), addDaysToIsoDate(direct.startDate, -20)]);
  });

  test('rule 20 — the readers of a stay\'s schedule ask the composer: a composed fiche gets its plugin\'s settings over its property\'s, a plain one its property\'s', () => {
    fx.setSetting('balanceDaysBefore', 20);
    const privatization = devisModel.create(fx.body(range())).data.id;
    const property = { depositPercent: 50, balanceDaysBefore: 7 };
    assert.deepEqual(stayScheduleSettings(db, { id: privatization }, property), { depositPercent: 40, balanceDaysBefore: 20, depositEnabled: 1, depositDueDays: 5 });
    const plain = Number(db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults) VALUES ('reservation', 1, 1, ?, ?, 2)").run(FAR.startDate, FAR.endDate).lastInsertRowid);
    assert.equal(stayScheduleSettings(db, { id: plain }, property), property);
  });

  test('rule 25 — the baby beds placed are the fiche\'s baby beds, billed as on any reservation, past the lead property\'s own cots', () => {
    const babyBed = db.prepare("SELECT id FROM options WHERE autoOptionType = 'baby_bed'").get();
    // The « Lit bébé » stock is the establishment's (rule 30): it holds the two cots placed.
    db.prepare("UPDATE resources SET quantity = 2 WHERE lower(name) = 'lit bébé'").run();
    db.prepare('UPDATE options SET price = 12, priceType = \'per_stay\' WHERE id = ?').run(babyBed.id);
    db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(babyBed.id, babyBed.id);
    const composition = {
      ...fx.FULL.stayComposition,
      properties: [{ propertyId: 1, occupied: true, adults: 5, children: 1, babies: 1 }, { propertyId: 2, occupied: true, adults: 3, children: 1, babies: 1 }],
    };
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ ...range(), babies: 2, stayComposition: composition }), user: { email: 'admin@example.test' }, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(stored(res.body.id).babyBeds, 2, 'one cot placed in each property, whatever the lead one offers');
    const line = db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(res.body.id, babyBed.id);
    assert.ok(line && Number(line.totalPrice) > 0 && Number(line.offered || 0) === 0, 'the supplement is billed on the placed cots');
  });
}
