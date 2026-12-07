// specs/resources/hourly-weekend-window.md rules 1-12 — the weekend of an hourly resource is a window of the week set on the resource: its period, its refusals, the way it is told in words, the
// bookings, orders and vouchers that keep the window they were sold with, and the migration that changes nothing on the day of the update.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const sdk = require('../plugins/sdk');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const NEEDS_PLUGIN = { skip: skipWithout(['hourly-resources']) };
const {
  periodOf, legacyWindow, validateWindow, weekendWindowText, windowOf, describeWindow, describeRequest, BAD_TIME, BAD_SPAN,
} = optionalPlugin(() => require('../plugins/hourly-resources/weekendWindow'));
const { priceSessions } = optionalPlugin(() => require('../plugins/hourly-resources/hourlyPricing'));
const { rateConfigOf } = optionalPlugin(() => require('../plugins/hourly-resources/bookingPricing'));
const { weekendWindowMigration } = optionalPlugin(() => require('../plugins/hourly-resources/migrations'));
const { validateHourlyRates } = optionalPlugin(() => require('../plugins/hourly-resources/resourceRates'));

const BATH_WINDOW = {
  startDay: 5, startTime: '17:00', endDay: 0, endTime: '24:00', holidays: true,
};
// 2026-11-20 is a Friday, the 21st a Saturday, the 22nd a Sunday, the 23rd a Monday; Ascension is Thursday 2026-05-14 (its eve a Wednesday), Easter Monday 2026-04-06.
const FRI = '2026-11-20'; // date-literal-ok: a calendar fact (a weekday of that very date), not a day relative to today
const SAT = '2026-11-21'; // date-literal-ok: a calendar fact
const SUN = '2026-11-22'; // date-literal-ok: a calendar fact
const MON = '2026-11-23'; // date-literal-ok: a calendar fact
const WED = '2026-11-25'; // date-literal-ok: a calendar fact
const ASCENSION_EVE = '2026-05-13'; // date-literal-ok: a calendar fact
const EASTER_MONDAY = '2026-04-06'; // date-literal-ok: a calendar fact

test('rule 3 — Friday 16:30 is week, 17:00 weekend; Sunday 23:30 weekend; Monday 00:00 week', NEEDS_PLUGIN, () => {
  assert.equal(periodOf(FRI, '16:30', BATH_WINDOW), 'week');
  assert.equal(periodOf(FRI, '17:00', BATH_WINDOW), 'weekend');
  assert.equal(periodOf(SAT, '00:00', BATH_WINDOW), 'weekend');
  assert.equal(periodOf(SUN, '23:30', BATH_WINDOW), 'weekend');
  assert.equal(periodOf(MON, '00:00', BATH_WINDOW), 'week');
  assert.equal(periodOf(WED, '12:00', BATH_WINDOW), 'week');
});

test('rules 1, 3 — a window may wrap over the end of the week (Saturday 12:00 → Monday 10:00)', NEEDS_PLUGIN, () => {
  const wrapping = {
    startDay: 6, startTime: '12:00', endDay: 1, endTime: '10:00', holidays: false,
  };
  assert.equal(periodOf(SAT, '11:30', wrapping), 'week');
  assert.equal(periodOf(SAT, '12:00', wrapping), 'weekend');
  assert.equal(periodOf(SUN, '03:00', wrapping), 'weekend');
  assert.equal(periodOf(MON, '09:30', wrapping), 'weekend');
  assert.equal(periodOf(MON, '10:00', wrapping), 'week');
  assert.equal(periodOf(FRI, '23:30', wrapping), 'week');
});

test('rule 3 — a public holiday is weekend all day, its eve from the window\'s start time; holidays off, neither', NEEDS_PLUGIN, () => {
  assert.equal(periodOf(EASTER_MONDAY, '08:00', BATH_WINDOW), 'weekend', 'a holiday, all day');
  assert.equal(periodOf(ASCENSION_EVE, '16:30', BATH_WINDOW), 'week', 'the eve before the window\'s start time');
  assert.equal(periodOf(ASCENSION_EVE, '17:00', BATH_WINDOW), 'weekend', 'the eve from the window\'s start time');
  const off = { ...BATH_WINDOW, holidays: false };
  assert.equal(periodOf(EASTER_MONDAY, '08:00', off), 'week');
  assert.equal(periodOf(ASCENSION_EVE, '18:00', off), 'week');
  assert.equal(periodOf(FRI, '18:00', off), 'weekend', 'the window itself is not a holiday matter');
});

