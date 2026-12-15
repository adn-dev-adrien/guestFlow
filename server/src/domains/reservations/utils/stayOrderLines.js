/**
 * The lines an order or a sale adds to a stay, as the fiche's PUT body carries them (specs/pricing/pricing-components.md §3.F, rules 13, 85; the removal
 * of `midStayOrderCommit`, C30). `extraSale` prices and writes through them; nothing here writes.
 *
 *   storedBody(reservationId)            → the fiche's PUT body for the stored stay, or null when it is not a live reservation
 *   optionRows(db, lines)                → the catalogue rows (`id`, `priceType`, `stayWide`) of the option lines
 *   composedScope(db, reservationId)     → `{ composed }`: whether the stay is one a plugin composes over several properties
 *   mergeOrderLines(body, lines, rows, nextLineId?, scope?) → the body with the lines appended
 *   personsRefusal(body, lines, rows, scope?) → 409 `ORDER_PERSONS_EXCEEDED` `{ status, body }`, or null
 *   remainderByKey(row) / deltaOf(before, after) → what a save added to the end-of-stay complement per line key
 *
 * `lines` — already judged by the seller (what is sold, the slots, the mornings):
 *   { kind: 'option', id, quantity }                       a unit, or one more person on a per-person option
 *   { kind: 'breakfast', id, mornings: [date], time, persons }   the mornings and hour of the breakfast line
 *   { kind: 'resource', id, quantity?, sessions?: [{ date, start, end, equipment? }] }
 *
 * Persons (plugins-phase-1-sdk.md rule 47 reading of 2026-11-10, audit R36-M-H1): the engine serves a per-person line at most
 * max(1, party, the lodging's capacity) persons, so persons ordered beyond what is left would be delivered and never
 * billed. Such an order is refused before anything is priced: 409 `ORDER_PERSONS_EXCEEDED` with `{ key, left }` —
 * a per-person option whose persons (the stay's line and this one) exceed the ceiling, and a
 * breakfast asking more persons than its line already serves (that line keeps its persons, guest-app rule 27bis).
 *
 * A composed stay (specs/reservations/composed-stay-guest-lifecycle.md rules 3, 4): every line a sale adds is scoped — `stayWide` for a stay-wide article, else
 * the lead property's (`body.propertyId`) — so the engine prices it like the fiche does; a breakfast is ONE line for the whole party (the stay-wide line, else the
 * lead's, else a new one on the lead) and its persons are capped at the party, never at one property's line.
 */

const { toUpdateBody } = require('./reservationUpdateBody');
const { storedMidStayLines } = require('../../pricing/utils/midStayExtras');
const { normalizeOccurrences } = require('./cardOccurrences');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');

const database = () => require('../../../database');
const stayComposers = () => require('../../catalogue/utils/stayComposers');
const reservations = () => require('../models/reservationsModel');
const stayOrderLinesModel = require('../models/stayOrderLinesModel');

const minutesOf = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : 0;
};
const sessionsHours = (sessions) => round2((sessions || [])
  .reduce((sum, s) => sum + Math.max(0, minutesOf(s.end) - minutesOf(s.start)), 0) / 60);

const partyOf = (body) => Math.max(0, (Number(body.adults) || 0) + (Number(body.teens) || 0) + (Number(body.children) || 0));

function autoEnabledIds(db) {
  return new Set(stayOrderLinesModel.listOptions(db).map((o) => Number(o.id)));
}

/** The fiche's PUT body for the stored stay, or null when it is not a live reservation. */
function storedBody(reservationId) {
  const current = reservations().getByIdWithDetails(Number(reservationId));
  if (!current || current.kind !== 'reservation') return null;
  return toUpdateBody(current, autoEnabledIds(database()));
}

function optionRows(db, lines) {
  const ids = [...new Set(lines.filter((l) => l.kind !== 'resource').map((l) => Number(l.id)))];
  if (!ids.length) return new Map();
  return new Map(stayOrderLinesModel.listOptionsById(db, ids.map(() => '?').join(', '), ...ids)
    .map((row) => [Number(row.id), row]));
}

