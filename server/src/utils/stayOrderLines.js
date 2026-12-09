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
const { storedMidStayLines } = require('./midStayExtras');
const { normalizeOccurrences } = require('./cardOccurrences');
const { roundMoneyOrZero: round2 } = require('./pricing/money');

const database = () => require('../database');
const stayComposers = () => require('./stayComposers');
const reservations = () => require('../models/reservationsModel');

const minutesOf = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : 0;
};
const sessionsHours = (sessions) => round2((sessions || [])
  .reduce((sum, s) => sum + Math.max(0, minutesOf(s.end) - minutesOf(s.start)), 0) / 60);

const partyOf = (body) => Math.max(0, (Number(body.adults) || 0) + (Number(body.teens) || 0) + (Number(body.children) || 0));

function autoEnabledIds(db) {
  return new Set(db.prepare('SELECT id FROM options WHERE COALESCE(autoEnabled, 0) = 1').all().map((o) => Number(o.id)));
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
  return new Map(db.prepare(`SELECT id, priceType, stayWide FROM options WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids)
    .map((row) => [Number(row.id), row]));
}

/** Composed-stay-guest-lifecycle rule 5 — whether the stay is composed, read once per sale and handed to the functions below. */
// `leadPersons`: the people placed at the lead property — what a breakfast line holding no count of its own serves there (rule 3).
function composedScope(db, reservationId) {
  if (!stayComposers().composes(db, Number(reservationId))) return { composed: false };
  const row = reservations().getRow(Number(reservationId));
  const { storedEngineInput } = require('./storedReservationQuote');
  const loaded = row ? require('../models/pricingInputModel').load(storedEngineInput(db, row)) : null;
  const placed = loaded && !loaded.error && loaded.composedStay && Array.isArray(loaded.composedStay.optionProperties)
    ? loaded.composedStay.optionProperties.find((entry) => Number(entry.propertyId) === Number(row.propertyId)) : null;
  return { composed: true, leadPersons: placed ? Number(placed.persons) || 0 : 0 };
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

// Composed-stay-guest-lifecycle rule 3 — a morning the order takes for the party is held by ONE line, or its people are billed twice. Another breakfast line of the stay
// gives it up; a line it would leave empty cannot be removed from a stay in progress, so it keeps the morning (raised to the party, at the order's hour) and the
// order's own line does not add it. → `{ options, kept }`, `kept` being the mornings left on such a line.
function releaseMornings(options, keep, line) {
  const taken = new Set(line.mornings);
  const kept = new Set();
  const released = options.map((o, i) => {
    if (i === keep || Number(o.optionId) !== Number(line.id) || !o.cardOccurrences) return o;
    const occurrences = normalizeOccurrences(o.cardOccurrences);
    const left = occurrences.filter((occ) => !taken.has(occ.date));
    if (left.length === occurrences.length) return o;
    if (!left.length) {
      occurrences.forEach((occ) => kept.add(occ.date));
      return { ...o, cardOccurrences: occurrences.map((occ) => ({ ...occ, time: line.time })), cardPersons: Math.max(Number(o.cardPersons) || 0, Number(line.persons)) };
    }
    return { ...o, cardOccurrences: left, quantity: Math.max(0, (Number(o.quantity) || 0) - (occurrences.length - left.length)) };
  });
  return { options: released, kept };
}

// A line the order adds mornings to for `persons` people: the stay's own scoped line serving exactly that count when there is one (one line per persons count,
// never one per order), else a new scoped line.
function addToPersonsLine(options, skip, { line, dates, persons }, { body, row, scope, nextLineId }) {
  const wide = Boolean(row && Number(row.stayWide) === 1);
  const serves = (o) => (o.cardPersons != null ? Number(o.cardPersons) : Number(scope && scope.leadPersons) || 0);
  const at = options.findIndex((o, i) => i !== skip && Number(o.optionId) === Number(line.id) && o.cardOccurrences
    && (wide ? o.stayWide : !o.stayWide && isLeadLine(o, body)) && serves(o) === persons);
  const stored = at >= 0 ? normalizeOccurrences(options[at].cardOccurrences) : [];
  const added = normalizeOccurrences(dates.filter((date) => !stored.some((o) => o.date === date)).map((date) => ({ date, time: line.time })));
  if (at < 0) {
    options.push(appendedLine(nextLineId, {
      optionId: Number(line.id), quantity: added.length, cardOccurrences: added, cardPersons: persons, ...scopeFields(body, row, scope),
    }));
    return;
  }
  const merged = normalizeOccurrences([...stored, ...added]);
  options[at] = { ...options[at], cardOccurrences: merged, cardPersons: persons, quantity: Math.max(Number(options[at].quantity) || 0, merged.length) };
}

function withBreakfast(body, line, row, nextLineId = () => null, scope = null) {
  const composed = Boolean(scope && scope.composed);
  const index = breakfastIndexOf(body.options, line, body, scope);
  const { options, kept } = composed ? releaseMornings(body.options, index, line) : { options: body.options.slice(), kept: new Set() };
  const mornings = line.mornings.filter((date) => !kept.has(date));
  if (!mornings.length) return { ...body, options };
  const stored = index >= 0 ? normalizeOccurrences(options[index].cardOccurrences || []) : [];
  const chosen = new Set(mornings);
  // A morning the order names takes its hour; the others keep theirs (guest-app rule 27bis), a prepared one its flag.
  const merged = normalizeOccurrences([
    ...stored.filter((o) => !chosen.has(o.date)),
    ...stored.filter((o) => chosen.has(o.date) && o.done).map((o) => ({ ...o, time: line.time })),
    ...mornings.filter((date) => !stored.some((o) => o.date === date && o.done)).map((date) => ({ date, time: line.time })),
  ]);
  const served = index >= 0 ? (options[index].cardPersons != null ? Number(options[index].cardPersons) : (scope && Number(scope.leadPersons)) || 0) : 0;
  // Composed-stay-guest-lifecycle rule 3 — `cardPersons` is line-wide, so a morning already on a line keeps the persons it was sold for, and the line is never lowered
  // (a held or arrival-frozen line would refuse it): a line holding a morning outside the order is not raised. The people the order adds to a morning the line holds
  // (asked - served) and the mornings the line does not hold (all the people asked) go to scoped lines of their own, joining a line that already serves that count.
  const outside = index >= 0 && composed && Number(line.persons) > served && stored.some((o) => !chosen.has(o.date) || o.done);
  if (outside) {
    const onLine = new Set(stored.map((o) => o.date));
    const prepared = new Set(stored.filter((o) => o.done).map((o) => o.date));
    const extra = mornings.filter((date) => onLine.has(date) && !prepared.has(date));
    const fresh = mornings.filter((date) => !onLine.has(date));
    const put = (dates, persons) => {
      if (dates.length) addToPersonsLine(options, index, { line, dates, persons }, { body, row, scope, nextLineId });
    };
    put(extra, Number(line.persons) - served);
    put(fresh, Number(line.persons));
  } else if (index >= 0) {
    // A line with no mornings placed yet keeps its quantity: the order places mornings, it never lowers what the stay
    // already holds (an arrival-frozen or included line would refuse, or re-bill, a lower one).
    const quantity = Math.max(Number(options[index].quantity) || 0, merged.length);
    // On a composed stay the one line serves the whole party: a line serving fewer people (its own count, or the lead's placed people when it follows the party) is raised to what the order asks.
    const raised = composed && Number(line.persons) > served ? { cardPersons: Number(line.persons) } : {};
    options[index] = {
      ...options[index], quantity, cardOccurrences: merged, ...raised,
    };
  } else {
    // The stay's first breakfast line is a new line like any sale's (rule 96): numbered, routed by the seller (the arrival complement before the arrival).
    options.push(appendedLine(nextLineId, {
      optionId: Number(line.id), quantity: merged.length, cardOccurrences: merged, cardPersons: Number(line.persons), ...scopeFields(body, row, scope),
    }));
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

/** The persons a stored line serves: its own count, else the party it follows. */
const servedBy = (line, body) => (line && line.cardPersons != null ? Number(line.cardPersons) : partyOf(body));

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
      const left = scope && scope.composed ? Math.max(1, partyOf(next)) : (stored ? servedBy(stored, next) : ceiling);
      if (asked > left) return { key, left };
    } else if (line.kind === 'option' && row && String(row.priceType) === 'per_person') {
      const served = held.reduce((sum, o) => sum + servedBy(o, next), 0);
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