test('rule 3 — a window starting at 00:00 has no eve: the day before a holiday is not concerned', NEEDS_PLUGIN, () => {
  const wholeDays = {
    startDay: 6, startTime: '00:00', endDay: 0, endTime: '24:00', holidays: true,
  };
  assert.equal(periodOf(ASCENSION_EVE, '23:00', wholeDays), 'week');
  assert.equal(periodOf(EASTER_MONDAY, '10:00', wholeDays), 'weekend');
});

test('rule 3 — an unreadable date or window is week', NEEDS_PLUGIN, () => {
  assert.equal(periodOf('pas une date', '12:00', BATH_WINDOW), 'week');
  assert.equal(periodOf(SAT, '12:00', null), 'week');
});

test('rules 3, 4 — the band and the period are two axes: Friday 17:00-20:00 is the weekend day rate, 20:00 on the weekend evening rate; a Thursday is week', NEEDS_PLUGIN, () => {
  const bath = {
    priceType: 'per_hour', showsPlanningCard: 1, price: 40, slotDuration: 30, hourlyEveningStart: '20:00', hourlyEveningRate: 55, hourlyNextDayRate: 35, hourlyNextEveningRate: 50,
    hourlyExternalDayRate: 50, hourlyExternalEveningRate: 70, hourlyExternalNextDayRate: 45, hourlyExternalNextEveningRate: 65,
    hourlyExternalWeekendDayRate: 70, hourlyExternalWeekendEveningRate: 90, hourlyExternalWeekendNextDayRate: 60, hourlyExternalWeekendNextEveningRate: 80,
    hourlyWeekendWindow: JSON.stringify(BATH_WINDOW),
  };
  const price = (date, start, end, resource = bath) => priceSessions([{ date, start, end }], { ...rateConfigOf(resource, { external: true }), eveningStart: resource.hourlyEveningStart, slotMinutes: 30 });
  assert.equal(price(FRI, '17:00', '18:00').grossPrice, 70, 'Friday 17:00, the weekend day first hour');
  assert.equal(price(FRI, '16:30', '17:30').grossPrice, 25 + 35, 'half an hour of week, then half an hour of weekend, both inside the first hour');
  const evening = price(FRI, '19:30', '21:00');
  assert.deepEqual(evening.bands.map((b) => [b.band, b.from, b.to, b.rate]), [['day', '19:30', '20:00', 70], ['evening', '20:00', '20:30', 90], ['evening', '20:30', '21:00', 80]]);
  assert.equal(price(WED, '17:00', '18:00').grossPrice, 50, 'a Wednesday at 17:00 stays week');
  const old = { ...bath, hourlyWeekendWindow: JSON.stringify(legacyWindow('20:00')) };
  assert.equal(price(FRI, '17:00', '18:00', old).grossPrice, 50, 'the legacy window: Friday 17:00 is week');
});

test('rule 3 — a session off the slot grid is cut where the window starts and ends', NEEDS_PLUGIN, () => {
  const bath = {
    priceType: 'per_hour', showsPlanningCard: 1, price: 40, slotDuration: 30, hourlyEveningStart: '20:00', hourlyEveningRate: 55,
    hourlyExternalDayRate: 50, hourlyExternalEveningRate: 70, hourlyExternalWeekendDayRate: 70, hourlyExternalWeekendEveningRate: 90,
    hourlyWeekendWindow: JSON.stringify(BATH_WINDOW),
  };
  const priced = priceSessions([{ date: FRI, start: '16:45', end: '17:15' }], { ...rateConfigOf(bath, { external: true }), eveningStart: '20:00', slotMinutes: 30, anyStart: true });
  assert.deepEqual(priced.bands.map((b) => [b.from, b.to, b.rate]), [['16:45', '17:00', 50], ['17:00', '17:15', 70]]);
});

