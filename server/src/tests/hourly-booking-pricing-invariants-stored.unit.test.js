// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rules 2, 29, 30 (K3, K4, K9, D21) — the generative invariant harness of the hourly booking pricing (round 3, M0), stored half (I-b, I-c stored, I-e). The pure half lives in hourly-booking-pricing-invariants.unit.test.js, split by subject to stay under the per-file cap.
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
const { DATES, addDay, cents, clock, generator, randomResource, randomSession, touchesUnsoldSlice } = require('./hourlyPricingInvariantsFixtures');


// ---------------------------------------------------------------------------------------------------------------- the stored half: every reader of one booking
const f = require('../plugins/gift-vouchers/tests/periodFixtures');
const { createVisitModel } = require('../plugins/hourly-resources/visitModel');
const bookingsModule = require('../plugins/hourly-resources/bookingsModel');

const shop = f.setup();
const { db } = shop;
const bathId = shop.ids.bath;
const documentOf = (saleId) => require('../domains/payments/utils/standaloneSale').documentOf(saleId);
const RESOURCE_COLUMNS = ['slotDuration', 'openTime', 'closeTime', 'minimumUsageMinutes', 'hourlyEveningStart', 'price', 'hourlyEveningRate', 'hourlyNextDayRate', 'hourlyNextEveningRate',
  'hourlyExternalDayRate', 'hourlyExternalEveningRate', 'hourlyExternalNextDayRate', 'hourlyExternalNextEveningRate', 'hourlyExternalWeekendDayRate', 'hourlyExternalWeekendEveningRate',
  'hourlyExternalWeekendNextDayRate', 'hourlyExternalWeekendNextEveningRate'];
const propertyId = Number(db.prepare("INSERT INTO properties (name) VALUES ('Gîte')").run().lastInsertRowid);
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Dehors', 'Client', 'dehors@example.test')").run().lastInsertRowid);
db.prepare('UPDATE resources SET quantity = 6, turnoverMinutes = 0, bookingHorizonMonths = 120 WHERE id = ?').run(bathId);

let visits = null;
const model = bookingsModule.create(db, { standaloneVatRate: () => 20, visits: () => visits });
visits = createVisitModel({ db, bookings: () => model });