/** Composed-stay-guest-lifecycle rule 5 — whether the stay is composed, read once per sale and handed to the functions below. */
// `placedPersons`: propertyId → the people placed there — what a breakfast line holding no count of its own serves on its own property (rule 3).
function composedScope(db, reservationId) {
  if (!stayComposers().composes(db, Number(reservationId))) return { composed: false };
  const row = reservations().getRow(Number(reservationId));
  const { storedEngineInput } = require('./storedReservationQuote');
  const loaded = row ? require('../models/pricingInputModel').load(storedEngineInput(db, row)) : null;
  const entries = loaded && !loaded.error && loaded.composedStay && Array.isArray(loaded.composedStay.optionProperties) ? loaded.composedStay.optionProperties : [];
  return { composed: true, placedPersons: new Map(entries.map((entry) => [Number(entry.propertyId), Number(entry.persons) || 0])) };
}

const isLeadLine = (o, body) => o.propertyId == null || Number(o.propertyId) === Number(body.propertyId);

// Rule 4 — the scope a sold line carries on a composed stay: the whole stay for a stay-wide article, else the lead property.
const scopeFields = (body, row, scope) => {
  if (!scope || !scope.composed) return {};
  return row && Number(row.stayWide) === 1 ? { stayWide: true } : { propertyId: Number(body.propertyId) };
};

// Rule 3 — the line a breakfast joins: the stay's first on a plain stay; on a composed one the stay-wide line, else the lead's, else none.
function breakfastIndexOf(options, line, body, scope) {
  const held = (o) => Number(o.optionId) === Number(line.id);
  if (!scope || !scope.composed) return options.findIndex(held);
  const wide = options.findIndex((o) => held(o) && o.stayWide);
  return wide >= 0 ? wide : options.findIndex((o) => held(o) && !o.stayWide && isLeadLine(o, body));
}

// The persons the ENGINE bills a breakfast line for (pricing/steps/extras.js `stayOf`): its own count, else — on a line scoped to a property — the people placed on THAT
// property, else the whole party (an unscoped or stay-wide line, whatever the composition's mode).
const scopedToProperty = (o) => o.propertyId != null && o.propertyId !== '' && !o.stayWide;
const servedBy = (o, body, scope) => {
  if (o.cardPersons != null) return Number(o.cardPersons);
  const placed = scopedToProperty(o) && scope && scope.placedPersons ? scope.placedPersons.get(Number(o.propertyId)) : undefined;
  return placed !== undefined ? placed : partyOf(body);
};

// A line the order adds mornings to for `persons` people: the stay's own scoped line serving exactly that count and holding none of those mornings (one line per
// persons count, never one per order), else a new scoped line.
function addToPersonsLine(options, { line, dates, persons }, { body, row, scope, nextLineId }) {
  const wide = Boolean(row && Number(row.stayWide) === 1);
  const at = options.findIndex((o) => Number(o.optionId) === Number(line.id) && o.cardOccurrences
    && (wide ? o.stayWide : !o.stayWide && isLeadLine(o, body)) && servedBy(o, body, scope) === persons
    && !normalizeOccurrences(o.cardOccurrences).some((occ) => dates.includes(occ.date)));
  const added = normalizeOccurrences(dates.map((date) => ({ date, time: line.time })));
  if (at < 0) {
    options.push(appendedLine(nextLineId, {
      optionId: Number(line.id), quantity: added.length, cardOccurrences: added, cardPersons: persons, ...scopeFields(body, row, scope),
    }));
    return;
  }
  const merged = normalizeOccurrences([...normalizeOccurrences(options[at].cardOccurrences), ...added]);
  options[at] = { ...options[at], cardOccurrences: merged, cardPersons: persons, quantity: Math.max(Number(options[at].quantity) || 0, merged.length) };
}