// The weekend as the code said it before it was a setting (a frozen copy), over every half hour of a year — holidays and the eves of holidays included.
const holidaysOfYear = new Map();
const holidaysOf = (year) => {
  if (!holidaysOfYear.has(year)) holidaysOfYear.set(year, new Set(sdk.calendar.frenchPublicHolidays(year).map((h) => h.date)));
  return holidaysOfYear.get(year);
};
const oldIsHoliday = (date) => holidaysOf(Number(date.slice(0, 4))).has(date);
const oldIsEve = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return oldIsHoliday(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10));
};
const oldPeriodOf = (date, start, eveningStart) => {
  const [y, m, d] = date.split('-').map(Number);
  const asMinutes = (value) => (typeof value === 'number' ? value : Number(value.split(':')[0]) * 60 + Number(value.split(':')[1]));
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (weekday === 0 || weekday === 6 || oldIsHoliday(date)) return 'weekend';
  const hasEvening = eveningStart !== null && eveningStart !== undefined && eveningStart !== '';
  const evening = hasEvening && asMinutes(start) >= asMinutes(eveningStart);
  return evening && (weekday === 5 || oldIsEve(date)) ? 'weekend' : 'week';
};

test('rule 10 — the legacy window reproduces the old weekend over every half hour of a year, holidays and their eves included', NEEDS_PLUGIN, () => {
  for (const evening of [null, '17:00', '19:00', '20:00', '20:30']) {
    const window = legacyWindow(evening);
    // date-literal-ok: a whole calendar year walked for its weekdays and holidays, compared with no « today »
    for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2027, 0, 1); day += 86400000) {
      const date = new Date(day).toISOString().slice(0, 10);
      for (let t = 0; t < 1440; t += 30) {
        const clock = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
        if (periodOf(date, clock, window) !== oldPeriodOf(date, clock, evening)) assert.fail(`${date} ${clock} with an evening switch of ${evening}`);
      }
    }
  }
});

test('rule 10 — the legacy window of a resource: Friday from its evening switch to Sunday\'s end, holidays on; no evening switch, Saturday and Sunday', NEEDS_PLUGIN, () => {
  assert.deepEqual(legacyWindow('20:00'), {
    startDay: 5, startTime: '20:00', endDay: 0, endTime: '24:00', holidays: true,
  });
  assert.deepEqual(legacyWindow(null), {
    startDay: 6, startTime: '00:00', endDay: 0, endTime: '24:00', holidays: true,
  });
  assert.deepEqual(windowOf({ hourlyEveningStart: '19:00' }), legacyWindow('19:00'), 'a resource with no window of its own reads the legacy one');
});

test('rule 2 — a half hour, 24:00 for an end, and a window shorter than a week; nothing else', NEEDS_PLUGIN, () => {
  const check = (over) => validateWindow({ ...BATH_WINDOW, ...over });
  assert.equal(check({}).ok, true);
  assert.equal(check({ startTime: '00:00', endTime: '00:30' }).ok, true);
  for (const startTime of ['17:10', '24:00', 'dix-sept heures', '', '7h']) assert.deepEqual(check({ startTime }), { ok: false, message: BAD_TIME }, startTime);
  for (const endTime of ['00:00', '12:15', '24:30']) assert.deepEqual(check({ endTime }), { ok: false, message: BAD_TIME }, endTime);
  assert.equal(check({ startDay: 7 }).ok, false);
  assert.equal(check({ endDay: -1 }).ok, false);
  assert.deepEqual(check({ startDay: 5, startTime: '17:00', endDay: 5, endTime: '17:00' }), { ok: false, message: BAD_SPAN }, 'start = end');
  assert.equal(check({ startDay: 2, startTime: '00:00', endDay: 0, endTime: '24:00' }).ok, true, 'Tuesday 00:00 → Sunday 24:00 is six days');
  assert.deepEqual(check({ startDay: 1, startTime: '00:00', endDay: 0, endTime: '24:00' }), { ok: false, message: BAD_SPAN }, 'Monday 00:00 → Sunday 24:00 is the whole week');
  assert.deepEqual(check({ startDay: 0, startTime: '00:00', endDay: 6, endTime: '24:00' }), { ok: false, message: BAD_SPAN }, 'a full week');
  assert.equal(BAD_TIME, 'Heure invalide : une demi-heure pleine est attendue (ex. 17:00).');
  assert.equal(BAD_SPAN, 'Le week-end doit durer moins d’une semaine : le début et la fin sont identiques.');
});

