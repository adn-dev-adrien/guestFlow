// specs/reservations/multi-property-stays.md rule 11 — a multi reservation blocks its chosen properties only: the others and every resource stay on sale, a multi
// devis blocks nothing, and its conversion judges the chosen set (a resource booking never refuses it).

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const stayHolds = require('../../../domains/reservations/utils/stayHolds');

  const { db } = fx;
  fx.install();
  db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests, maxBabies, defaultCheckIn, defaultCheckOut) VALUES (3, 'Lodge', 2, 0, '15:00', '10:00')").run();
  db.prepare('INSERT OR IGNORE INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (3, 3, 100, ?)')
    .run(JSON.stringify([{ startDate: fx.inDays(-365), endDate: fx.inDays(730) }]));

  const MULTI = {
    adults: 8, children: 0, babies: 0,
    stayComposition: { plugin: fx.ID, mode: 'multi', properties: [{ propertyId: 1, occupied: true, adults: 5 }, { propertyId: 2, occupied: true, adults: 3 }] },
  };
  const body = (extra = {}) => fx.body({ ...MULTI, ...extra });

  function createReservation(extra = {}) {
    const res = fx.fakeRes();
    reservationsController.create({ body: body(extra), user: { email: 'admin@example.test' }, query: {} }, res);
    return res;
  }

  test('rule 11 — a multi reservation holds its chosen properties other than the lead, never the third property', () => {
    const res = createReservation({ startDate: fx.inDays(30), endDate: fx.inDays(34) });
    assert.ok(res.body && res.body.id, JSON.stringify(res.body));
    const holds = stayHolds.holdsOf({ propertyId: null, from: fx.inDays(30), to: fx.inDays(34) });
    assert.deepEqual(holds.map((h) => h.propertyId), [2], 'Estiva leads (the core already reads the fiche on it); Granja is held; Lodge stays on sale');
    assert.deepEqual(stayHolds.holdsOf({ propertyId: 3, from: fx.inDays(30), to: fx.inDays(34) }), []);
  });

  test('rule 11 — a multi reservation holds no resource', () => {
    const holds = require('../holds').createHolds({ db, model: require('../privatizationModel').createModel(db) });
    db.prepare("INSERT OR IGNORE INTO resources (id, name, quantity, priceType) VALUES (901, 'Bain nordique', 2, 'per_hour')").run();
    assert.deepEqual(holds.resourceHolds({ resourceId: 901, from: fx.inDays(30), to: fx.inDays(34) }), []);
  });

  test('rule 11 — a multi devis blocks nothing', () => {
    const created = devisModel.create(body({ startDate: fx.inDays(50), endDate: fx.inDays(54) }));
    assert.equal(created.status, 201, JSON.stringify(created));
    assert.deepEqual(stayHolds.holdsOf({ propertyId: null, from: fx.inDays(50), to: fx.inDays(54) }), []);
  });

  test('rule 11 — the conversion of a multi devis is refused when a chosen property is taken (409 PRIVATIZATION_CONFLICTS)', () => {
    const created = devisModel.create(body({ startDate: fx.inDays(70), endDate: fx.inDays(74) }));
    db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, kind, checkInTime, checkOutTime, platform)
      VALUES (2, 1, ?, ?, 'reservation', '15:00', '10:00', 'direct')`).run(fx.inDays(71), fx.inDays(73));
    const refusal = require('../../../domains/reservations/utils/staySeams').conversionRefusal(db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.data.id));
    assert.equal(refusal.status, 409);
    assert.equal(refusal.code, 'PRIVATIZATION_CONFLICTS');
    assert.deepEqual(refusal.details.properties.map((p) => p.propertyId), [2]);
    assert.match(refusal.error, /^Séjour impossible/);
  });

  test('rule 11 — a resource booking never refuses a multi conversion, and the third property is no concern of it', () => {
    const created = devisModel.create(body({ startDate: fx.inDays(90), endDate: fx.inDays(94) }));
    db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, kind, checkInTime, checkOutTime, platform)
      VALUES (3, 1, ?, ?, 'reservation', '15:00', '10:00', 'direct')`).run(fx.inDays(91), fx.inDays(93));
    const refusal = require('../../../domains/reservations/utils/staySeams').conversionRefusal(db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.data.id));
    assert.equal(refusal, null);
  });

  test('rule 7 — the availability of each property is judged as for a one-property stay, and without dates every property is free', () => {
    const { createAvailabilityPreview } = require('../availabilityPreview');
    const model = require('../privatizationModel').createModel(db);
    const conversion = require('../conversion').createConversion({ db, model });
    const preview = createAvailabilityPreview({ model, conversion });
    const free = preview.availabilityOf({ startDate: null, endDate: null });
    assert.ok(free.every((entry) => entry.taken === null));
    db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, kind, checkInTime, checkOutTime, platform)
      VALUES (3, 1, ?, ?, 'reservation', '15:00', '10:00', 'direct')`).run(fx.inDays(110), fx.inDays(113));
    const taken = preview.availabilityOf({ startDate: fx.inDays(111), endDate: fx.inDays(112), checkInTime: '15:00', checkOutTime: '10:00' });
    assert.equal(taken.find((entry) => entry.propertyId === 3).taken.startDate, fx.inDays(110));
    assert.equal(taken.find((entry) => entry.propertyId === 1).taken, null);
  });
}
