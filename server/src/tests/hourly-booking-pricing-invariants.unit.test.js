// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rules 2, 29, 30 (K3, K4, K9, D21) — the generative invariant harness of the hourly booking pricing (round 3, M0), pure half (I-a, I-c, I-d, I-f). The stored half (I-b, I-c stored, I-e) lives in hourly-booking-pricing-invariants-stored.unit.test.js, split by subject to stay under the per-file cap.
// The booking-pricing area produced a new defect at every round, each next to the previous narrow fix; this suite is seeded, deterministic and bounded, and judges every priced
// session by properties instead of examples. The pure half runs thousands of random resources and sessions, the stored half runs random bookings through every reader of the one figure.
//   I-a  an outside on-grid session costs on the planning exactly what the engine charges, and both refuse the same sessions;
//   I-b  one figure per booking: preview == stored total == visit session line == invoiceBasis total, before and after any save that does not move it;
//   I-c  a session touching an unsold band or period is refused on the preview AND the save, never priced 0 € for any slice it prices;
//   I-d  stay guests (a booking's price AND a stay's own sessions through the price-line contributor) and lodging bookings equal origin/master's figures (the frozen oracles);
//   I-e  a booking sold on a document keeps the document's session total: the offered hour is never charged, a notes-only save never rewrites it;
//   I-f  the free and the offered minutes are valued on the gross's own slices: total = gross - (free + offered minutes at the rate of the slice they fall in), and an on-grid week-day session
//        costs what origin/master charged for it, whatever the slot and wherever the evening switch falls (round 4, A).
// Each invariant has a negative control: the same check run against a copy that breaks the property must find a violation.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources', 'gift-vouchers'])) return;

const sdk = require('../plugins/sdk');
const head = require('../plugins/hourly-resources/bookingPricing');
const { periodOf, windowOf } = require('../plugins/hourly-resources/weekendWindow');
const { quoteSession } = require('../plugins/hourly-resources/sessionQuote');
const masterPricing = require('../plugins/hourly-resources/tests/masterBookingPricing.oracle');
const masterHourly = require('../plugins/hourly-resources/tests/masterHourlyPricing.oracle');
const { createHourlyContributor } = require('../plugins/hourly-resources/pricing');
const { CALENDAR, cents, clock, engineSession, generator, periodGrid, planningPrice, randomResource, randomSession, touchesUnsoldSlice } = require('./hourlyPricingInvariantsFixtures');

/** I-a: on a session on the grid, planning and engine agree on the figure and on the refusal. */
function checkEngineParity(pricer, rnd, rounds) {
  const violations = [];
  let compared = 0;
  for (let i = 0; i < rounds; i += 1) {
    const resource = randomResource(rnd);
    const session = randomSession(rnd, resource, { onGrid: true });
    const engine = engineSession(resource, session);
    if (engine.refusal && engine.refusal.code !== 'SESSION_BAND_NOT_SOLD') continue;
    const planning = pricer(resource, session);
    compared += 1;
    const engineRefused = Boolean(engine.refusal);
    const planningRefused = Boolean(planning.refusal);
    if (engineRefused !== planningRefused) violations.push(`I-a refusal differs: ${JSON.stringify({ session, slot: resource.slotDuration, evening: resource.hourlyEveningStart })} engine ${engineRefused} planning ${planningRefused}`);
    else if (!engineRefused && cents(planning.total) !== engine.line.totalCents) {
      violations.push(`I-a figure differs: ${session.date} ${clock(session.start)}-${clock(session.end)} slot ${resource.slotDuration} evening ${resource.hourlyEveningStart}: planning ${cents(planning.total)} engine ${engine.line.totalCents}`);
    }
  }
  return { violations, compared };
}
/** I-c: whatever the session (on the grid or off it), one priced slice in an unsold band or period is a refusal, and a priced session has no slice in one. */
function checkUnsold(pricer, rnd, rounds) {
  const violations = [];
  let refused = 0;
  let priced = 0;
  for (let i = 0; i < rounds; i += 1) {
    const resource = randomResource(rnd);
    const session = randomSession(rnd, resource, { onGrid: rnd.chance(0.5) });
    const judged = pricer(resource, session);
    const touchesUnsold = touchesUnsoldSlice(resource, session);
    if (touchesUnsold) {
      refused += 1;
      if (!judged.refusal) violations.push(`I-c priced although a slice is unsold: ${session.date} ${clock(session.start)}-${clock(session.end)} slot ${resource.slotDuration} evening ${resource.hourlyEveningStart} -> ${judged.total} €`);
    } else {
      priced += 1;
      if (judged.refusal) violations.push(`I-c refused although every slice is sold: ${session.date} ${clock(session.start)}-${clock(session.end)} slot ${resource.slotDuration} evening ${resource.hourlyEveningStart}`);
    }
  }
  return { violations, refused, priced };
}