// Composed-stay-guest-lifecycle rule 3 — the breakfast of a composed stay is the PARTY's, and a morning is billed for the people the stay serves it to, whatever the lines
// it sits on: the people already served on a morning are the sum over every breakfast line holding it, the order bills only what is missing (asked - served), and
// nothing already held is ever lowered (a held or arrival-frozen line would refuse it). A morning named again takes its new hour on every line holding it.
function withComposedBreakfast(body, line, row, nextLineId, scope) {
  const context = { body, row, scope, nextLineId };
  const asked = Number(line.persons);
  const chosen = new Set(line.mornings);
  const index = breakfastIndexOf(body.options, line, body, scope);
  const isHeld = (o) => Number(o.optionId) === Number(line.id) && o.cardOccurrences;
  const retimed = body.options.map((o) => (isHeld(o)
    ? { ...o, cardOccurrences: normalizeOccurrences(o.cardOccurrences).map((occ) => (chosen.has(occ.date) ? { ...occ, time: line.time } : occ)) }
    : o));
  const options = retimed;
  const servedOn = new Map();
  const prepared = new Set();
  options.forEach((o) => {
    if (!isHeld(o)) return;
    const served = servedBy(o, body, scope);
    normalizeOccurrences(o.cardOccurrences).forEach((occ) => {
      servedOn.set(occ.date, (servedOn.get(occ.date) || 0) + served);
      if (occ.done) prepared.add(occ.date);
    });
  });
  const holds = (o, date) => normalizeOccurrences(o.cardOccurrences || []).some((occ) => occ.date === date);
  const mornings = line.mornings.filter((date) => !prepared.has(date));
  const stored = index >= 0 ? normalizeOccurrences(options[index].cardOccurrences || []) : [];
  const served = index >= 0 ? servedBy(options[index], body, scope) : 0;
  const alone = index >= 0 && !stored.some((o) => !chosen.has(o.date) || o.done)
    && !mornings.some((date) => options.some((o, i) => i !== index && isHeld(o) && holds(o, date)));
  // Only when the order asks at least the persons the line serves: a smaller order never bills its new mornings for the line's persons (privatization-7), they go on a line of their own.
  if (alone && asked >= served) {
    // The line holds nothing outside the order: it is the party's line, raised to the persons asked and given the new mornings (a line with no mornings placed keeps its quantity).
    const merged = normalizeOccurrences([...stored, ...mornings.filter((date) => !stored.some((o) => o.date === date)).map((date) => ({ date, time: line.time }))]);
    options[index] = {
      ...options[index], quantity: Math.max(Number(options[index].quantity) || 0, merged.length), cardOccurrences: merged, ...(asked > served ? { cardPersons: asked } : {}),
    };
    return { ...body, options };
  }
  const byMissing = new Map();
  mornings.forEach((date) => {
    const missing = asked - (servedOn.get(date) || 0);
    if (missing > 0) byMissing.set(missing, [...(byMissing.get(missing) || []), date]);
  });
  byMissing.forEach((dates, missing) => addToPersonsLine(options, { line, dates, persons: missing }, context));
  return { ...body, options };
}

function withBreakfast(body, line, row, nextLineId = () => null, scope = null) {
  if (scope && scope.composed) return withComposedBreakfast(body, line, row, nextLineId, scope);
  const options = body.options.slice();
  const index = breakfastIndexOf(options, line, body, scope);
  const stored = index >= 0 ? normalizeOccurrences(options[index].cardOccurrences || []) : [];
  const chosen = new Set(line.mornings);
  // A morning the order names takes its hour; the others keep theirs (guest-app rule 27bis), a prepared one its flag.
  const merged = normalizeOccurrences([
    ...stored.filter((o) => !chosen.has(o.date)),
    ...stored.filter((o) => chosen.has(o.date) && o.done).map((o) => ({ ...o, time: line.time })),
    ...line.mornings.filter((date) => !stored.some((o) => o.date === date && o.done)).map((date) => ({ date, time: line.time })),
  ]);
  if (index >= 0) {
    // A line with no mornings placed yet keeps its quantity: the order places mornings, it never lowers what the stay
    // already holds (an arrival-frozen or included line would refuse, or re-bill, a lower one).
    options[index] = { ...options[index], quantity: Math.max(Number(options[index].quantity) || 0, merged.length), cardOccurrences: merged };
  } else {
    // The stay's first breakfast line is a new line like any sale's (rule 96): numbered, routed by the seller (the arrival complement before the arrival).
    options.push(appendedLine(nextLineId, { optionId: Number(line.id), quantity: merged.length, cardOccurrences: merged, cardPersons: Number(line.persons) }));
  }
  return { ...body, options };
}

