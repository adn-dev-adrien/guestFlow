// specs/guest-app/guest-app-arrival-time.md rule 9, specs/reservations/domain-privatization.md rules 8, 21 — the windows of the guest app and of the gate start from the event's
// earliest default check-in on a composed stay (the whole domain for a privatization, the chosen properties for a multi stay); the plugin off leaves the lead's.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./composedStayFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');
const stayComposers = require('../../../domains/reservations/utils/stayComposers');

if (requirePlugins(['domain-privatization', 'guest-app', 'gate-access'])) {
  const createStaysModel = require('../../guest-app/models/staysModel');
  const createGateKeysModel = require('../../gate-access/keysModel');
  const { GRANJA, AVENTURA } = fx;
  const THIRD = 3;

  function stayOf(db, mode, chosen) {
    db.prepare("UPDATE properties SET defaultCheckIn = '16:00' WHERE id = ?").run(GRANJA);
    db.prepare("UPDATE properties SET defaultCheckIn = '14:00' WHERE id = ?").run(AVENTURA);
    db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests, defaultCheckIn) VALUES (?, 'Tente', 4, '13:00')").run(THIRD);
    ['reservations.reservationNumber TEXT', 'reservations.platform TEXT', 'clients.emailLanguage TEXT'].forEach((column) => fx.addColumn(db, ...column.split('.').flatMap((part, i) => (i ? part.split(' ') : [part]))));
    db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName) VALUES (1, 'Claire', 'Morel')").run();
    const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, checkInTime, checkOutTime, kind, adults, finalPrice)
      VALUES (?, 1, ?, ?, '16:00', '10:00', 'reservation', 4, 100)`).run(GRANJA, fx.D0, fx.D3).lastInsertRowid);
    db.prepare('INSERT INTO privatizations (reservationId, mode) VALUES (?, ?)').run(id, mode);
    chosen.forEach((propertyId) => db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies) VALUES (?, ?, 1, 2, 0, 0)').run(id, propertyId));
    return id;
  }

  test('a composed stay reads the latest default check-in of its included properties (composed-stay-solo-parity rule 12)', () => {
    const db = fx.seed();
    fx.register(db);
    try {
      const estate = stayOf(db, 'privatization', [GRANJA, AVENTURA]);
      const multi = stayOf(db, 'multi', [GRANJA]);
      assert.equal(stayComposers.defaultCheckInOfStay(db, estate), '16:00', 'the latest default check-in of the included properties (rule 12): the third property is not stored');
      assert.equal(stayComposers.defaultCheckInOfStay(db, multi), '16:00', 'only the chosen property');
      const stays = createStaysModel(db);
      assert.equal(stays.byId(estate).defaultCheckIn, '16:00');
      assert.equal(stays.byId(multi).defaultCheckIn, '16:00');
      const plain = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, checkInTime, checkOutTime, kind, adults, finalPrice)
        VALUES (?, 1, ?, ?, '16:00', '10:00', 'reservation', 2, 100)`).run(AVENTURA, fx.D0, fx.D3).lastInsertRowid);
      assert.equal(stays.byId(plain).defaultCheckIn, '14:00', 'a plain stay keeps its lodging\'s');
      applyPluginSchema(db, 'gate-access');
      const gate = createGateKeysModel(db);
      assert.equal(gate.stayFor(estate).defaultCheckIn, '16:00');
      assert.equal(gate.activeStaysAround(fx.D0, fx.D3).find((row) => row.id === estate).defaultCheckIn, '16:00');
    } finally {
      fx.unregister();
    }
  });

  test('the plugin off: the lead lodging\'s own default check-in', () => {
    const db = fx.seed();
    fx.register(db);
    const estate = stayOf(db, 'privatization', [GRANJA, AVENTURA]);
    fx.unregister();
    assert.equal(stayComposers.defaultCheckInOfStay(db, estate), null);
    assert.equal(createStaysModel(db).byId(estate).defaultCheckIn, '16:00');
  });
}
