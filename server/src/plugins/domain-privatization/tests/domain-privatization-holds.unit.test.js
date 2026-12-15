// specs/reservations/domain-privatization.md rules 9, 11, 12 (SDK 2.41.0) — a privatization that is a reservation closes every other property of the
// establishment (fiche save, website availability, iCal export and import, calendar) and every hourly resource (outside bookings, other stays) to everybody
// but the event: its own fiche and guest app still see the resources free. A devis, a cancelled or a converted fiche holds nothing (rule 10).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'hourly-resources'])) {
  const db = require('../../../database');
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const coreServices = require('../../sdk/coreServices');
  const { todayIso } = require('../../../shared/localDate');
  const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');
  const reservationsModel = require('../../../domains/reservations/models/reservationsModel');
  const icalModel = require('../../../domains/calendar/models/icalModel');
  const calendarModel = require('../../../domains/calendar/models/calendarModel');
  const icalExportRanges = require('../../../domains/calendar/models/icalExportRangesModel');
  const propertyIcalModel = require('../../../domains/calendar/models/propertyIcalModel');
  const { computeBlockedDates } = require('../../../domains/reservations/utils/blockedDates');
  const { heldOverlaps } = require('../../../domains/reservations/utils/datesTaken');
  const { conflictCheckerFor } = require('../../../domains/payments/utils/paymentEffectDeps');
  const occupancyModel = require('../../hourly-resources/occupancyModel');
  const resourceOtherUses = require('../../../domains/catalogue/models/resourceOtherUsesModel');
  const { globalFetch } = require('../../../tests/icalFetchFixture');
  const plugin = require('../index');

  const ID = 'domain-privatization';
  const inDays = (days) => addDaysToIsoDate(todayIso(), days);
  const [START, END] = [inDays(40), inDays(43)];
  const ESTIVA = 1;
  const GRANJA = 2;
  const LODGE = 3;
  const ymd = (iso) => iso.replace(/-/g, '');

  applyPluginSchema(db, 'hourly-resources');
  applyPluginSchema(db, ID);
  db.prepare("INSERT INTO properties (id, name, maxGuests, cleaningHours) VALUES (1, 'Estiva', 6, 3), (2, 'Granja', 4, 3), (3, 'Lodge', 2, 3)").run();
  const client = Number(db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Claire', 'Dupont')").run().lastInsertRowid);
  const other = Number(db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Paul', 'Martin')").run().lastInsertRowid);
  const BATH = Number(db.prepare("INSERT INTO resources (name, quantity, priceType) VALUES ('Bain nordique', 2, 'per_hour')").run().lastInsertRowid);
  const STOCK = Number(db.prepare("INSERT INTO resources (name, quantity, priceType) VALUES ('Barbecue', 1, 'per_stay')").run().lastInsertRowid);

  function stay({ propertyId, startDate, endDate, kind = 'reservation', checkInTime = '15:00', checkOutTime = '10:00', platform = 'direct', clientId = other }) {
    return Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, kind, checkInTime, checkOutTime, platform)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(propertyId, clientId, startDate, endDate, kind, checkInTime, checkOutTime, platform).lastInsertRowid);
  }

  // The privatization: the fiche sits on Estiva (lead); Granja is occupied, Lodge is blocked only.
  function privatization(overrides = {}) {
    const id = stay({ propertyId: ESTIVA, startDate: START, endDate: END, checkInTime: '16:00', checkOutTime: '10:00', clientId: client, ...overrides });
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(id);
    const row = db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied) VALUES (?, ?, ?)');
    row.run(id, ESTIVA, 1);
    row.run(id, GRANJA, 1);
    row.run(id, LODGE, 0);
    return id;
  }

  const wipe = () => {
    ['ical_import_events', 'ical_sources', 'ical_export_ranges', 'ical_export_tombstones', 'resource_bookings', 'privatization_properties',
      'privatizations', 'reservations'].forEach((table) => db.prepare(`DELETE FROM ${table}`).run());
  };
  const live = () => {
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
  };

  test.beforeEach(live);
  test.afterEach(() => { registry.discard(ID); registry.reset(); wipe(); });

  const model = reservationsModel.create(db);
  const validate = (propertyId, startDate, endDate, checkIn = '15:00', checkOut = '10:00', excludeId = null) => model.validateAvailability(
    propertyId, startDate, endDate, checkIn, checkOut, excludeId, {}, { allowPastDates: true },
  );

  // ---------- rule 9 — the fiche save ----------

  test('rule 9 — another property of the privatization refuses a stay on the event nights, naming the privatization', () => {
    privatization();
    for (const propertyId of [GRANJA, LODGE]) {
      const refusal = validate(propertyId, inDays(41), inDays(42));
      assert.equal(refusal.code, 'DATES_UNAVAILABLE', `property ${propertyId}`);
      assert.match(refusal.error, /la privatisation Claire Dupont/);
    }
    assert.equal(validate(GRANJA, inDays(30), inDays(32)), null, 'before the event');
    assert.equal(validate(GRANJA, inDays(50), inDays(52)), null, 'after the event');
  });

  test('rule 9 — the privatization never refuses itself, and the lead property keeps its own row\'s answer', () => {
    const id = privatization();
    assert.equal(validate(GRANJA, START, END, '16:00', '10:00', id), null);
    assert.match(validate(ESTIVA, inDays(41), inDays(42)).error, /déjà réservé/);
  });

  test('rule 9 — an occupied property keeps its cleaning window on both sides, a blocked-only one needs none', () => {
    privatization();
    assert.match(validate(GRANJA, END, inDays(45), '11:00').error, /ménage/, 'arrival the day it leaves, before 10:00 + 3h');
    assert.equal(validate(GRANJA, END, inDays(45), '14:00'), null);
    assert.equal(validate(LODGE, END, inDays(45), '11:00'), null, 'nobody slept there: no cleaning');
    assert.match(validate(GRANJA, inDays(38), START, '15:00', '15:00').error, /ménage/, 'departure the day it arrives, 15:00 + 3h after 16:00');
    assert.equal(validate(GRANJA, inDays(38), START, '15:00', '10:00'), null);
    assert.equal(validate(LODGE, inDays(38), START, '15:00', '15:00'), null);
  });

  test('rule 10 — a devis, a cancelled or a converted fiche holds nothing', () => {
    for (const kind of ['devis', 'cancelled', 'superseded']) {
      const id = privatization({ kind });
      assert.equal(validate(GRANJA, inDays(41), inDays(42)), null, kind);
      db.prepare('DELETE FROM privatization_properties WHERE reservationId = ?').run(id);
      db.prepare('DELETE FROM privatizations WHERE reservationId = ?').run(id);
      db.prepare('DELETE FROM reservations WHERE id = ?').run(id);
    }
  });

  test('rule 1 — while the plugin is not live its privatizations block nothing', () => {
    privatization();
    registry.configure({ isActive: () => false, allows: () => true });
    assert.equal(validate(GRANJA, inDays(41), inDays(42)), null);
  });

  // ---------- rule 9 — website, GVR, payment links ----------

  test('rule 9 — the website\'s blocked dates (and so the GVR feed) hold every property over the event nights', () => {
    privatization();
    const nights = [START, inDays(41), inDays(42)];
    assert.deepEqual(computeBlockedDates(GRANJA, inDays(30), inDays(60)), nights);
    assert.deepEqual(computeBlockedDates(LODGE, inDays(30), inDays(60)), nights);
    assert.deepEqual(computeBlockedDates(ESTIVA, inDays(30), inDays(60)), nights);
    assert.deepEqual(computeBlockedDates(GRANJA, inDays(50), inDays(60)), []);
  });

  test('rule 9 — a paid link\'s conflict check and the dates-taken marker see the privatization on another property', () => {
    const id = privatization();
    db.prepare('UPDATE reservations SET depositPaid = 1 WHERE id = ?').run(id);
    const taker = stay({ propertyId: GRANJA, startDate: inDays(41), endDate: inDays(42) });
    assert.equal(conflictCheckerFor(db)({ reservationId: taker }), true);
    assert.deepEqual(heldOverlaps(db, { propertyId: GRANJA, startDate: inDays(41), endDate: inDays(42), excludeIds: [taker] }).map((r) => r.id), [id]);
    assert.deepEqual(heldOverlaps(db, { propertyId: GRANJA, startDate: inDays(41), endDate: inDays(42), excludeIds: [taker, id] }), []);
    db.prepare('DELETE FROM reservations WHERE id = ?').run(taker);
  });

  // ---------- rule 9 — iCal export ----------

  const events = (ics) => ics.split('BEGIN:VEVENT').slice(1);

  test('rule 9 — the iCal feed of a blocked-only property publishes the event as busy, with no guest data', () => {
    const id = privatization();
    const feed = icalModel.buildModel(db).exportProperty(LODGE);
    const [event] = events(feed);
    assert.equal(events(feed).length, 1);
    assert.ok(event.includes(`DTSTART;VALUE=DATE:${ymd(START)}`));
    assert.ok(event.includes(`DTEND;VALUE=DATE:${ymd(END)}`));
    assert.ok(event.includes(`UID:reservation-${id}@guestflow.local`));
    assert.ok(!/Dupont|Claire/.test(feed));
    assert.equal(events(icalModel.buildModel(db).exportProperty(GRANJA)).length, 1, 'an occupied property too');
  });

  test('rule 9 — a devis is not exported, and a range that leaves the feed leaves a tombstone', () => {
    const id = privatization();
    const exporter = icalModel.buildModel(db);
    exporter.exportProperty(LODGE);
    db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(id);
    assert.equal(events(exporter.exportProperty(LODGE)).length, 0);
    assert.deepEqual(icalExportRanges.create(db).listActiveTombstones(LODGE).map((t) => [t.startDate, t.endDate]), [[START, END]]);
  });

  // ---------- rules 9, 12 — iCal import ----------

  const AIRBNB = { id: 4, url: 'http://airbnb.test/ical', platformKey: 'airbnb', platformLabel: 'Airbnb', name: 'Airbnb' };
  const BOOKING = { id: 2, url: 'http://booking.test/ical', platformKey: 'booking', platformLabel: 'Booking', name: 'Booking' };
  const ics = (list) => ['BEGIN:VCALENDAR', ...list.flatMap((e) => ['BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${ymd(e.start)}`,
    `DTEND;VALUE=DATE:${ymd(e.end)}`, `SUMMARY:${e.summary || 'Reserved'}`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  const importer = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  const origFetch = global.fetch;
  test.afterEach(() => { global.fetch = origFetch; });

  async function sync(source, list) {
    db.prepare("INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel, isActive) VALUES (?, ?, ?, ?, ?, ?, 1)")
      .run(source.id, LODGE, source.name, source.url, source.platformKey, source.platformLabel);
    global.fetch = async () => ({ ok: true, status: 200, text: async () => ics(list) });
    const result = await importer.syncSourceAndRecord(db.prepare('SELECT * FROM ical_sources WHERE id = ?').get(source.id));
    return { result, rows: db.prepare('SELECT id, startDate, endDate, bookingConflictAt FROM reservations WHERE propertyId = ? ORDER BY id').all(LODGE) };
  }

  for (const source of [AIRBNB, BOOKING]) {
    test(`rule 12 — ${source.name}: a stay sold on the privatized nights is created once and flagged, a free one is not, and the held range itself is never imported`, async () => {
      const id = privatization();
      const { result, rows } = await sync(source, [
        { uid: 'over', start: inDays(41), end: inDays(44) },
        { uid: 'free', start: inDays(50), end: inDays(52) },
      ]);
      assert.equal(result.createdCount, 2);
      assert.equal(rows.length, 2, 'two stays from the feed — no row stands for the privatization');
      assert.ok(!rows.some((r) => r.id === id));
      const flagged = rows.filter((r) => r.bookingConflictAt);
      assert.deepEqual(flagged.map((r) => r.startDate), [inDays(41)]);
      assert.deepEqual(result.conflictReservationIds, flagged.map((r) => r.id));
    });
  }

  test('rule 12 — a feed that repeats the same stay at the next pass updates it, never duplicates it', async () => {
    privatization();
    const list = [{ uid: 'over', start: inDays(41), end: inDays(44) }];
    await sync(AIRBNB, list);
    const again = await importer.syncSourceAndRecord(db.prepare('SELECT * FROM ical_sources WHERE id = ?').get(AIRBNB.id));
    assert.equal(again.createdCount, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations WHERE propertyId = ?').get(LODGE).n, 1);
  });

  // ---------- rule 9 — calendar ----------

  test('rule 9 — the calendar draws one bar per held property, keyed apart, opening the fiche', () => {
    const id = privatization();
    const calendar = calendarModel.create(db);
    const { stays } = calendar.listRange({ from: inDays(35), to: inDays(50) });
    assert.deepEqual(stays.map((s) => [s.propertyId, s.id, s.key || null, Boolean(s.held)]), [
      [ESTIVA, id, null, false], [GRANJA, id, `${id}-${GRANJA}`, true], [LODGE, id, `${id}-${LODGE}`, true],
    ]);
    const keys = stays.map((s) => s.key ?? s.id);
    assert.equal(new Set(keys).size, 3);
    assert.equal(stays.find((s) => s.propertyId === LODGE).label, 'Privatisation Claire Dupont');
    assert.deepEqual(calendar.listRange({ from: inDays(35), to: inDays(50), propertyId: LODGE }).stays.map((s) => s.propertyId), [LODGE]);
    assert.equal(calendar.listRange({ from: inDays(60), to: inDays(70) }).stays.length, 0);
  });

  // ---------- rule 11 — resources ----------

  test('rule 11 — the plugin holds an hourly resource once per unit and per day of the event, from check-in to check-out', () => {
    const id = privatization();
    const holds = coreServices.resourceHolds({ resourceId: BATH, from: inDays(30), to: inDays(60) });
    assert.equal(holds.length, 4 * 2, 'four days × two units');
    assert.deepEqual(holds.filter((h) => h.date === START).map((h) => [h.start, h.end]), [['16:00', '23:59'], ['16:00', '23:59']]);
    assert.deepEqual(holds.filter((h) => h.date === inDays(41)).map((h) => [h.start, h.end])[0], ['00:00', '23:59']);
    assert.deepEqual(holds.filter((h) => h.date === END).map((h) => [h.start, h.end])[0], ['00:00', '10:00']);
    assert.ok(holds.every((h) => h.exemptReservationId === id && h.label === 'Privatisation Claire Dupont'));
    assert.deepEqual(coreServices.resourceHolds({ resourceId: STOCK, from: inDays(30), to: inDays(60) }), [], 'a stock resource has no slots');
    assert.equal(coreServices.resourceHolds({ resourceId: BATH, from: inDays(41), to: inDays(41) }).length, 2);
  });

  test('rule 11 — the bath is taken for the website, outside bookings, gift vouchers and another stay, free for the event', () => {
    const id = privatization();
    const occupancy = occupancyModel.create(db);
    const middle = inDays(41);
    const slot = { resourceId: BATH, date: middle, startTime: '14:00', endTime: '15:00' };
    assert.equal(occupancy.countConflicts(slot), 2, 'site, outside booking, gift voucher: both units taken');
    assert.equal(occupancy.countConflicts({ ...slot, forReservationId: stay({ propertyId: ESTIVA, startDate: inDays(60), endDate: inDays(62) }) }), 2, 'another stay\'s guest app');
    assert.equal(occupancy.countConflicts({ ...slot, forReservationId: id }), 0, 'the event\'s guest app and fiche');
    assert.ok(occupancy.listForStay({ resourceId: BATH, startDate: middle, endDate: middle }).length > 0, 'the offer to the outside reads the hold');
    assert.equal(occupancy.listForStay({ resourceId: BATH, startDate: middle, endDate: middle, forReservationId: id }).length, 0);
    const outside = occupancy.countConflicts({ resourceId: BATH, date: inDays(50), startTime: '14:00', endTime: '15:00' });
    assert.equal(outside, 0, 'after the event');
  });

  test('rule 11 — another stay\'s fiche save sees the slot taken, the event\'s own fiche does not', () => {
    const id = privatization();
    const uses = resourceOtherUses.buildModel(db);
    const query = { resourceId: BATH, date: inDays(41) };
    assert.ok(uses.occupiedOn({ ...query, excludeReservationId: stay({ propertyId: ESTIVA, startDate: inDays(60), endDate: inDays(62) }) }).length > 0);
    assert.deepEqual(uses.occupiedOn({ ...query, excludeReservationId: id }), []);
  });
}
