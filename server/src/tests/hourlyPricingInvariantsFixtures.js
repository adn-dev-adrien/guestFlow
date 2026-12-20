// Shared by hourly-booking-pricing-invariants.unit.test.js (pure half) and hourly-booking-pricing-invariants-stored.unit.test.js (stored half):
// the seeded generator, the far-year calendar, the random hourly resources and sessions, and the pricer the planning calls. No test lives here.
process.env.TZ = 'Europe/Paris';
const sdk = require('../plugins/sdk');
const { optionalPlugin } = require('../plugins/sdk/testing');
const head = optionalPlugin(() => require('../plugins/hourly-resources/bookingPricing'));
const { periodOf, windowOf } = optionalPlugin(() => require('../plugins/hourly-resources/weekendWindow'));
const { quoteSession } = optionalPlugin(() => require('../plugins/hourly-resources/sessionQuote'));
const { FAR_YEAR } = require('./farYearFixture');

// ---------------------------------------------------------------------------------------------------------------- seeded randomness
function generator(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];
  const chance = (p) => next() < p;
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return { next, pick, chance, int };
}

const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const cents = (euros) => Math.round(Number(euros) * 100);

// ---------------------------------------------------------------------------------------------------------------- calendar: computed from the year, never a literal
const dayAt = (year, month, day) => new Date(Date.UTC(year, month - 1, day, 12)).toISOString().slice(0, 10);
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
const addDay = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function calendarOf(year) {
  const holidays = sdk.calendar.frenchPublicHolidays(year).map((h) => h.date);
  const isHoliday = (date) => holidays.includes(date);
  const plain = (date) => !isHoliday(date) && !isHoliday(addDay(date, 1)) && !isHoliday(addDay(date, -1));
  const first = (weekday, from = dayAt(year, 2, 1)) => { for (let i = 0; i < 14; i += 1) { const d = addDay(from, i); if (weekdayOf(d) === weekday && plain(d)) return d; } return null; };
  const holidayOnWeekday = holidays.find((d) => weekdayOf(d) >= 1 && weekdayOf(d) <= 5);
  const eveOnWeekday = holidays.map((d) => addDay(d, -1)).find((d) => weekdayOf(d) >= 1 && weekdayOf(d) <= 4 && !isHoliday(d));
  const eveOnWeekend = holidays.map((d) => addDay(d, -1)).find((d) => (weekdayOf(d) === 6 || weekdayOf(d) === 0) && !isHoliday(d));
  return {
    week: first(2), thursday: first(4), friday: first(5), saturday: first(6), sunday: first(0), holiday: holidayOnWeekday, eveWeekday: eveOnWeekday, eveWeekend: eveOnWeekend,
  };
}
const CALENDAR = calendarOf(FAR_YEAR);
const DATES = Object.values(CALENDAR).filter(Boolean);

// ---------------------------------------------------------------------------------------------------------------- a random hourly resource (a row of `resources`)
const SLOTS = [5, 10, 15, 30, 60, 120];