test('rule 2 — the resource\'s save judges a window it carries, and only that one', NEEDS_PLUGIN, () => {
  const resource = { priceType: 'per_hour', showsPlanningCard: 1 };
  const fields = (body) => validateHourlyRates({ ...resource, ...body }).filter((d) => d.field === 'hourlyWeekendWindow');
  assert.deepEqual(fields({ hourlyWeekendWindow: BATH_WINDOW }), []);
  assert.deepEqual(fields({}), [], 'a save that does not send a window keeps the one it has');
  assert.deepEqual(fields({ hourlyWeekendWindow: { ...BATH_WINDOW, startTime: '17:15' } }).map((d) => d.message), [BAD_TIME]);
});

test('rule 12 — the editor line, FR and EN, for the bath window, the legacy window and a wrapping window', NEEDS_PLUGIN, () => {
  assert.equal(weekendWindowText(BATH_WINDOW), 'Week-end : du vendredi 17:00 au dimanche soir, et les jours fériés (dès 17:00 la veille).');
  assert.equal(weekendWindowText(legacyWindow('20:00')), 'Week-end : du vendredi 20:00 au dimanche soir, et les jours fériés (dès 20:00 la veille).');
  assert.equal(weekendWindowText(legacyWindow(null)), 'Week-end : du samedi au dimanche soir, et les jours fériés.');
  assert.equal(weekendWindowText({
    startDay: 6, startTime: '12:00', endDay: 1, endTime: '10:00', holidays: false,
  }), 'Week-end : du samedi 12:00 au lundi 10:00.');
  assert.equal(weekendWindowText(BATH_WINDOW, { lang: 'en' }), 'Weekend: from Friday 17:00 to Sunday evening, and public holidays (from 17:00 the day before).');
  assert.equal(weekendWindowText(null), '');
});

test('rule 12 — the voucher hints follow the window, per band and period, in both languages', NEEDS_PLUGIN, () => {
  const hint = (window, band, period, extra = {}) => weekendWindowText(window, { band, period, eveningStart: '20:00', ...extra });
  assert.equal(hint(BATH_WINDOW, 'day', 'week'), 'Semaine : du lundi au vendredi avant 17:00, hors jours fériés. Utilisable le week-end avec un supplément.');
  assert.equal(hint(BATH_WINDOW, 'evening', 'week'), 'Semaine : du lundi au jeudi en soirée, hors jours fériés et leur veille. Utilisable le week-end avec un supplément.');
  assert.equal(hint(legacyWindow('20:00'), 'day', 'week'), 'Semaine : du lundi au vendredi en journée, hors jours fériés. Utilisable le week-end avec un supplément.');
  assert.equal(hint(BATH_WINDOW, 'day', 'weekend'), 'Week-end : du vendredi 17:00 au dimanche soir et jours fériés, en journée. Utilisable tous les jours.');
  assert.equal(hint(BATH_WINDOW, 'evening', 'weekend'), 'Week-end : du vendredi 17:00 au dimanche soir et jours fériés, en soirée. Utilisable tous les jours.');
  const wrapping = {
    startDay: 6, startTime: '12:00', endDay: 1, endTime: '10:00', holidays: false,
  };
  assert.equal(hint(wrapping, 'day', 'week'), 'Semaine : en journée, hors week-end (du samedi 12:00 au lundi 10:00). Utilisable le week-end avec un supplément.');
  assert.equal(hint(BATH_WINDOW, 'day', 'week', { lang: 'en' }), 'Week: Monday to Friday before 17:00, public holidays excepted. Usable at the weekend with a supplement.');
  assert.equal(hint(BATH_WINDOW, 'evening', 'week', { lang: 'en' }), 'Week: Monday to Thursday in the evening, public holidays and their eves excepted. Usable at the weekend with a supplement.');
  assert.equal(hint(BATH_WINDOW, 'evening', 'weekend', { lang: 'en' }), 'Weekend: from Friday 17:00 to Sunday evening and public holidays, in the evening. Usable every day.');
});