/** I-d: a lodging booking (with or without a stay) and a stay guest are priced to the cent as origin/master priced them. */
function checkAsMaster(pricer, rnd, rounds) {
  const violations = [];
  for (let i = 0; i < rounds; i += 1) {
    const resource = randomResource(rnd);
    const session = randomSession(rnd, resource, { onGrid: rnd.chance(0.6) });
    const party = rnd.pick([
      { name: 'stay with a lodging', reservationId: 25, free: rnd.pick([0, 30, 60]) },
      { name: 'stay with no lodging', reservationId: 25, free: null },
      { name: 'lodging with no stay', reservationId: null, free: rnd.pick([0, 30, 60]) },
    ]);
    const offered = rnd.pick([0, 0, 15, 30]);
    if (party.free === null && offered) continue;
    const override = party.free === null ? null : { price: null, freeMinutes: party.free };
    const wanted = masterPricing.priceBookingLines({
      resource, startTime: clock(session.start), endTime: clock(session.end), override, external: !party.reservationId, offeredMinutes: offered, freeHourAtDayRate: true,
    });
    const got = pricer(resource, session, {
      override, external: !party.reservationId, offeredMinutes: offered, freeHourAtDayRate: true, lodging: party.free !== null || Boolean(party.reservationId), date: party.free !== null || party.reservationId ? null : session.date,
    });
    if (cents(wanted.total) !== cents(got.total)) violations.push(`I-d ${party.name} ${session.date} ${clock(session.start)}-${clock(session.end)} offered ${offered} slot ${resource.slotDuration}: master ${wanted.total}, now ${got.refusal || got.total}`);
  }
  return { violations };
}

/**
 * I-f: the deductions are valued on the gross's slices. `bands` of the gross (same call without offered time) say which rate each minute is priced at; the offered minutes — the first paid ones,
 * right after the lodging's free minutes — are worth that rate, and the free minutes the guests' day rate. An on-grid week-day outside session is also what origin/master charged.
 */
function checkDeductions(pricer, rnd, rounds) {
  const violations = [];
  let compared = 0;
  let againstMaster = 0;
  const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  for (let i = 0; i < rounds; i += 1) {
    const resource = randomResource(rnd);
    const onGrid = rnd.chance(0.6);
    const session = randomSession(rnd, resource, { onGrid });
    if (rnd.chance(0.4)) session.date = CALENDAR.week;
    // A lodging's deductions are origin/master's (D6, I-d): its free minutes are a slot multiple here, where master's walk from where the offered minutes start is the gross's own.
    const kind = onGrid ? rnd.pick(['outside', 'outside', 'lodging']) : 'outside';
    const free = kind === 'lodging' ? rnd.pick([0, 30, 60].filter((m) => m % resource.slotDuration === 0)) : 0;
    const asked = rnd.pick([15, 30, 45, 60, 90]);
    const common = kind === 'lodging'
      ? { override: { price: null, freeMinutes: free }, external: false, lodging: true, date: null }
      : {};
    const gross = pricer(resource, session, { ...common, offeredMinutes: 0 });
    const got = pricer(resource, session, { ...common, offeredMinutes: asked });
    if (gross.refusal || got.refusal || got.offeredMinutesApplied === 0) continue;
    compared += 1;
    const duration = session.end - session.start;
    const freeApplied = Math.min(duration, free);
    const offeredFrom = session.start + freeApplied;
    const offered = got.offeredMinutesApplied;
    const worth = (from, to) => gross.bands.reduce((sum, band) => sum + (band.rate * Math.max(0, Math.min(to, minutesOf(band.to)) - Math.max(from, minutesOf(band.from)))) / 60, 0);
    const freeValue = (resource.price * freeApplied) / 60;
    const expected = Math.max(0, Math.round(gross.grossTotal * 100) - Math.round(freeValue * 100) - Math.round(worth(offeredFrom, offeredFrom + offered) * 100));
    if (Math.abs(cents(got.total) - expected) > 1) {
      violations.push(`I-f ${kind} ${session.date} ${clock(session.start)}-${clock(session.end)} slot ${resource.slotDuration} evening ${resource.hourlyEveningStart} free ${free} offered ${offered}: ${cents(got.total)} vs the gross's own rates ${expected}`);
    }
    if (kind === 'outside' && session.date === CALENDAR.week && onGrid) {
      const sold = Number(resource.hourlyExternalDayRate) > 0 && (!resource.hourlyEveningStart || Number(resource.hourlyExternalEveningRate) > 0);
      if (sold) {
        againstMaster += 1;
        const wanted = masterPricing.priceBookingLines({
          resource, startTime: clock(session.start), endTime: clock(session.end), override: null, external: true, offeredMinutes: offered, freeHourAtDayRate: true,
        });
        if (cents(wanted.total) !== cents(got.total)) violations.push(`I-f master ${session.date} ${clock(session.start)}-${clock(session.end)} slot ${resource.slotDuration} evening ${resource.hourlyEveningStart} offered ${offered}: master ${wanted.total}, now ${got.total}`);
      }
    }
  }
  return { violations, compared, againstMaster };
}

