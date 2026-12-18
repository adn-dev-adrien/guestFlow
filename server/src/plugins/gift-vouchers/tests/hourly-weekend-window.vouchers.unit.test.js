// specs/resources/hourly-weekend-window.md rules 6, 7, 9, 10, 12 — a booking and a voucher sold under a weekend window keep it when the owner changes the window; a new one and a moved one take the
// window in force; the hints a campaign shows are written from the window, in French and in English; the vouchers migration gives every sold bath voucher the window the bath had by code.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const sdk = require('../../sdk');
const { legacyWindow } = require('../../hourly-resources/weekendWindow');
const { memorySettings } = require('..');
const fx = require('./campaignFixtures');
const useFx = require('./useFixture');
const { testDb, insertRow } = require('../../../tests/testDb');

const BATH_WINDOW = {
  startDay: 5, startTime: '17:00', endDay: 0, endTime: '24:00', holidays: true,
};

test('rules 6, 7, 9 — a booking and a voucher sold under the legacy window keep it when the window changes; a new one, and a moved one, take the new', async () => {
  const ids = fx.seedCatalogue();
  const offer = useFx.bookingOffer();
  const links = useFx.paymentLinks();
  const { api, db } = fx.openShop({ resources: () => offer.offer, payments: links.payments, settingsStore: () => memorySettings() });
  // Week 50 / 70, weekend 70 / 90; the bath's evening switch is 19:00, its legacy window Friday 19:00 → Sunday.
  db.prepare('UPDATE resources SET hourlyExternalWeekendDayRate = 70, hourlyExternalWeekendEveningRate = 90, hourlyExternalWeekendNextDayRate = 60, hourlyExternalWeekendNextEveningRate = 80 WHERE id = ?').run(ids.bath);
  const checked = require('../campaignRules').validateCampaign(fx.bathCampaign(ids, {
    slug: 'jour', name: 'jour', composition: { resourceId: ids.bath, band: 'day', minutes: 60, options: [] }, addOns: [], periods: ['week', 'weekend'],
  }), fx.rulesContext(api));
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  api.campaigns.insert(checked.value);
  const sell = (period) => {
    const out = api.offerService.issueDirect({
      request: { slug: 'jour', period },
      parties: {
        recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: 'p@example.test', language: 'fr',
      },
      outcome: 'paid',
      paymentMethod: 'cash',
      actor: 'user:7',
    });
    assert.equal(out.ok, true, JSON.stringify(out));
    return { id: out.voucherId, code: sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value };
  };
  const frozen = (voucher) => JSON.parse(db.prepare('SELECT contents FROM gift_vouchers WHERE id = ?').get(voucher.id).contents).resource.weekendWindow;
  const visitor = { ip: '10.0.0.9' };
  const slotsOf = (voucher, date) => Object.fromEntries(api.useService.slots({ code: voucher.code, from: date, to: date, extraMinutes: 0, visitor }).data.days.flatMap((d) => d.slots).map((s) => [s.start, s]));

  const BOOKED_FRIDAY = '2026-11-20'; // date-literal-ok: the suite runs on its own clock; a Friday
  const OTHER_FRIDAY = '2026-11-27'; // date-literal-ok: a Friday
  const sold = sell('week');
  assert.deepEqual(frozen(sold), legacyWindow('19:00'), 'rule 9 — the voucher carries the window it was sold with');
  const booking = offer.bookings.createBooking({
    resourceId: ids.bath, date: BOOKED_FRIDAY, startTime: '18:00', endTime: '19:00', clientId: ids.client,
  });
  assert.equal(booking.totalPrice, 50, 'Friday 18:00 under the legacy window is week');
  assert.deepEqual(JSON.parse(db.prepare('SELECT weekendWindow FROM resource_bookings WHERE id = ?').get(booking.id).weekendWindow), legacyWindow('19:00'), 'rule 6 — written when the booking is made');

  // The owner moves the bath's weekend to Friday 17:00.
  db.prepare('UPDATE resources SET hourlyWeekendWindow = ? WHERE id = ?').run(JSON.stringify({ ...BATH_WINDOW, startTime: '17:00' }), ids.bath);

  const preview = (over) => offer.bookings.priceBooking({
    resourceId: ids.bath, date: BOOKED_FRIDAY, startTime: '18:00', endTime: '19:00', ...over,
  });
  assert.equal(preview({ bookingId: booking.id }).total, 50, 'rule 6 — the booking is priced again with the window it carries');
  assert.equal(preview({ date: OTHER_FRIDAY }).total, 70, 'a new booking on another Friday at the same hour takes the window in force');
  assert.equal(offer.bookings.update(booking.id, { notes: 'une note' }).totalPrice, 50, 'a save that does not move it never rewrites its window');
  assert.deepEqual(JSON.parse(db.prepare('SELECT weekendWindow FROM resource_bookings WHERE id = ?').get(booking.id).weekendWindow), legacyWindow('19:00'));
  assert.equal(offer.bookings.priceBooking({ resourceId: ids.bath, bookingId: booking.id, date: BOOKED_FRIDAY, startTime: '18:00', endTime: '19:00' }, { fresh: true }).total, 50,
    'rule 6 — the fiche\'s and the SAS\'s « worth now » read (the visit document\'s session line) keeps the window too');

  // Rule 6 — a new end re-prices the booking but keeps its window: only a new date or start replaces it.
  const SECOND_FRIDAY = '2026-11-13'; // date-literal-ok: a Friday
  const second = offer.bookings.createBooking({ resourceId: ids.bath, date: SECOND_FRIDAY, startTime: '17:30', endTime: '18:30', clientId: ids.client });
  db.prepare('UPDATE resource_bookings SET weekendWindow = ? WHERE id = ?').run(JSON.stringify(legacyWindow('19:00')), second.id);
  const extendedPreview = preview({ bookingId: second.id, date: SECOND_FRIDAY, startTime: '17:30', endTime: '19:00' }).total;
  const extended = offer.bookings.update(second.id, { endTime: '19:00' });
  assert.equal(extended.totalPrice, extendedPreview, 'the preview and the save agree');
  assert.equal(extended.totalPrice, offer.bookings.priceBooking({ resourceId: ids.bath, date: '2026-11-19', startTime: '17:30', endTime: '19:00' }).total, // date-literal-ok: a Thursday
    'extended, it is still priced as a week session under the window it was sold with');
  assert.deepEqual(JSON.parse(db.prepare('SELECT weekendWindow FROM resource_bookings WHERE id = ?').get(second.id).weekendWindow), legacyWindow('19:00'));

  const slotAt = (voucher, date) => slotsOf(voucher, date)['18:00'];
  assert.deepEqual([slotAt(sold, OTHER_FRIDAY).tag, slotAt(sold, OTHER_FRIDAY).supplementCents], ['in', 0], 'rule 9 — a week voucher sold before the change books Friday 18:00 with no weekend supplement');
  const fresh = sell('week');
  assert.deepEqual(frozen(fresh), { ...BATH_WINDOW }, 'a voucher sold after the change freezes the new window');
  assert.deepEqual([slotAt(fresh, OTHER_FRIDAY).tag, slotAt(fresh, OTHER_FRIDAY).supplementCents], ['supplement', 2000], 'a new week voucher owes the weekend supplement from Friday 17:00');

  const confirmed = await api.useService.confirm({
    code: sold.code, start: `${OTHER_FRIDAY}T18:00`, email: 'lea@example.test', phone: '06 12 34 56 78', termsVersionId: 9, visitor,
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const used = db.prepare('SELECT weekendWindow, totalPrice FROM resource_bookings WHERE id = ?').get(confirmed.data.bookingId);
  assert.deepEqual(JSON.parse(used.weekendWindow), legacyWindow('19:00'), 'rule 9 — the booking a voucher creates carries the voucher\'s window');
  assert.equal(used.totalPrice, 50);

  // Rule 7 — moved, the booking takes the window in force.
  const MOVED_FRIDAY = '2026-12-04'; // date-literal-ok: a Friday
  const moved = offer.bookings.update(booking.id, { date: MOVED_FRIDAY, confirmHeatingMove: true });
  assert.equal(moved.totalPrice, 70, 'a moved session is priced with the window in force');
  assert.deepEqual(JSON.parse(db.prepare('SELECT weekendWindow FROM resource_bookings WHERE id = ?').get(booking.id).weekendWindow), BATH_WINDOW);

  // Rule 12 — the hints a campaign shows are written from the window in force, in French and (on the public pages) in English, the shape of the answer unchanged.
  const { campaigns } = await api.offerService.offer();
  const view = campaigns.find((c) => c.slug === 'jour');
  assert.deepEqual(Object.keys(view.periods[0]), ['period', 'priceCents', 'label', 'hint']);
  assert.equal(view.periods[0].hint, 'Semaine : du lundi au vendredi avant 17:00, hors jours fériés et leur veille. Utilisable le week-end avec un supplément.');
  assert.equal(view.periods[1].hint, 'Week-end : du vendredi 17:00 au dimanche soir et jours fériés, en journée. Utilisable tous les jours.');
  const english = require('../publicTextsEn').localize(view, 'en');
  assert.equal(english.periods[0].hint, 'Week: Monday to Friday before 17:00, public holidays and their eves excepted. Usable at the weekend with a supplement.');
  assert.equal(english.periods[1].hint, 'Weekend: from Friday 17:00 to Sunday evening and public holidays, during the day. Usable every day.');
});

test('rules 9, 10 — the vouchers migration gives every sold bath voucher and unpaid order the legacy window, once', () => {
  const { MIGRATIONS } = require('../migrations');
  const step = MIGRATIONS.find((m) => m.name === 'gift_vouchers_weekend_window_v8');
  const db = testDb();
  insertRow(db, 'resources', { id: 7, name: 'Bain', hourlyEveningStart: '20:00' });
  insertRow(db, 'resources', { id: 8, name: 'Sauna', hourlyEveningStart: null });
  // The plugin's own tables, as the step found them before it ran.
  db.exec(`
    CREATE TABLE gift_vouchers (id INTEGER PRIMARY KEY, contents TEXT);
    CREATE TABLE gift_voucher_orders (id INTEGER PRIMARY KEY, contents TEXT);
  `);
  const insert = db.prepare('INSERT INTO gift_vouchers (contents) VALUES (?)');
  insert.run(JSON.stringify({ kind: 'resource', resource: { id: 7, period: 'week' } }));
  insert.run(JSON.stringify({ kind: 'resource', resource: { id: 8, period: 'weekend' } }));
  insert.run(JSON.stringify({ kind: 'lodging' }));
  insert.run(JSON.stringify({ kind: 'resource', resource: { id: 7, weekendWindow: BATH_WINDOW } }));
  db.prepare('INSERT INTO gift_voucher_orders (contents) VALUES (?)').run(JSON.stringify({ kind: 'resource', resource: { id: 7, period: 'week' } }));
  step.up(db);
  const windows = db.prepare('SELECT contents FROM gift_vouchers ORDER BY id').all().map((r) => JSON.parse(r.contents)).map((c) => (c.resource ? c.resource.weekendWindow : null));
  assert.deepEqual(windows, [legacyWindow('20:00'), legacyWindow(null), null, BATH_WINDOW]);
  assert.deepEqual(JSON.parse(db.prepare('SELECT contents FROM gift_voucher_orders').get().contents).resource.weekendWindow, legacyWindow('20:00'));
  const before = JSON.stringify(db.prepare('SELECT * FROM gift_vouchers').all());
  step.up(db);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM gift_vouchers').all()), before);
});