test('rules 11, 12 — the editor\'s call answers the window in force, its sentence and the refusal, never both', NEEDS_PLUGIN, () => {
  assert.deepEqual(describeWindow(null, '20:00'), { window: legacyWindow('20:00'), text: weekendWindowText(legacyWindow('20:00'), { eveningStart: '20:00' }), error: null });
  assert.equal(describeWindow(BATH_WINDOW, '20:00').text, 'Week-end : du vendredi 17:00 au dimanche soir, et les jours fériés (dès 17:00 la veille).');
  assert.deepEqual(describeWindow({ ...BATH_WINDOW, startTime: '17:10' }, '20:00').error, BAD_TIME);
  assert.equal(describeWindow({ ...BATH_WINDOW, startTime: '17:10' }, '20:00').text, '');
});

test('rules 11, 12 — the editor\'s route answers 400 to a body of the wrong shape, never an error of its own', NEEDS_PLUGIN, () => {
  const T = JSON.parse('{"toString":1}');
  for (const body of [null, [], 'x', { hourlyWeekendWindow: [T] }, { hourlyWeekendWindow: 5 }, { hourlyWeekendWindow: { startDay: T } }, { hourlyEveningStart: T }, { hourlyEveningStart: [] }]) {
    assert.equal(describeRequest(body).status, 400, JSON.stringify(body));
  }
  assert.equal(describeRequest({}).status, 200);
  assert.equal(describeRequest({ hourlyWeekendWindow: { ...BATH_WINDOW, startDay: 'x' } }).body.error, BAD_TIME, 'a window of the right shape that is no window is a refusal sentence, not a failure');
});

// ── Nothing already sold moves: bookings, vouchers, migration (rules 6-10) ─────────────────────────────────────────────────────────────────
const fx = optionalPlugin(() => require('../plugins/gift-vouchers/tests/campaignFixtures'));
const useFx = optionalPlugin(() => require('../plugins/gift-vouchers/tests/useFixture'));