/**
 * I-d on a stay's own sessions: the price-line contributor the stay's quote runs through prices a guest's sessions (one to three, any day, the weekend included: a stay guest has no period) exactly as
 * origin/master's pricing did. `pricer(resource, sessions, free)` → `{ totalPrice, billedUnits }`.
 */
function checkStaySessions(pricer, rnd, rounds) {
  const violations = [];
  for (let i = 0; i < rounds; i += 1) {
    const resource = randomResource(rnd);
    const sessions = [];
    for (let n = rnd.int(1, 3); n > 0; n -= 1) {
      const one = randomSession(rnd, resource, { onGrid: true });
      if (!sessions.some((s) => s.date === one.date)) sessions.push({ date: one.date, start: clock(one.start), end: clock(one.end) });
    }
    const free = rnd.pick([0, 0, 30, 60]);
    const wantedCfg = {
      dayRate: resource.price, eveningRate: resource.hourlyEveningRate, dayNextRate: resource.hourlyNextDayRate, eveningNextRate: resource.hourlyNextEveningRate, eveningStart: resource.hourlyEveningStart,
      slotMinutes: resource.slotDuration, openTime: resource.openTime, closeTime: resource.closeTime, minMinutes: resource.minimumUsageMinutes,
    };
    const priced = masterHourly.priceSessions(sessions, wantedCfg, free);
    const wanted = { totalPrice: Math.max(0, Math.round((priced.totalPrice - priced.freeSupplement) * 100) / 100), billedUnits: priced.billedHours };
    const got = pricer(resource, sessions, free);
    if (cents(got.totalPrice) !== cents(wanted.totalPrice) || Number(got.billedUnits) !== Number(wanted.billedUnits)) {
      violations.push(`I-d stay ${JSON.stringify(sessions)} free ${free} slot ${resource.slotDuration} evening ${resource.hourlyEveningStart}: master ${wanted.totalPrice} (${wanted.billedUnits} h), now ${got.totalPrice} (${got.billedUnits} h)`);
    }
  }
  return { violations };
}

const contributor = createHourlyContributor();
const realStay = (resource, sessions, free) => contributor.priceLine({ resource: { ...resource, freeMinutes: free }, selected: { sessions }, sold: false });

const real = (resource, session, over) => planningPrice(resource, session, over);
const ROUNDS = 1500;

test('I-a — an outside on-grid session costs on the planning what the engine charges (and both refuse the same sessions)', () => {
  const { violations, compared } = checkEngineParity(real, generator(20261127), ROUNDS);
  assert.ok(compared > ROUNDS / 2, `compared ${compared}`);
  assert.deepEqual(violations.slice(0, 5), []);
});

test('I-a negative control — a planning that cuts every whole hour (the former anyStart walk) is caught', () => {
  const cutAtHours = (resource, session) => real({ ...resource, slotDuration: 60 }, session);
  const { violations } = checkEngineParity(cutAtHours, generator(20261127), ROUNDS);
  assert.ok(violations.length > 0);
});