function configure(resource, { free = 0 } = {}) {
  db.prepare(`UPDATE resources SET ${RESOURCE_COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...RESOURCE_COLUMNS.map((c) => resource[c] ?? (/^hourlyExternal(Weekend)?(Day|Evening)Rate$/.test(c) ? 0 : null)), bathId);
  db.prepare('DELETE FROM property_resource_prices WHERE resourceId = ?').run(bathId);
  db.prepare('INSERT INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (?, ?, NULL, ?)').run(propertyId, bathId, free);
  return { ...db.prepare('SELECT * FROM resources WHERE id = ?').get(bathId) };
}
const wipe = () => {
  db.prepare('DELETE FROM resource_bookings').run();
  db.prepare('DELETE FROM resource_booking_holds').run();
};
const rowOf = (id) => db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id);
const bodyOf = (resource, session, extra = {}) => ({
  resourceId: bathId, date: session.date, startTime: clock(session.start), endTime: clock(session.end), clientId, ...extra,
});

/** Every figure the readers give of one stored booking, in cents: `{ stored, preview, invoice, visit? }`, or the refusal text of one reader. */
function figuresOf(m, id, { visit }) {
  const row = rowOf(id);
  const preview = m.priceBooking({
    resourceId: bathId, bookingId: id, date: row.date, startTime: row.startTime, endTime: row.endTime, propertyId: row.propertyId, offeredMinutes: row.offeredMinutes,
  });
  const basis = m.invoiceBasis(id);
  const figures = { stored: cents(row.totalPrice), preview: preview.error ? `refused: ${preview.error}` : cents(preview.total), invoice: cents(basis.breakdown.total) };
  if (visit) {
    const saleId = row.saleRef ? Number(String(row.saleRef).split(':')[1]) : visits.ensureDocument(rowOf(id), { actor: 'user:1', stop: (refusal) => { throw new Error(JSON.stringify(refusal)); } });
    figures.visit = documentOf(saleId).lines.filter((line) => String(line.fulfilmentRef || '').startsWith(`hourly-slot:${id}`) && line.status !== 'cancelled').reduce((sum, line) => sum + line.totalCents, 0);
  }
  return figures;
}
const oneFigure = (figures) => Object.values(figures).every((value) => value === figures.stored);

/** I-b: one figure for every reader. */
function checkOneFigure(m, id, label, { visit }) {
  const figures = figuresOf(m, id, { visit });
  return oneFigure(figures) ? [] : [`I-b ${label}: ${JSON.stringify(figures)}`];
}

const MOVES = ['time', 'time off the grid', 'date', 'offered minutes', 'lodging on', 'lodging off'];
function moveBody(rnd, resource, row, move) {
  const slot = resource.slotDuration;
  const open = Number(resource.openTime.slice(0, 2)) * 60 + Number(resource.openTime.slice(3));
  const close = Number(resource.closeTime.slice(0, 2)) * 60 + Number(resource.closeTime.slice(3));
  const start = Number(row.startTime.slice(0, 2)) * 60 + Number(row.startTime.slice(3));
  const end = Number(row.endTime.slice(0, 2)) * 60 + Number(row.endTime.slice(3));
  const length = end - start;
  if (move === 'time') {
    const slots = Math.max(0, Math.floor((close - open - length) / slot));
    const at = open + rnd.int(0, slots) * slot;
    return { startTime: clock(at), endTime: clock(at + length) };
  }
  if (move === 'time off the grid') {
    const at = Math.min(close - length, start + (slot > 15 ? 15 : 5 * (rnd.int(1, 3)) + (slot === 5 ? 0 : 0)));
    return { startTime: clock(at), endTime: clock(at + length) };
  }
  if (move === 'date') return { date: rnd.pick(DATES) };
  if (move === 'offered minutes') return { offeredMinutes: rnd.pick([15, 30]) };
  if (move === 'lodging on') return { propertyId };
  return { propertyId: null };
}

/**
 * One random booking of `kind` ('outside' | 'lodging') through every operation, with I-b after each step and the refusals (I-c) judged on the way in.
 */
const STATS = { created: 0, refusedOnCreate: 0, moved: 0, refusedMove: 0, offered: 0 };
const HOOKS = { afterOffer: null };
function runBooking(m, rnd, resource, kind, violations) {
  const session = randomSession(rnd, resource, { onGrid: rnd.chance(0.5) });
  const label = (step) => `${kind} ${session.date} ${clock(session.start)}-${clock(session.end)} slot ${resource.slotDuration} evening ${resource.hourlyEveningStart} after ${step}`;
  const body = bodyOf(resource, session, kind === 'lodging' ? { propertyId } : {});
  const legacy = kind === 'outside of before';
  const draft = m.priceBooking({ ...body, resourceId: bathId });
  const created = m.createBooking(body);
  const unsold = (kind === 'outside' || legacy) && touchesUnsoldSlice(resource, session);
  if (draft.error || created.error) {
    // I-c on the stored half: the preview and the save refuse together, for the reason of an unsold slice, and nothing is written.
    if (Boolean(draft.error) !== Boolean(created.error) || (kind === 'outside' && !unsold && draft.code === 'BAND_NOT_SOLD')) violations.push(`I-c ${label('create')}: preview ${draft.error || 'ok'} / save ${created.error || 'ok'}`);
    STATS.refusedOnCreate += 1;
    return;
  }
  if (unsold) violations.push(`I-c ${label('create')}: an unsold slice was priced ${draft.total} €`);
  STATS.created += 1;
  const id = Number(created.id);
  if (legacy) {
    // Priced the way the release before priced it (the guests' flat rate off the grid), without the fact of the engine path.
    const before = head.priceBookingLines({ resource, startTime: body.startTime, endTime: body.endTime, external: true, engineRated: false, lodging: false, judgeBands: false });
    db.prepare('UPDATE resource_bookings SET engineRated = NULL, totalPrice = ? WHERE id = ?').run(before.total, id);
  } else if (cents(created.totalPrice) !== cents(draft.total)) violations.push(`I-b ${label('create')}: draft preview ${cents(draft.total)} vs created ${cents(created.totalPrice)}`);
  // First with no document (an outside booking that stays one, a lodging's), then with its visit document: both are real states of a booking.
  exercise(m, rnd, resource, id, label, { visit: false }, violations);
  exercise(m, rnd, resource, id, (step) => label(`${step} (with a document)`), { visit: true }, violations);
}

/**
 * The operations of a stored booking, I-b after each. `soldFigure` (cents) is the session total of the document the booking was sold on (I-e): every reader keeps returning it through every
 * save that does not move the booking.
 */
function exercise(m, rnd, resource, id, label, { visit, soldFigure = null }, violations) {
  const holds = (step, expected) => {
    const figures = figuresOf(m, id, { visit });
    if (!oneFigure(figures)) violations.push(`I-b ${label(step)}: ${JSON.stringify(figures)}`);
    else if (expected !== null && figures.stored !== expected) violations.push(`I-e ${label(step)}: the document says ${expected}, the booking reads ${JSON.stringify(figures)}`);
  };
  holds('create', soldFigure);
  const before = cents(rowOf(id).totalPrice);
  let saved = m.update(id, { notes: 'a note' });
  if (!saved.ok) violations.push(`${label('notes')}: refused ${saved.error}`);
  holds('notes-only save', soldFigure === null ? before : soldFigure);
  const row = rowOf(id);
  saved = m.update(id, {
    date: row.date, startTime: row.startTime, endTime: row.endTime, propertyId: row.propertyId, offeredMinutes: row.offeredMinutes, clientName: row.clientName, clientPhone: row.clientPhone, notes: row.notes,
    displayedTotal: row.totalPrice,
  });
  if (!saved.ok) violations.push(`${label('full resend')}: refused ${saved.error}`);
  holds('full resend', soldFigure === null ? before : soldFigure);
  // The operator offers the session at the visit (« Offrir »): the booking, the preview, the invoice and the document move together, and stay together through the moves below.
  if (visit && soldFigure === null && rnd.chance(0.4)) {
    const sessionLine = documentOf(Number(String(rowOf(id).saleRef).split(':')[1])).lines.find((line) => String(line.fulfilmentRef || '').startsWith(`hourly-slot:${id}`) && line.status !== 'cancelled');
    const wasStored = rowOf(id).totalPrice;
    if (sessionLine && visits.patchLine(rowOf(id), sessionLine.id, { offered: true }).ok) {
      STATS.offered += 1;
      if (HOOKS.afterOffer) HOOKS.afterOffer(id, wasStored);
      holds('offered at the visit', null);
    }
  }
  for (let step = 0; step < 2; step += 1) {
    const move = rnd.pick(MOVES);
    const was = rowOf(id);
    const wasFigures = figuresOf(m, id, { visit });
    const body = moveBody(rnd, resource, was, move);
    const stage = `move ${move}`;
    // What the screen shows for the move (the preview of the booking at its new place) is what the save then stores.
    const preview = m.priceBooking({
      resourceId: bathId, bookingId: id, date: body.date ?? was.date, startTime: body.startTime ?? was.startTime, endTime: body.endTime ?? was.endTime,
      propertyId: body.propertyId !== undefined ? body.propertyId : was.propertyId, offeredMinutes: body.offeredMinutes ?? was.offeredMinutes,
    });
    const moved = m.update(id, body);
    if (Boolean(preview.error) !== Boolean(moved.error) && moved.code !== 'BOOKING_INVOICED') violations.push(`I-b ${label(stage)}: the preview says ${preview.error || 'ok'} and the save ${moved.error || 'ok'}`);
    else if (!preview.error && !moved.error && cents(preview.total) !== cents(rowOf(id).totalPrice)) violations.push(`I-b ${label(stage)}: the preview of the move says ${cents(preview.total)}, the save stored ${cents(rowOf(id).totalPrice)}`);
    if (moved.error) {
      STATS.refusedMove += 1;
      const now = figuresOf(m, id, { visit });
      if (!oneFigure(now) || now.stored !== wasFigures.stored) violations.push(`I-b ${label(stage)}: a refused move changed a figure ${JSON.stringify(wasFigures)} -> ${JSON.stringify(now)}`);
    } else {
      STATS.moved += 1;
      holds(stage, null);
      const at = rowOf(id);
      const placed = { date: at.date, start: Number(at.startTime.slice(0, 2)) * 60 + Number(at.startTime.slice(3)), end: Number(at.endTime.slice(0, 2)) * 60 + Number(at.endTime.slice(3)) };
      if (!at.propertyId && !at.saleRef && touchesUnsoldSlice(resource, placed)) violations.push(`I-c ${label(stage)}: a move into an unsold slice was saved at ${at.totalPrice} €`);
    }
  }
}

function checkStored(m, rnd, scenarios) {
  const violations = [];
  for (let i = 0; i < scenarios; i += 1) {
    const resource = configure(randomResource(rnd), { free: rnd.pick([0, 30, 60]) });
    for (const kind of ['outside', 'outside', 'outside of before', 'lodging']) {
      try { runBooking(m, rnd, resource, kind, violations); } catch (err) { violations.push(`threw ${err.message}`); }
      wipe();
    }
  }
  return violations;
}

const campaigns = {};
for (const [slug, band] of [['jour', 'day'], ['soir', 'evening']]) {
  campaigns[slug] = shop.create({
    ...shop.hour, name: slug, slug, composition: { resourceId: bathId, band, minutes: 60, options: [] }, addOns: [`option:${shop.ids.drink}`], extraTimeMaxMinutes: 120, periods: ['week', 'weekend'],
  });
}
shop.settingsStore.set('leftoverDrinkArticleRef', `option:${shop.ids.drink}`);
const standardBath = (slot, evening = '19:00') => ({
  ...db.prepare('SELECT * FROM resources WHERE id = ?').get(bathId), slotDuration: slot, openTime: '10:00', closeTime: '22:00', minimumUsageMinutes: 60, hourlyEveningStart: evening, price: 25, hourlyEveningRate: 35,
  hourlyNextDayRate: null, hourlyNextEveningRate: null, hourlyExternalDayRate: 50, hourlyExternalEveningRate: 70, hourlyExternalNextDayRate: 45, hourlyExternalNextEveningRate: 63,
  hourlyExternalWeekendDayRate: 70, hourlyExternalWeekendEveningRate: 90, hourlyExternalWeekendNextDayRate: 60, hourlyExternalWeekendNextEveningRate: 80,
});
const holidays2026 = sdk.calendar.frenchPublicHolidays(Number(f.TUESDAY.slice(0, 4))).map((h) => h.date).filter((d) => d > f.TUESDAY);
const VOUCHER_DATES = [f.TUESDAY, f.FRIDAY, f.SATURDAY, holidays2026[0], addDay(holidays2026[0], -1)];
const VOUCHER_STARTS = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '18:00', '19:00', '20:00'];
// Sold on every slot and wherever the evening switch falls — on the slot grid or off it — as far as the engine can sell it (what it cannot sell is counted as skipped).
const SOLD_SLOTS = [30, 60, 120];
const SOLD_EVENINGS = ['19:00', '19:30', '19:15', '18:00'];
const sessionTotalOf = (id) => {
  const saleId = Number(String(rowOf(id).saleRef).split(':')[1]);
  return documentOf(saleId).lines.filter((line) => String(line.fulfilmentRef || '').startsWith(`hourly-slot:${id}`) && line.status !== 'cancelled').reduce((sum, line) => sum + line.totalCents, 0);
};
const SOLD = { voucher: 0, site: 0, skipped: 0, doubled: 0, extra: 0 };

/** A booking sold on a document by a voucher use (rule 17's doubled hour, a cheaper slot, extra time paid by card) — then every operation of the planning. */
async function runVoucher(m, rnd, violations) {
  const resource = configure(standardBath(rnd.pick(SOLD_SLOTS), rnd.pick(SOLD_EVENINGS)));
  const [slug, period] = rnd.pick([['jour', 'week'], ['jour', 'weekend'], ['soir', 'week'], ['soir', 'weekend']]);
  const date = rnd.pick(VOUCHER_DATES);
  const start = rnd.pick(VOUCHER_STARTS);
  const request = rnd.pick([{}, {}, { extraMinutes: 30 }, { extraMinutes: 60 }]);
  wipe();
  let voucher;
  try { voucher = shop.sell(slug, period); } catch (err) {
    // A campaign the engine cannot price on this resource (a one-hour voucher on a 120-minute slot, a band that does not fall on the slot grid) is not sold: nothing to judge.
    if (!/PRICE_UNAVAILABLE/.test(err.message)) throw err;
    SOLD.skipped += 1;
    SOLD.unsellable = (SOLD.unsellable || 0) + 1;
    return;
  }
  const recap = shop.quoteOf(voucher, date, start, request);
  if (!recap.ok) { SOLD.skipped += 1; SOLD[`vq:${recap.code}`] = (SOLD[`vq:${recap.code}`] || 0) + 1; return; }
  const confirmed = await shop.confirm(voucher, date, start, request);
  if (!confirmed.ok) { SOLD.skipped += 1; SOLD[`vc:${confirmed.code}`] = (SOLD[`vc:${confirmed.code}`] || 0) + 1; return; }
  if (confirmed.data && confirmed.data.payUrl) {
    const use = db.prepare('SELECT * FROM gift_voucher_uses ORDER BY id DESC LIMIT 1').get();
    shop.api.useService.paid({ ref: use.id, linkId: use.linkId, amountCents: use.dueCents });
    await new Promise((resolve) => setImmediate(resolve));
  }
  const made = db.prepare('SELECT id FROM resource_bookings ORDER BY id DESC LIMIT 1').get();
  if (!made) { SOLD.skipped += 1; return; }
  SOLD.voucher += 1;
  SOLD[`slot${resource.slotDuration}`] = (SOLD[`slot${resource.slotDuration}`] || 0) + 1;
  if (!resource.hourlyEveningStart || Number(resource.hourlyEveningStart.slice(3)) % resource.slotDuration) SOLD.offGridEvening = (SOLD.offGridEvening || 0) + 1;
  const id = Number(made.id);
  const span = (row) => (Number(row.endTime.slice(0, 2)) * 60 + Number(row.endTime.slice(3))) - (Number(row.startTime.slice(0, 2)) * 60 + Number(row.startTime.slice(3)));
  if (span(rowOf(id)) >= 120 + (request.extraMinutes || 0)) SOLD.doubled += 1;
  if (request.extraMinutes) SOLD.extra += 1;
  const label = (step) => `voucher ${slug}-${period} ${date} ${start} ${JSON.stringify(request)} slot ${resource.slotDuration} (${rowOf(id).startTime}-${rowOf(id).endTime}) after ${step}`;
  exercise(m, rnd, resource, id, label, { visit: true, soldFigure: sessionTotalOf(id) }, violations);
}

/** A session of the website (« Mon bain », sold by `bookOutside`): the engine's line, the sale, the booking. */
function runSite(m, rnd, violations) {
  const resource = configure(standardBath(rnd.pick(SOLD_SLOTS), rnd.pick(SOLD_EVENINGS)));
  const date = rnd.pick(DATES);
  const minutes = rnd.pick([60, 120]);
  const startMinutes = rnd.pick([600, 660, 720, 840, 1080, 1140]);
  const start = clock(startMinutes);
  wipe();
  const offer = shop.offerOfBath.offer;
  const quoted = offer.quote({
    resourceId: bathId, date, start, coveredBand: startMinutes >= Number(resource.hourlyEveningStart.slice(0, 2)) * 60 + Number(resource.hourlyEveningStart.slice(3)) ? 'evening' : 'day', coveredMinutes: minutes, coveredPeriod: 'week',
  });
  if (!quoted.ok) { SOLD.skipped += 1; SOLD[`q:${quoted.code}`] = (SOLD[`q:${quoted.code}`] || 0) + 1; return; }
  const booked = offer.bookOutside({
    resourceId: bathId, date, start, end: clock(startMinutes + minutes), customer: { name: 'Site Client', email: 'site.client@example.test' }, fulfilments: [{ ...quoted.session.line, role: 'session' }], lines: [], tenders: [], channel: 'site',
    acceptedTotalCents: quoted.session.totalCents,
  });
  if (!booked.ok) { SOLD.skipped += 1; SOLD[`b:${booked.code}`] = (SOLD[`b:${booked.code}`] || 0) + 1; return; }
  SOLD.site += 1;
  SOLD[`slot${resource.slotDuration}`] = (SOLD[`slot${resource.slotDuration}`] || 0) + 1;
  if (Number(resource.hourlyEveningStart.slice(3)) % resource.slotDuration) SOLD.offGridEvening = (SOLD.offGridEvening || 0) + 1;
  const id = Number(booked.bookingId);
  const label = (step) => `site ${date} ${start}+${minutes} slot ${resource.slotDuration} after ${step}`;
  exercise(m, rnd, resource, id, label, { visit: true, soldFigure: sessionTotalOf(id) }, violations);
}

async function checkSold(m, rnd, scenarios) {
  const violations = [];
  for (let i = 0; i < scenarios; i += 1) {
    try {
      if (i % 2 === 0) await runVoucher(m, rnd, violations); else runSite(m, rnd, violations);
    } catch (err) { violations.push(`threw ${err.stack.split('\n').slice(0, 3).join(' | ')}`); }
    wipe();
  }
  return violations;
}

test('I-e — a booking sold on a document (a voucher use with its offered hour and paid extra time, a website session) keeps the document\'s session figure on every reader and every save that does not move it', async () => {
  const violations = await checkSold(model, generator(11), 120);
  assert.ok(SOLD.voucher > 20 && SOLD.site > 20 && SOLD.doubled > 0 && SOLD.extra > 0 && SOLD.slot30 > 0 && SOLD.slot60 > 0 && SOLD.slot120 > 0 && SOLD.offGridEvening > 0, JSON.stringify(SOLD));
  assert.deepEqual(violations.slice(0, 8), []);
});

test('I-e negative control — a save that re-prices the sold session at full price (the former behaviour) is caught', async () => {
  const repricing = {
    ...model,
    update: (id, body) => {
      const out = model.update(id, body);
      if (out.ok && Object.keys(body).length === 1 && body.notes) {
        const row = rowOf(id);
        db.prepare('UPDATE resource_bookings SET totalPrice = ? WHERE id = ?').run(cents(row.totalPrice) / 100 + 45, id);
      }
      return out;
    },
  };
  const violations = await checkSold(repricing, generator(11), 20);
  assert.ok(violations.some((v) => v.startsWith('I-')), 'the harness must notice a sold booking re-priced by a notes-only save');
});

test('I-b — preview, stored total, visit session line and invoice basis are one figure through create, notes-only save, full resend and every kind of move', () => {
  const violations = checkStored(model, generator(7), 120);
  assert.ok(STATS.created > 100 && STATS.moved > 100 && STATS.offered > 10, JSON.stringify(STATS));
  assert.deepEqual(violations.slice(0, 8), []);
});

test('I-c negative control (stored half) — a preview that never refuses while the save does is caught', () => {
  const lenient = { ...model, priceBooking: (draft, options) => { const out = model.priceBooking(draft, options); return out.error ? { total: 0, lines: [], bands: [] } : out; } };
  assert.ok(checkStored(lenient, generator(7), 60).some((v) => v.startsWith('I-c')));
});

test('I-b negative control — a reader that drifts by a cent (or a save that rewrites the total) is caught', () => {
  const drifting = { ...model, invoiceBasis: (id) => { const basis = model.invoiceBasis(id); return { ...basis, breakdown: { ...basis.breakdown, total: basis.breakdown.total + 0.01 } }; } };
  assert.ok(checkStored(drifting, generator(7), 10).length > 0);
  const rewriting = { ...model, update: (id, body) => { const out = model.update(id, body); if (out.ok && Object.keys(body).length === 1 && body.notes) db.prepare('UPDATE resource_bookings SET totalPrice = totalPrice + 5 WHERE id = ?').run(id); return out; } };
  assert.ok(checkStored(rewriting, generator(7), 10).length > 0);
});

test('I-b negative control — a booking offered at the visit whose stored total is left behind, and a preview of a move that is not what the save stores, are caught', () => {
  HOOKS.afterOffer = (id, wasStored) => db.prepare('UPDATE resource_bookings SET totalPrice = ? WHERE id = ?').run(wasStored, id);
  try {
    assert.ok(checkStored(model, generator(7), 40).some((v) => /offered at the visit/.test(v)), 'a stale stored total after « Offrir » is noticed');
  } finally { HOOKS.afterOffer = null; }
  const previewDrifts = { ...model, priceBooking: (draft, options) => { const out = model.priceBooking(draft, options); return draft.bookingId && !out.error ? { ...out, total: out.total + 0.01 } : out; } };
  assert.ok(checkStored(previewDrifts, generator(7), 20).some((v) => /preview of the move/.test(v)), 'a preview of a move that differs from the save is noticed');
});
