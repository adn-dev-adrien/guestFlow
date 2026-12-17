// specs/platforms/ical-date-change-auto-approval.md rules 7 and 12 — Booking provides the link of a stay (its reservation page
// in the extranet, else the search on its arrival date), and a page identical to the fiche closes « Montants à mettre à jour ».
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { requirePlugins } = require('../../sdk/testing');
if (!requirePlugins(['booking-intake'])) return;

const { buildModel, TABLE_SQL } = require('../intakesModel');
const { createIntakeService } = require('../intakeService');
const { PAGE_6300000001 } = require('./fixtures');
const { shimReadViews } = require('../../../tests/readViewsFixture');

function registered({ hotelIds = { 1: '14407976' } } = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  const captured = [];
  const noop = new Proxy(function noop() {}, { get: () => noop, apply: () => noop });
  const ctx = new Proxy({}, {
    get(_, key) {
      if (key === 'db') return db;
      if (key === 'id') return 'booking-intake';
      if (key === 'migrations') return (list) => list.forEach((m) => m.up(db));
      if (key === 'settings') return { declare: () => {}, get: (k) => (k === 'hotelIds' ? JSON.stringify(hotelIds) : ''), set: () => {} };
      if (key === 'platformLinks') return { provide: (platformKey, resolve, options) => captured.push({ platformKey, resolve, options }) };
      return noop;
    },
  });
  require('../index').register(ctx);
  return { db, provider: captured.find((c) => c.platformKey === 'booking'), intakes: buildModel(db) };
}

test('rule 7: the plugin provides the booking platform, with the words of the push', () => {
  const { provider } = registered();
  assert.ok(provider);
  assert.equal(provider.options.actionLabel, 'Ouvrir la réservation et relancer la saisie');
});

test('rule 7: a fiche that has been read opens its reservation page, with the hotel and the booking number', () => {
  const { provider, intakes } = registered();
  intakes.insert({ resId: '6300000001', hotelId: '14407976', reservationId: 22309, status: 'applied' });
  assert.equal(
    // date-literal-ok: only builds a link
    provider.resolve({ id: 22309, propertyId: 1, startDate: '2026-11-06' }),
    'https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?hotel_id=14407976&res_id=6300000001',
  );
});

test('rule 7: a fiche never read falls back to the extranet search on its arrival date', () => {
  const { provider } = registered();
  assert.equal(
    // date-literal-ok: only builds a link
    provider.resolve({ id: 22309, propertyId: 1, startDate: '2026-11-06' }),
    'https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/search_reservations.html?hotel_id=14407976&date_type=arrival&date_from=2026-11-06&date_to=2026-11-06',
  );
});

test('rule 7: a logement tied to no establishment and never read has no link', () => {
  const { provider } = registered({ hotelIds: {} });
  // date-literal-ok: only builds a link
  assert.equal(provider.resolve({ id: 22309, propertyId: 1, startDate: '2026-11-06' }), null);
});

test('rule 12: a page identical to the fiche answers « Déjà à jour » and tells the core the amounts were checked', () => {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(TABLE_SQL);
  const checked = [];
  const FILLED = {
    // date-literal-ok: the service reads its injected today
    id: 22309, kind: 'reservation', propertyId: 1, clientId: 700, platform: 'Booking', startDate: '2026-11-06', endDate: '2026-11-08',
    firstName: 'Camille', lastName: 'Sierra', email: 'csierra.123456@guest.booking.com', phone: '06 12 34 56 78', adults: 10, children: 0, teens: 0, babies: 0,
    reservationNumber: '6300000001', checkInTime: '20:00', platformGrossAmount: 701.8, platformTouristTaxAmount: 20.02, platformPayoutAmount: 606.44,
    notes: 'Booking, 15/10 :\nEst ce possible d\'avoir 2 lits d\'appoints (nous ne sommes pas certains d\'en avoir besoin)\nDemande de lit d\'appoint: Le client a demandé un lit d\'appoint pour un bébé de adult an.',
  };
  const service = createIntakeService({
    intakes: buildModel(db),
    hotelIds: () => ({ 1: '14407976' }),
    today: () => '2026-10-16', // date-literal-ok: the intake reads this injected today, never the calendar
    now: () => new Date(2026, 9, 15, 15, 52),
    findReservations: () => [{ id: 22309 }],
    getReservation: () => FILLED,
    clientShared: () => false,
    core: {
      updateReservation: () => { throw new Error('nothing to write'); },
      updateClient: () => {},
      suggestBeds: () => ({ singleBeds: 6, doubleBeds: 4 }),
      platformCommission: (f) => Math.round((f.gross - f.payout) * 100) / 100,
      touristTaxMode: () => 'platform',
      platformAmountsChecked: (id) => checked.push(id),
    },
  });
  const result = service.handlePage({ hotelId: '14407976', resId: '6300000001', text: PAGE_6300000001 });
  assert.equal(result.status, 'same');
  assert.deepEqual(checked, [22309]);
});