// Rule 13 / 85: what an order sells is a line of its own, never added to the line the stay already holds. `nextLineId()` is the number
// the line is priced and written under (null for a simulation that is never written).
const appendedLine = (nextLineId, fields) => {
  const lineId = nextLineId();
  return { ...fields, newLine: true, ...(lineId != null ? { lineId } : {}) };
};

function withOption(body, line, row, nextLineId, scope = null) {
  const options = body.options.slice();
  const quantity = Number(line.quantity);
  // A per-person option counts the people it serves (specs/options/non-card-option-served-persons.md rule 12).
  // A new sale is billed whatever the article's other lines are: « offert » is the line's own (it never follows the article's set).
  const own = { ...(line.noFreeUnits ? { noFreeUnits: true } : {}), ...scopeFields(body, row, scope) };
  if (row && String(row.priceType) === 'per_person') options.push(appendedLine(nextLineId, { optionId: Number(line.id), quantity: 1, cardPersons: quantity, offered: false, ...own }));
  else options.push(appendedLine(nextLineId, { optionId: Number(line.id), quantity, offered: false, ...own }));
  return { ...body, options };
}

function withResource(body, line, nextLineId) {
  const sessions = Array.isArray(line.sessions) ? line.sessions.map((s) => ({ date: s.date, start: s.start, end: s.end, ...(Number(s.equipment) > 0 ? { equipment: Number(s.equipment) } : {}) })) : [];
  const added = sessions.length ? sessionsHours(sessions) : Number(line.quantity || 0);
  // Guest-app rule 82 — hours the stay already holds and has not placed are placed first: the sessions join that line, which sells nothing more.
  if (line.placeOnHeld) {
    const index = body.resources.findIndex((r) => Number(r.resourceId) === Number(line.id)
      && round2(Number(r.quantity || 0) - sessionsHours(r.sessions || [])) >= added);
    if (index >= 0) {
      const resources = body.resources.slice();
      resources[index] = { ...resources[index], sessions: [...(resources[index].sessions || []), ...sessions] };
      return { ...body, resources };
    }
  }
  // Loop r3 R3-2 — the rank origin travels on the line's earliest session, the one the engine ranks from, so the stored row (and every re-read of it: fiche re-save, arrival SAS) prices the evening as the order did.
  const rankAfterMinutes = Number(line.rankAfterMinutes) > 0 ? Number(line.rankAfterMinutes) : 0;
  const first = rankAfterMinutes > 0 ? sessions.reduce((best, s, i) => (best < 0 || `${s.date}T${s.start}` < `${sessions[best].date}T${sessions[best].start}` ? i : best), -1) : -1;
  const ranked = sessions.map((s, i) => (i === first ? { ...s, rankAfterMinutes } : s));
  return { ...body, resources: [...body.resources, appendedLine(nextLineId, {
    resourceId: Number(line.id), quantity: added, offered: false, inComplement: 0, sessions: ranked, ...(rankAfterMinutes > 0 ? { rankAfterMinutes } : {}),
  })] };
}

/** The most persons a per-person line of the stay can serve: `pricing.resolveServedPersons`'s own ceiling. */
function personsCeiling(body, maxGuests) {
  return Math.max(1, partyOf(body), Number(maxGuests) > 0 ? Math.floor(Number(maxGuests)) : 0);
}