function randomResource(rnd) {
  const slot = rnd.pick(SLOTS);
  const open = rnd.pick([480, 540, 600, 660].filter((m) => m % slot === 0));
  const close = rnd.pick([1260, 1320, 1380].filter((m) => m % slot === 0));
  // The evening switch: none, on the slot grid, or off it.
  const evening = rnd.pick(['none', 'grid', 'grid', 'off', 'off']);
  let eveningStart = null;
  if (evening === 'grid') eveningStart = clock(rnd.pick([1020, 1080, 1140, 1200].filter((m) => m % slot === 0)));
  if (evening === 'off') eveningStart = clock(rnd.pick([1050, 1095, 1170, 1155, 1141].filter((m) => m % slot !== 0)));
  const sold = (value) => (rnd.chance(0.12) ? rnd.pick([0, null]) : value);
  const rate = () => rnd.pick([30, 40, 45, 50, 55, 63, 70, 80, 90]);
  const next = (first) => (rnd.chance(0.4) ? null : rnd.pick([first, first - 5, first + 10, 0]));
  const dayWeek = rate();
  const dayWeekend = rate();
  const eveWeek = rate();
  const eveWeekend = rate();
  return {
    id: 1,
    name: 'Bain',
    priceType: 'per_hour',
    showsPlanningCard: 1,
    sellableExternally: 1,
    slotDuration: slot,
    openTime: clock(open),
    closeTime: clock(close),
    minimumUsageMinutes: slot,
    hourlyEveningStart: eveningStart,
    price: rate(),
    hourlyEveningRate: rnd.pick([0, 45, 60]),
    hourlyNextDayRate: next(30),
    hourlyNextEveningRate: next(50),
    hourlyExternalDayRate: sold(dayWeek),
    hourlyExternalEveningRate: sold(eveWeek),
    hourlyExternalNextDayRate: next(dayWeek),
    hourlyExternalNextEveningRate: next(eveWeek),
    hourlyExternalWeekendDayRate: sold(dayWeekend),
    hourlyExternalWeekendEveningRate: sold(eveWeekend),
    hourlyExternalWeekendNextDayRate: next(dayWeekend),
    hourlyExternalWeekendNextEveningRate: next(eveWeekend),
  };
}

// A session of the resource: on the slot grid, or off it (a start or an end that is not a multiple of the slot).
function randomSession(rnd, resource, { onGrid }) {
  const slot = resource.slotDuration;
  const open = Number(resource.openTime.slice(0, 2)) * 60 + Number(resource.openTime.slice(3));
  const close = Number(resource.closeTime.slice(0, 2)) * 60 + Number(resource.closeTime.slice(3));
  const date = rnd.pick(DATES);
  const slots = Math.floor((close - open) / slot);
  const length = Math.min(slots, rnd.pick([1, 1, 2, 2, 3, 4, Math.ceil(120 / slot), Math.ceil(180 / slot)]));
  const startSlot = rnd.int(0, slots - length);
  const start = open + startSlot * slot;
  if (onGrid) return { date, start, end: start + length * slot };
  const shift = rnd.pick([15, 30, 45, 10, 5, 20].filter((s) => s % slot !== 0 || slot < s));
  const off = start + shift;
  const end = Math.min(close, off + Math.max(15, length * slot - (rnd.chance(0.5) ? 0 : 15)));
  return { date, start: off, end: Math.max(end, off + 15) };
}

const periodGrid = (resource, period) => (period === 'weekend'
  ? { day: resource.hourlyExternalWeekendDayRate, evening: resource.hourlyExternalWeekendEveningRate }
  : { day: resource.hourlyExternalDayRate, evening: resource.hourlyExternalEveningRate });

// ---------------------------------------------------------------------------------------------------------------- the invariants, as checks over a pricer
// `pricer` is what the planning calls; the harness never reads its internals.
const planningPrice = (resource, session, over = {}) => head.priceBookingLines({
  resource, startTime: clock(session.start), endTime: clock(session.end), external: true, date: session.date, lodging: false, engineRated: true, judgeBands: true, ...over,
});

const engineConfig = (resource) => ({ resource, id: resource.id, label: resource.name, vatClass: 'resources' });
const engineSession = (resource, session) => quoteSession(engineConfig(resource), {
  band: 'day', start: clock(session.start), minutes: session.end - session.start, date: session.date,
});


// Independent of the judge: what the pricer prices with no judgement is a list of bands, each priced at the rate of its own band and period; one at a first-hour rate of 0 is unsold.
function touchesUnsoldSlice(resource, session) {
  const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return planningPrice(resource, session, { judgeBands: false }).bands.some((band) => {
    const grid = periodGrid(resource, periodOf(session.date, band.from, windowOf(resource)));
    const evening = resource.hourlyEveningStart && minutes(band.from) >= minutes(resource.hourlyEveningStart);
    return !(Number(evening ? grid.evening : grid.day) > 0);
  });
}

module.exports = { CALENDAR, DATES, SLOTS, addDay, calendarOf, cents, clock, dayAt, engineConfig, engineSession, generator, periodGrid, planningPrice, randomResource, randomSession, touchesUnsoldSlice, weekdayOf };