test('rule 12: a page that differs proposes and checks nothing, until its proposal is applied', () => {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(TABLE_SQL);
  const checked = [];
  const service = createIntakeService({
    intakes: buildModel(db),
    hotelIds: () => ({ 1: '14407976' }),
    today: () => '2026-10-16', // date-literal-ok: the intake reads this injected today, never the calendar
    findReservations: () => [{ id: 22309 }],
    getReservation: () => ({
      // date-literal-ok: the service reads its injected today
      id: 22309, kind: 'reservation', propertyId: 1, platform: 'Booking', startDate: '2026-11-06', endDate: '2026-11-08', firstName: 'Camille', lastName: 'Sierra',
      adults: 10, platformGrossAmount: 500, reservationNumber: '6300000001',
    }),
    clientShared: () => false,
    core: {
      updateReservation: () => ({ status: 200 }), updateClient: () => {}, suggestBeds: () => ({ singleBeds: 1, doubleBeds: 1 }),
      platformCommission: () => 0, touristTaxMode: () => 'platform', platformAmountsChecked: (id) => checked.push(id),
    },
  });
  const proposed = service.handlePage({ hotelId: '14407976', resId: '6300000001', text: PAGE_6300000001 });
  assert.equal(proposed.status, 'proposed');
  assert.deepEqual(checked, []);
  const [intake] = db.prepare("SELECT id FROM booking_intakes WHERE status = 'proposed'").all();
  assert.equal(service.applyProposal(intake.id).status, 'applied');
  assert.deepEqual(checked, [22309], '« Appliquer » accepts the page, amounts included: the entry closes even when they did not change');
});

test('rule 13: « À compléter » still lists only the fiches never filled — a filled fiche whose dates changed is not there', () => {
  const { listPending } = require('../pendingFiches');
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(TABLE_SQL);
  db.exec(`CREATE TABLE properties (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE ical_sources (id INTEGER PRIMARY KEY, platformKey TEXT, isActive INTEGER);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, propertyId INTEGER, kind TEXT, startDate TEXT, endDate TEXT, platform TEXT,
      sourceType TEXT, sourceIcalSourceId INTEGER, platformGrossAmount REAL);
    INSERT INTO properties VALUES (1, 'La Granja');
    INSERT INTO ical_sources VALUES (1, 'booking', 1);
    INSERT INTO reservations VALUES (10, 1, 'reservation', '2026-11-06', '2026-11-09', 'Booking', 'ical', 1, 701.8); -- date-literal-ok: compared with the injected today below
    INSERT INTO reservations VALUES (11, 1, 'reservation', '2026-11-20', '2026-11-22', 'Booking', 'ical', 1, NULL);  -- date-literal-ok: compared with the injected today below
  `);
  const rows = listPending({ db, hotelIds: { 1: '14407976' }, today: '2026-10-16' }); // date-literal-ok: injected today
  assert.deepEqual(rows.map((r) => r.reservationId), [11]);
});