/** The persons a stored line serves on a plain stay: its own count, else the party it follows. */
const plainServed = (line, body) => (line && line.cardPersons != null ? Number(line.cardPersons) : partyOf(body));

/**
 * Pure — the first order line asking more persons than the stay can still be served, `{ key, left }`, or null.
 * Read on the body BEFORE the line is merged.
 */
function personsShortfall(body, lines, rows, maxGuests, scope = null) {
  const ceiling = personsCeiling(body, maxGuests);
  let next = { ...body, options: (body.options || []).slice(), resources: (body.resources || []).slice() };
  for (const line of lines || []) {
    const key = `opt:${Number(line.id)}`;
    const held = next.options.filter((o) => Number(o.optionId) === Number(line.id));
    const stored = line.kind === 'breakfast' ? next.options[breakfastIndexOf(next.options, line, next, scope)] : held[0];
    const row = rows.get(Number(line.id));
    if (line.kind === 'breakfast') {
      const asked = Number(line.persons) || 0;
      // Rule 3 — on a composed stay the breakfast is the party's, whatever the line it joins serves.
      const left = scope && scope.composed ? Math.max(1, partyOf(next)) : (stored ? plainServed(stored, next) : ceiling);
      if (asked > left) return { key, left };
    } else if (line.kind === 'option' && row && String(row.priceType) === 'per_person') {
      const served = held.reduce((sum, o) => sum + plainServed(o, next), 0);
      if (served + Number(line.quantity) > ceiling) return { key, left: Math.max(0, ceiling - served) };
    }
    next = mergeOrderLines(next, [line], rows, () => null, scope);
  }
  return null;
}

function personsRefusal(body, lines, rows, scope = null) {
  const capacity = reservations().getPropertyCapacity(Number(body.propertyId)) || {};
  const short = personsShortfall(body, lines, rows, capacity.maxGuests, scope);
  if (!short) return null;
  return {
    status: 409,
    body: {
      error: 'Plus assez de personnes à servir pour cet article.', code: 'ORDER_PERSONS_EXCEEDED', key: short.key, left: short.left,
    },
  };
}

/**
 * The fiche body with the order's lines appended — each unit or resource line is a NEW line of its own (rules 13, 85), numbered by `nextLineId(table)`
 * (default: unnumbered, for a simulation that is never written). A breakfast keeps merging into the stay's breakfast line: its mornings are
 * the stay's slots, a morning named again is the same morning with a new hour, not a second sale.
 */
function mergeOrderLines(body, lines, rows = new Map(), nextLineId = () => null, scope = null) {
  return (lines || []).reduce((next, line) => {
    if (line.kind === 'resource') return withResource(next, line, () => nextLineId('reservation_resources'));
    if (line.kind === 'breakfast') return withBreakfast(next, line, rows.get(Number(line.id)), () => nextLineId('reservation_options'), scope);
    return withOption(next, line, rows.get(Number(line.id)), () => nextLineId('reservation_options'), scope);
  }, { ...body, options: (body.options || []).slice(), resources: (body.resources || []).slice() });
}

function remainderByKey(row) {
  const byKey = new Map();
  storedMidStayLines(row && row.endOfStayComplementDetail).forEach((line) => {
    if (!line.key) return;
    byKey.set(line.key, round2((byKey.get(line.key) || 0) + Number(line.amount || 0)));
  });
  return byKey;
}

function deltaOf(before, after) {
  const byKey = {};
  const keys = new Set([...before.keys(), ...after.keys()]);
  keys.forEach((key) => {
    const amount = round2((after.get(key) || 0) - (before.get(key) || 0));
    if (amount > 0) byKey[key] = amount;
  });
  const total = round2(Object.values(byKey).reduce((sum, n) => sum + n, 0));
  return { byKey, total };
}

module.exports = {
  mergeOrderLines, storedBody, optionRows, composedScope, personsRefusal, remainderByKey, deltaOf,
};