test('rules 6, 7, 9 — a booking and a voucher sold under the legacy window keep it when the window changes; a new one, and a moved one, take the new', NEEDS_PLUGIN, async () => {
  const { memorySettings } = require('../plugins/gift-vouchers');
  const ids = fx.seedCatalogue();
  const offer = useFx.bookingOffer();
  const links = useFx.paymentLinks();
  const { api, db } = fx.openShop({ resources: () => offer.offer, payments: links.payments, settingsStore: () => memorySettings() });
  // Week 50 / 70, weekend 70 / 90; the bath's evening switch is 19:00, its legacy window Friday 19:00 → Sunday.
  db.prepare('UPDATE resources SET hourlyExternalWeekendDayRate = 70, hourlyExternalWeekendEveningRate = 90, hourlyExternalWeekendNextDayRate = 60, hourlyExternalWeekendNextEveningRate = 80 WHERE id = ?').run(ids.bath);
  const checked = require('../plugins/gift-vouchers/campaignRules').validateCampaign(fx.bathCampaign(ids, {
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
    resourceId: ids.bath, date: BOOKED_FRIDAY, startTime: '18:00', endTime: '19:00', clientName: 'Avant',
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
  assert.equal(view.periods[0].hint, 'Semaine : du lundi au vendredi avant 17:00, hors jours fériés. Utilisable le week-end avec un supplément.');
  assert.equal(view.periods[1].hint, 'Week-end : du vendredi 17:00 au dimanche soir et jours fériés, en journée. Utilisable tous les jours.');
  const english = require('../plugins/gift-vouchers/publicTextsEn').localize(view, 'en');
  assert.equal(english.periods[0].hint, 'Week: Monday to Friday before 17:00, public holidays excepted. Usable at the weekend with a supplement.');
  assert.equal(english.periods[1].hint, 'Weekend: from Friday 17:00 to Sunday evening and public holidays, during the day. Usable every day.');
});

const tablesOf = (db) => {
  db.exec(`
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, priceType TEXT, showsPlanningCard INTEGER, hourlyEveningStart TEXT, hourlyWeekendWindow TEXT);
    CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, resourceId INTEGER, date TEXT);
    CREATE TABLE resource_session_orders (id INTEGER PRIMARY KEY, resourceId INTEGER);
    INSERT INTO resources (id, name, priceType, showsPlanningCard, hourlyEveningStart) VALUES (1, 'Bain', 'per_hour', 1, '20:00'), (2, 'Sauna', 'per_hour', 1, NULL), (3, 'Vélo', 'per_stay', 0, NULL);
    INSERT INTO resource_session_orders (resourceId) VALUES (1);
  `);
  const insert = db.prepare('INSERT INTO resource_bookings (resourceId, date) VALUES (?, ?)');
  [[1, FRI], [2, SAT], [3, SUN]].forEach((row) => insert.run(...row));
};

test('rule 10 — migration v20 fills each hourly resource, its bookings and its unpaid orders with the legacy window, and a second run changes nothing', NEEDS_PLUGIN, () => {
  const db = new Database(':memory:');
  tablesOf(db);
  weekendWindowMigration(db);
  const resource = (id) => JSON.parse(db.prepare('SELECT hourlyWeekendWindow FROM resources WHERE id = ?').get(id).hourlyWeekendWindow);
  assert.deepEqual(resource(1), legacyWindow('20:00'));
  assert.deepEqual(resource(2), legacyWindow(null), 'no evening switch: Saturday and Sunday');
  assert.equal(db.prepare('SELECT hourlyWeekendWindow FROM resources WHERE id = 3').get().hourlyWeekendWindow, null, 'a resource that is not sold by the hour is left alone');
  const bookings = db.prepare('SELECT resourceId, weekendWindow FROM resource_bookings ORDER BY id').all();
  assert.deepEqual(bookings.map((b) => (b.weekendWindow ? JSON.parse(b.weekendWindow) : null)), [legacyWindow('20:00'), legacyWindow(null), null]);
  assert.deepEqual(JSON.parse(db.prepare('SELECT weekendWindow FROM resource_session_orders').get().weekendWindow), legacyWindow('20:00'));
  const before = JSON.stringify([db.prepare('SELECT * FROM resources').all(), db.prepare('SELECT * FROM resource_bookings').all(), db.prepare('SELECT * FROM resource_session_orders').all()]);
  weekendWindowMigration(db);
  assert.equal(JSON.stringify([db.prepare('SELECT * FROM resources').all(), db.prepare('SELECT * FROM resource_bookings').all(), db.prepare('SELECT * FROM resource_session_orders').all()]), before);
});

test('rule 10 — a booking made before a window was set elsewhere is never rewritten by a later run', NEEDS_PLUGIN, () => {
  const db = new Database(':memory:');
  tablesOf(db);
  weekendWindowMigration(db);
  db.prepare('UPDATE resources SET hourlyWeekendWindow = ? WHERE id = 1').run(JSON.stringify(BATH_WINDOW));
  db.prepare('INSERT INTO resource_bookings (resourceId, date) VALUES (1, ?)').run(FRI);
  weekendWindowMigration(db);
  const rows = db.prepare('SELECT weekendWindow FROM resource_bookings WHERE resourceId = 1 ORDER BY id').all().map((r) => JSON.parse(r.weekendWindow));
  assert.deepEqual(rows, [legacyWindow('20:00'), BATH_WINDOW], 'the old booking keeps the legacy window, the new row takes the window in force');
});

test('rules 9, 10 — the vouchers migration gives every sold bath voucher and unpaid order the legacy window, once', NEEDS_PLUGIN, () => {
  const { MIGRATIONS } = require('../plugins/gift-vouchers/migrations');
  const step = MIGRATIONS.find((m) => m.name === 'gift_vouchers_weekend_window_v8');
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE resources (id INTEGER PRIMARY KEY, hourlyEveningStart TEXT);
    CREATE TABLE gift_vouchers (id INTEGER PRIMARY KEY, contents TEXT);
    CREATE TABLE gift_voucher_orders (id INTEGER PRIMARY KEY, contents TEXT);
    INSERT INTO resources VALUES (7, '20:00'), (8, NULL);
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