test('I-c — an outside session touching an unsold band or period is refused, one that does not is priced, on and off the grid', () => {
  const { violations, refused, priced } = checkUnsold(real, generator(1127), ROUNDS);
  assert.ok(refused > 50 && priced > 50, `refused ${refused} priced ${priced}`);
  assert.deepEqual(violations.slice(0, 5), []);
});

test('I-c negative control — a pricer that judges only the slot grid from the start (and one that judges nothing) are caught', () => {
  const stepsFromStart = (resource, session) => {
    const step = resource.slotDuration;
    const period = (t) => periodOf(session.date, t, windowOf(resource));
    const eveningAt = resource.hourlyEveningStart ? Number(resource.hourlyEveningStart.slice(0, 2)) * 60 + Number(resource.hourlyEveningStart.slice(3)) : Infinity;
    for (let t = session.start; t < session.end; t += step) {
      const grid = periodGrid(resource, period(t));
      if (!(Number(t >= eveningAt ? grid.evening : grid.day) > 0)) return { refusal: 'unsold' };
    }
    return planningPrice(resource, session, { judgeBands: false });
  };
  assert.ok(checkUnsold(stepsFromStart, generator(1127), ROUNDS).violations.length > 0);
  assert.ok(checkUnsold((resource, session) => planningPrice(resource, session, { judgeBands: false }), generator(1127), ROUNDS).violations.length > 0);
});

test('I-d — lodging bookings and stay guests are priced as origin/master prices them', () => {
  const { violations } = checkAsMaster(real, generator(42), ROUNDS);
  assert.deepEqual(violations.slice(0, 5), []);
});

test('I-d — a stay\'s own sessions, priced through the price-line contributor, cost what origin/master charged', () => {
  const { violations } = checkStaySessions(realStay, generator(43), ROUNDS);
  assert.deepEqual(violations.slice(0, 5), []);
  // Loop dec2 r3 hourly-resources-d1: seed 92 found a free window ending off the grid inside the slot that holds the evening start.
  assert.deepEqual(checkStaySessions(realStay, generator(92), ROUNDS).violations.slice(0, 5), []);
});

test('I-d negative control — stay sessions walked on another slot grid, or priced on an outside weekend rate, are caught', () => {
  const otherSlot = (resource, sessions, free) => realStay({ ...resource, slotDuration: resource.slotDuration === 60 ? 30 : 60 }, sessions, free);
  assert.ok(checkStaySessions(otherSlot, generator(43), ROUNDS).violations.length > 0);
  const weekendGrid = (resource, sessions, free) => realStay({ ...resource, price: resource.hourlyExternalWeekendDayRate || resource.price + 10 }, sessions, free);
  assert.ok(checkStaySessions(weekendGrid, generator(43), ROUNDS).violations.length > 0);
});

test('I-d negative control — a lodging priced as an outside session on its date (the F4 regression) is caught', () => {
  const asAnOutsideSession = (resource, session, over) => real(resource, session, { ...over, lodging: false, date: session.date });
  assert.ok(checkAsMaster(asAnOutsideSession, generator(42), ROUNDS).violations.length > 0);
});

test('I-f — the free and the offered minutes are valued on the gross\'s own slices, and an on-grid week-day session costs what origin/master charged', () => {
  const { violations, compared, againstMaster } = checkDeductions(real, generator(2026), ROUNDS);
  assert.ok(compared > 400 && againstMaster > 100, `compared ${compared} against master ${againstMaster}`);
  assert.deepEqual(violations.slice(0, 5), []);
});

test('I-f negative control — the offered minutes valued as a range walked on its own (the round-3 behaviour) are caught', () => {
  const walkedAlone = (resource, session, over = {}) => {
    const out = real(resource, session, over);
    if (!over.offeredMinutes || out.refusal || !out.offeredMinutesApplied) return out;
    const offeredFrom = session.start + out.freeMinutesApplied;
    const alone = real(resource, { ...session, start: offeredFrom, end: offeredFrom + out.offeredMinutesApplied }, { ...over, offeredMinutes: 0, override: null, lodging: false, external: true });
    if (alone.refusal) return out;
    const total = Math.max(0, out.grossTotal - out.freeValue - alone.grossTotal);
    return { ...out, total };
  };
  const { violations } = checkDeductions(walkedAlone, generator(2026), ROUNDS);
  assert.ok(violations.some((line) => line.startsWith('I-f outside ')), 'no violation among the outside cases');
  assert.ok(violations.some((line) => line.startsWith('I-f master ')), 'no violation among the master cases');
});
