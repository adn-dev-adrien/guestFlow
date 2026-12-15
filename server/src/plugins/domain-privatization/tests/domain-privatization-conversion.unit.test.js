// specs/reservations/domain-privatization.md rules 10, 10bis, 17 — « Accepté » is refused while a property of the event is taken or an outside resource
// booking falls in its dates (409 PRIVATIZATION_CONFLICTS), the composition follows the fiche to its new id, and a paid link is never taken over a conflict.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'hourly-resources'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
  const { retireLapsedAndWithdrawn, withdrawLinksOverlapping } = require('../../../domains/payments/utils/paymentLinkLifecycle');
  const datesTaken = require('../../../domains/reservations/utils/datesTaken');
  const { datesTakenRefusal } = require('../../../domains/reservations/utils/datesTaken');
  const { payRefusal } = require('../../../domains/payments/utils/publicDevisPaymentLink');
  const { reservationBlocks } = require('../../../domains/settings/utils/pluginReservationBlocks');
  const { createOutsideOffer } = require('../../hourly-resources/outsideOffer');
  const { createConversion } = require('../conversion');
  const { createModel } = require('../privatizationModel');

  const { db } = fx;
  fx.install();
  applyPluginSchema(db, 'hourly-resources');

  const OFFER_ID = 'fake-resource-offer';
  let outside = [];
  const offerContext = fx.createContext(OFFER_ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) });
  offerContext.resourceBookingOffer({
    freeSlots() {}, quote() {}, hold() {}, release() {}, bookOutside() {}, limits() {},
    bookingsIn: ({ from, to }) => outside.filter((b) => b.date >= from && b.date <= to),
  });
  fx.registry.configure({ isActive: (id) => id === fx.ID || id === OFFER_ID, allows: () => true });

  let slot = 0;
  const nextRange = () => { slot += 10; return { startDate: fx.inDays(100 + slot), endDate: fx.inDays(102 + slot) }; };
  const createDevis = (range = nextRange()) => devisModel.create(fx.body(range)).data.id;
  const stayOn = (propertyId, range, kind = 'reservation') => Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, checkInTime, checkOutTime, reservationNumber)
    VALUES (?, ?, 1, ?, ?, 2, 'direct', '16:00', '10:00', ?)`).run(kind, propertyId, range.startDate, range.endDate, `T${Math.random().toString(36).slice(2, 7)}`).lastInsertRowid);

  test('rule 10 — a conflict-free devis converts, and its composition follows it to the reservation\'s new id', () => {
    const id = createDevis();
    const converted = devisModel.convertToReservation(id);
    assert.equal(converted.ok, true, JSON.stringify(converted));
    const reservationId = converted.data.reservationId;
    assert.notEqual(reservationId, id);
    assert.deepEqual(fx.rowsOf('privatization_properties', reservationId).map((r) => [r.propertyId, r.adults, r.price]), [[1, 5, 400], [2, 3, 300]]);
    assert.equal(fx.rowsOf('privatization_property_nights', reservationId).length, 4, 'the frozen nights travel (rule 17)');
    assert.equal(fx.rowsOf('privatization_properties', id).length, 2, 'the converted devis keeps its own');
    assert.equal(reservationBlocks({ id: reservationId })[fx.ID].stayComposition.properties.length, 2);
  });

  test('rule 10 — a property taken by another stay refuses the conversion with the stay that holds it, and nothing is written', () => {
    const range = nextRange();
    const id = createDevis(range);
    const holder = stayOn(2, range);
    const before = db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE kind = 'reservation'").get().n;
    const refused = devisModel.convertToReservation(id);
    assert.equal(refused.status, 409);
    assert.equal(refused.code, 'PRIVATIZATION_CONFLICTS');
    assert.deepEqual(refused.details.properties.map((p) => [p.propertyId, p.propertyName, p.reservationId]), [[2, 'Granja', holder]]);
    assert.deepEqual(refused.details.resourceBookings, []);
    assert.match(refused.error, /1 logement pris/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE kind = 'reservation'").get().n, before);
    assert.equal(db.prepare('SELECT devisStatus FROM reservations WHERE id = ?').get(id).devisStatus, 'draft');
    db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(holder);
    assert.equal(devisModel.convertToReservation(id).ok, true, 'moved away, the devis is accepted');
  });

  test('rule 10 — an outside resource booking in the dates refuses it too, asked of the plugin that owns it', () => {
    const range = nextRange();
    const id = createDevis(range);
    outside = [{ bookingId: 7, resourceId: 3, resourceName: 'Bain nordique', date: range.startDate, start: '18:00', end: '19:00', clientName: 'Marie' }];
    try {
      const refused = devisModel.convertToReservation(id);
      assert.equal(refused.code, 'PRIVATIZATION_CONFLICTS');
      assert.deepEqual(refused.details.resourceBookings.map((b) => [b.bookingId, b.resourceName]), [[7, 'Bain nordique']]);
      assert.match(refused.error, /1 séance extérieure/);
    } finally {
      outside = [];
    }
    assert.equal(devisModel.convertToReservation(id).ok, true);
  });

  test('rule 10 — the paid-link conversion keeps going: the money is already in', () => {
    const range = nextRange();
    const id = createDevis(range);
    stayOn(1, range);
    assert.equal(devisModel.convertToReservation(id, { allowConflict: true }).ok, true);
  });

  test('rule 10 — a reservation put back to a devis takes its composition with it', () => {
    const reservationId = devisModel.convertToReservation(createDevis()).data.reservationId;
    const back = devisModel.convertFromReservation(reservationId);
    assert.equal(back.status, 201, JSON.stringify(back));
    assert.deepEqual(fx.rowsOf('privatization_properties', back.data.id).map((r) => r.propertyId), [1, 2]);
  });

  test('hourly-resources — bookingsIn lists the bookings made outside any stay on the days of the event, and no other', () => {
    const range = nextRange();
    db.prepare("INSERT OR IGNORE INTO resources (id, name, quantity, price, priceType) VALUES (3, 'Bain nordique', 1, 0, 'hourly')").run();
    const add = (date, reservationId, start = '18:00', end = '19:00') => db.prepare("INSERT INTO resource_bookings (resourceId, reservationId, clientName, date, startTime, endTime) VALUES (3, ?, 'Marie', ?, ?, ?)").run(reservationId, date, start, end);
    add(range.startDate, null);
    add(range.endDate, null);
    add(range.startDate, 1, '20:00', '21:00');
    add(fx.inDays(5), null);
    const offer = createOutsideOffer({ db, bookings: {}, occupancy: {}, holds: {}, terms: {}, notify() {} });
    assert.deepEqual(offer.bookingsIn({ from: range.startDate, to: range.endDate }).map((b) => [b.resourceName, b.date, b.start, b.end]), [
      ['Bain nordique', range.startDate, '18:00', '19:00'], ['Bain nordique', range.endDate, '18:00', '19:00'],
    ]);
    assert.deepEqual(offer.bookingsIn({ from: 'x', to: 'y' }), []);
  });

  const openLink = (devisId) => paymentLinksModel.create({
    reservationId: devisId, type: 'deposit', amountCents: 12000, provider: 'qonto', providerLinkId: `pl_priv_${devisId}`,
    url: `https://pay.example.test/${devisId}`, status: 'open', expiresAt: new Date(Date.now() + 30 * 3600 * 1000).toISOString(),
  });

  test('rule 10bis — the link of a privatization devis is withdrawn when a conflict appears, and a payment attempt on its dates is refused', () => {
    const range = nextRange();
    const id = createDevis(range);
    const link = openLink(id);
    assert.equal(datesTakenRefusal(db, id), null, 'free dates: a link can be minted');
    assert.equal(payRefusal(db.prepare('SELECT * FROM reservations WHERE id = ?').get(id)), null);
    const holder = stayOn(2, range);

    assert.equal(datesTakenRefusal(db, id).error, 'DATES_UNAVAILABLE', 'the operator\'s link mint is refused');
    assert.deepEqual(payRefusal(db.prepare('SELECT * FROM reservations WHERE id = ?').get(id)), ['DATES_UNAVAILABLE', 'datesUnavailable'], 'the guest\'s payment too');
    const withdrawn = retireLapsedAndWithdrawn(db, { now: new Date() });
    assert.deepEqual(withdrawn.map((l) => Number(l.id)), [Number(link.id)]);
    assert.equal(withdrawn[0].takenByReservationId, holder);
    assert.equal(db.prepare('SELECT status, cancelReason FROM payment_links WHERE id = ?').get(link.id).cancelReason, 'dates-taken');
  });

  test('rule 10bis — an outside booking alone withdraws the link and leaves no stay to blame', () => {
    const range = nextRange();
    const id = createDevis(range);
    const link = openLink(id);
    outside = [{ bookingId: 9, resourceId: 3, resourceName: 'Bain nordique', date: range.endDate, start: '10:00', end: '11:00', clientName: 'Paul' }];
    try {
      const withdrawn = retireLapsedAndWithdrawn(db, { now: new Date() });
      assert.deepEqual(withdrawn.map((l) => Number(l.id)), [Number(link.id)]);
      assert.equal(withdrawn[0].takenByReservationId, null);
    } finally {
      outside = [];
    }
  });

  test('rule 10bis — a devis of an ordinary stay is not touched by the privatization seam', () => {
    const range = nextRange();
    const ordinary = Number(db.prepare(`INSERT INTO reservations (kind, devisNumber, devisStatus, propertyId, clientId, startDate, endDate, adults, platform)
      VALUES ('devis', ?, 'sent', 1, 1, ?, ?, 2, 'direct')`).run(`D-ORD-${slot}`, range.startDate, range.endDate).lastInsertRowid);
    const link = openLink(ordinary);
    stayOn(2, range);
    assert.equal(datesTakenRefusal(db, ordinary), null);
    assert.deepEqual(retireLapsedAndWithdrawn(db, { now: new Date() }).filter((l) => Number(l.id) === Number(link.id)), []);
  });

  test('rule 10bis — a stay that appears on one property does not make the stays of the other properties examined, only the devis the plugin may refuse', (t) => {
    const range = nextRange();
    const ordinary = stayOn(1, range);
    const link = openLink(ordinary);
    const examined = t.mock.method(datesTaken, 'answeringStay');
    withdrawLinksOverlapping(db, { propertyId: 2, startDate: range.startDate, endDate: range.endDate });
    assert.ok(!examined.mock.calls.some((c) => Number(c.arguments[1]) === ordinary), `reservation ${ordinary} (link ${link.id}) was examined`);
    const devis = createDevis(range);
    openLink(devis);
    withdrawLinksOverlapping(db, { propertyId: 2, startDate: range.startDate, endDate: range.endDate });
    assert.ok(examined.mock.calls.some((c) => Number(c.arguments[1]) === devis), 'a devis the plugin composes is still examined');
  });

  test('rule 10 — a session before the check-in of the arrival day or after the check-out of the departure day does not refuse the conversion', () => {
    const range = nextRange();
    const id = createDevis(range);
    const devis = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
    assert.deepEqual([devis.checkInTime, devis.checkOutTime], ['16:00', '10:00'], 'the latest default check-in, the earliest default check-out (solo-parity rule 12)');
    db.prepare("INSERT OR IGNORE INTO resources (id, name, quantity, price, priceType) VALUES (3, 'Bain nordique', 1, 0, 'hourly')").run();
    const add = (date, start, end) => db.prepare("INSERT INTO resource_bookings (resourceId, reservationId, clientName, date, startTime, endTime) VALUES (3, NULL, 'Marie', ?, ?, ?)").run(date, start, end);
    const real = createOutsideOffer({ db, bookings: {}, occupancy: {}, holds: {}, terms: {}, notify() {} });
    const conversion = createConversion({ db, model: createModel(db), resourceBookings: () => real });
    add(range.startDate, '10:00', '11:00');
    add(range.endDate, '18:00', '19:00');
    assert.equal(conversion.refuse(devis), null, 'the morning of the arrival and the evening of the departure are outside the event');
    add(range.endDate, '09:00', '12:00');
    assert.equal(conversion.refuse(devis).details.resourceBookings.length, 1, 'a session still running at check-out is a conflict');
  });

  // Rule 34 (2026-11-28, loop r5 schedule-r5-3) — the delay the devis-delete refusal compares is the plugin's, the one the engine reads (rule 20).
  test('rule 34 — deleting a converted privatization devis judges its single-payment promise with the plugin delay, not the lead property\'s', () => {
    db.prepare('UPDATE properties SET balanceDaysBefore = 30').run();
    fx.setSetting('balanceDaysBefore', 30);
    const devisId = createDevis({ startDate: fx.inDays(70), endDate: fx.inDays(72) });
    const devis = db.prepare('SELECT validUntil, depositAmount FROM reservations WHERE id = ?').get(devisId);
    assert.ok(devis.depositAmount > 0, 'made with an acompte: the solde (arrival − 30) falls after its validity date');
    // The operator then lengthens the plugin delay: the solde now falls inside the validity, the engine reads the one-payment promise.
    fx.setSetting('balanceDaysBefore', 60);
    const converted = devisModel.convertToReservation(devisId);
    assert.ok(converted.ok, JSON.stringify(converted));
    const stay = db.prepare('SELECT depositAmount, balanceDueDate FROM reservations WHERE id = ?').get(converted.data.reservationId);
    assert.equal(stay.balanceDueDate, devis.validUntil, 'the engine reads the single payment promise');
    const refused = devisModel.remove(devisId);
    assert.equal(refused.status, 409, JSON.stringify(refused));
    assert.equal(refused.code, 'DEVIS_HOLDS_PROMISE');
    fx.setSetting('balanceDaysBefore', 30);
  });
}
