/**
 * The equipment per person of a hosted stay's sessions (specs/resources/per-person-equipment.md rules 18-20). Each session of a resource that has an equipment article
 * carries a count (`equipment`, 0 when missing). The stay's equipment is two kinds of option rows of the article:
 *   - the MANAGED row (a row with no `sasArrivalOrigin`), whose quantity follows the sessions BY DELTA: Σ of the sessions' counts, minus the units the arrival SAS sold;
 *   - the units SOLD AT THE SAS: an ordinary SAS-origin option row, exactly like any option sold at arrival (arrival recap, arrival complement, the article's VAT).
 * The arrival SAS may also sell STAY units of the same article (the `bathrobe` upsell, specs/linen/bathrobe-stay-option.md §10): those are a SAS-origin row of their own, `sasSessionUnits = 0`.
 * `reservation_options.sasSessionUnits` says how many units of a SAS-origin row belong to the sessions; NULL = all of them (what such a row meant before the upsell existed).
 * Only the session units take part in the managed delta, the arrival floor and the engine's session units; the stay's are the stay's whatever the sessions hold.
 * A save moves the managed row by what the sessions' total moved (next managed − previous managed), never rewrites it: a standalone sale of the article (rule 4, a line the
 * fiche or the guest-app shop added) keeps its units, and a resource taken out of the fiche takes its own units with it. The line then goes through every existing money
 * route (totals, balance, arrival complement, end-of-stay complement, frozen at arrival) as the option it is. A total already sold at arrival cannot go below its arrival
 * quantity (mid-stay rule 6): the save is refused with a sentence about the sessions' counts.
 *
 *   managedLines(db, body, { reservationId, before }) → { error } | { changed }
 *       moves `body.options` in place by the delta of `body.resources[].sessions[].equipment`; leaves the body alone when it carries no resources.
 *       `before` (Map optionId → previous managed units) is for a writer that already stored the new sessions (the arrival SAS): the stored ones are then not the previous ones.
 *   managedByArticle(db, reservationId)     Map optionId → the managed units the stored sessions and SAS rows hold (Σ stored counts − SAS-sold SESSION units, never below 0)
 *   equipmentArticles(db, reservationId)    Set of the articles the stay's stored resources carry
 *   sasSoldUnits(db, reservationId, optionId) session units of the article the arrival SAS sold (the stay bathrobes of its upsell are not in it)
 *   storedTotal(db, reservationId, optionId)  Σ of the counts the stay's stored sessions hold for the article
 *   totalsAfterPicker(db, reservationId, { blocks, resourceIds })  Map optionId → Σ of the counts the arrival SAS's picker leaves (its blocks replace the sessions of `resourceIds`; a count it does not send stays)
 *   arrivalFloorUnits(db, reservationId, optionId)  { units, label } | null: the SESSION units already sold at arrival (the units sold at arrival, less the stay's own: the units the rows hold beyond the sessions' counts)
 *   saleAtArrival(db, reservationId, totals)  [{ optionId, units }]: what the SAS must sell of each article for Σ `totals` — the units the managed sessions do not already hold
 */

const OPTION_REF = /^option:([1-9]\d*)$/;

const countOf = (session) => {
  const count = Number(session && session.equipment);
  return Number.isInteger(count) && count > 0 ? count : 0;
};
const sessionsOf = (raw) => {
  if (Array.isArray(raw)) return raw;
  try { const parsed = JSON.parse(raw || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};

function equipmentOptionOf(db, resourceId) {
  let row = null;
  try { row = db.prepare('SELECT equipmentArticleRef, sessionMaxPeople FROM resources WHERE id = ?').get(Number(resourceId)); } catch { return null; }
  const match = row && OPTION_REF.exec(String(row.equipmentArticleRef || ''));
  return match ? { optionId: Number(match[1]), max: Number(row.sessionMaxPeople) > 0 ? Number(row.sessionMaxPeople) : 20 } : null;
}

function storedTotal(db, reservationId, optionId) {
  if (!reservationId) return 0;
  const rows = db.prepare('SELECT resourceId, sessions FROM reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL').all(Number(reservationId));
  return rows.reduce((sum, row) => {
    const eq = equipmentOptionOf(db, row.resourceId);
    return eq && eq.optionId === optionId ? sum + sessionsOf(row.sessions).reduce((n, s) => n + countOf(s), 0) : sum;
  }, 0);
}

/** The SAS-origin rows of the stay, each with `sessionUnits`: the units of the row that belong to the sessions (NULL marker = all of its units). */
function sasRowsOf(db, reservationId) {
  if (!reservationId) return [];
  const columns = (() => { try { return new Set(db.prepare('PRAGMA table_info(reservation_options)').all().map((c) => c.name)); } catch { return new Set(); } })();
  try {
    return db.prepare(`SELECT lineId, optionId, quantity, ${columns.has('sasSessionUnits') ? 'sasSessionUnits' : 'NULL AS sasSessionUnits'} FROM reservation_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1`)
      .all(Number(reservationId))
      .map((r) => {
        const quantity = Number(r.quantity) || 0;
        const marker = r.sasSessionUnits === null || r.sasSessionUnits === undefined ? quantity : Math.max(0, Math.floor(Number(r.sasSessionUnits)) || 0);
        return { ...r, quantity, sessionUnits: Math.min(quantity, marker) };
      });
  } catch { return []; }
}

function sasSoldUnits(db, reservationId, optionId) {
  return sasRowsOf(db, reservationId).filter((r) => Number(r.optionId) === Number(optionId)).reduce((n, r) => n + r.sessionUnits, 0);
}

function equipmentArticles(db, reservationId) {
  if (!reservationId) return new Set();
  try {
    const rows = db.prepare('SELECT resourceId FROM reservation_resources WHERE reservationId = ?').all(Number(reservationId));
    return new Set(rows.map((r) => equipmentOptionOf(db, r.resourceId)).filter(Boolean).map((e) => e.optionId));
  } catch { return new Set(); }
}

function managedByArticle(db, reservationId) {
  return new Map([...equipmentArticles(db, reservationId)].map((optionId) => [optionId, Math.max(0, storedTotal(db, reservationId, optionId) - sasSoldUnits(db, reservationId, optionId))]));
}

// Only the bathrobe reads a stay part beside the row's quantity (specs/linen/bathrobe-stay-option.md §10); any other equipment article keeps the plain delta.
function isBathrobe(db, optionId) {
  try { return Number((db.prepare('SELECT countsAsBathrobe FROM options WHERE id = ?').get(optionId) || {}).countsAsBathrobe) === 1; } catch { return false; }
}

function managedLines(db, body, { reservationId = null, before = null } = {}) {
  if (!body || !Array.isArray(body.resources)) return { changed: false };
  const totals = new Map();
  for (const line of body.resources) {
    const eq = equipmentOptionOf(db, line && line.resourceId);
    if (!eq) continue;
    for (const session of sessionsOf(line.sessions)) {
      const count = countOf(session);
      if (session && session.equipment !== undefined && session.equipment !== null && session.equipment !== '' && (!Number.isInteger(Number(session.equipment)) || Number(session.equipment) < 0 || Number(session.equipment) > eq.max)) {
        return { error: `Nombre d’équipements : de 0 à ${eq.max} par séance.` };
      }
      totals.set(eq.optionId, (totals.get(eq.optionId) || 0) + count);
    }
    if (!totals.has(eq.optionId)) totals.set(eq.optionId, 0);
  }
  // A resource the stay held and the body no longer carries owes nothing any more: its article is moved too.
  for (const optionId of equipmentArticles(db, reservationId)) if (!totals.has(optionId)) totals.set(optionId, 0);
  if (totals.size === 0) return { changed: false };
  const sasLineIds = new Set(sasRowsOf(db, reservationId).map((r) => Number(r.lineId)).filter((id) => Number.isFinite(id)));
  const options = Array.isArray(body.options) ? body.options.slice() : [];
  let changed = false;
  for (const [optionId, total] of totals) {
    const floor = arrivalFloorUnits(db, reservationId, optionId);
    if (floor !== null && total < floor.units) {
      return { error: `Déjà vendu à l’arrivée : au moins ${floor.units} ${floor.label} sur les séances.` };
    }
    const sold = sasSoldUnits(db, reservationId, optionId);
    const previous = before && before.has(optionId) ? Number(before.get(optionId)) : Math.max(0, storedTotal(db, reservationId, optionId) - sold);
    const managed = Math.max(0, total - sold);
    let delta = managed - previous;
    const own = options.map((o, index) => ({ o, index })).filter(({ o }) => Number(o && o.optionId) === optionId && !(o.lineId != null && sasLineIds.has(Number(o.lineId))));
    if (delta === 0) continue;
    const gone = new Set();
    const bathrobe = isBathrobe(db, optionId);
    const stayTyped = bathrobe && own.length > 0 && own[0].o.stayCount !== undefined && own[0].o.stayCount !== null && own[0].o.stayCount !== '' && Number.isFinite(Number(own[0].o.stayCount));
    if (delta > 0 && own.length === 0) options.push(bathrobe ? { optionId, quantity: delta, stayCount: 0, countFollowsParty: 0 } : { optionId, quantity: delta });
    else if (stayTyped) {
      // The fiche says the stay part: the row is that part plus the sessions' units, however many times a quote echoed the quantity (the preview is the save).
      const stay = Math.max(0, Math.floor(Number(own[0].o.stayCount)));
      if (stay + managed === 0) gone.add(own[0].index); else options[own[0].index] = { ...own[0].o, quantity: stay + managed, stayCount: stay };
    } else if (own.length === 0) {
      continue;
    } else if (delta > 0) options[own[0].index] = { ...own[0].o, quantity: (Number(own[0].o.quantity) || 0) + delta, ...(bathrobe ? { stayCount: Math.max(0, (Number(own[0].o.quantity) || 0) - previous) } : {}) };
    else {
      // A quantity sent without its stay part holds the stay part plus the sessions' units as they were stored: the engine reads the part, not the sum.
      const stayPart = Math.max(0, (Number(own[0].o.quantity) || 0) - previous);
      for (const { o, index } of own) {
        if (delta === 0) break;
        const left = Math.max(0, (Number(o.quantity) || 0) + delta);
        delta += (Number(o.quantity) || 0) - left;
        if (left === 0) gone.add(index); else options[index] = { ...o, quantity: left, ...(bathrobe && index === own[0].index ? { stayCount: stayPart } : {}) };
      }
    }
    if (gone.size) options.splice(0, options.length, ...options.filter((_, index) => !gone.has(index)));
    changed = true;
  }
  if (changed) body.options = options;
  return { changed };
}

/** Mid-stay rule 6 — the units of the article the stay sold at arrival (its baseline money over the line's unit price), or null when the stay has no such line. */
function arrivalFloorUnits(db, reservationId, optionId) {
  if (!reservationId) return null;
  try {
    return arrivalFloor(db, reservationId, optionId);
  } catch { return null; }
}

function arrivalFloor(db, reservationId, optionId) {
  const stay = db.prepare('SELECT arrivalExtrasBaseline FROM reservations WHERE id = ?').get(Number(reservationId));
  let baseline = null;
  try { baseline = stay && stay.arrivalExtrasBaseline ? JSON.parse(stay.arrivalExtrasBaseline) : null; } catch { baseline = null; }
  const money = baseline ? Number(baseline[`opt:${optionId}`]) : 0;
  if (!(money > 0)) return null;
  const lines = db.prepare('SELECT quantity, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ? AND quantity > 0 AND totalPrice > 0 ORDER BY lineId').all(Number(reservationId), optionId);
  const first = lines[0];
  const unit = first ? Number(first.totalPrice) / Number(first.quantity) : 0;
  if (!(unit > 0)) return null;
  // The units the article held at arrival; the rows hold the sessions' counts plus the stay's own units, so what they hold beyond the sessions' counts is the stay's — the sessions
  // can come down by what was added after arrival, never by the units sold then (the stay bathrobes sold at arrival are not the sessions').
  const atArrival = Math.round(money / unit - 1e-9);
  const held = lines.reduce((n, line) => n + Number(line.quantity), 0);
  const sessions = storedTotal(db, reservationId, optionId);
  const units = Math.max(0, sessions - Math.max(0, held - atArrival));
  if (units <= 0) return null;
  const title = (db.prepare('SELECT title FROM options WHERE id = ?').get(optionId) || {}).title || 'équipement';
  return { units, label: String(title).toLowerCase() };
}

/**
 * What the bathrobe engine reads (specs/linen/bathrobe-stay-option.md rule 7bis): per equipment article, the units of its row that the sessions manage — the counts
 * of the `resources` lines given (the stay's own, or the body's about to be saved), minus the session units sold at the arrival SAS, never below 0 — the lines sold at arrival,
 * and for each of them how many of its units are the sessions' (`sasSessionUnits`, by lineId).
 */
function sessionUnitsOf(db, reservationId, resources) {
  const units = {};
  for (const line of Array.isArray(resources) ? resources : []) {
    const eq = equipmentOptionOf(db, line && line.resourceId);
    if (!eq) continue;
    units[eq.optionId] = (units[eq.optionId] || 0) + sessionsOf(line.sessions).reduce((n, session) => n + countOf(session), 0);
  }
  const sasRows = sasRowsOf(db, reservationId);
  for (const optionId of Object.keys(units)) units[optionId] = Math.max(0, units[optionId] - sasSoldUnits(db, reservationId, Number(optionId)));
  const sasSessionUnits = {};
  for (const row of sasRows) if (Number.isFinite(Number(row.lineId))) sasSessionUnits[Number(row.lineId)] = row.sessionUnits;
  // What the STORED row holds for the sessions: a quantity sent without its stay part is measured against it, not against the counts about to be saved (the quote and the save then agree).
  // A stay not stored yet, or a caller that sends no resources, has no earlier state: the units are the units.
  const previous = { ...units };
  if (reservationId && Array.isArray(resources)) {
    for (const [optionId, held] of managedByArticle(db, reservationId)) previous[optionId] = held;
    for (const optionId of Object.keys(units)) if (!(Number(optionId) in previous)) previous[optionId] = 0;
  }
  return { units, previous, sasLineIds: sasRows.map((r) => Number(r.lineId)).filter((id) => Number.isFinite(id)), sasSessionUnits };
}

function totalsAfterPicker(db, reservationId, { blocks = [], resourceIds = [] } = {}) {
  const replaced = new Set(resourceIds.map(Number));
  const totals = new Map();
  const add = (optionId, n) => totals.set(optionId, (totals.get(optionId) || 0) + n);
  const stored = new Map();
  for (const row of db.prepare('SELECT resourceId, sessions FROM reservation_resources WHERE reservationId = ?').all(Number(reservationId))) {
    const eq = equipmentOptionOf(db, row.resourceId);
    if (!eq) continue;
    if (!totals.has(eq.optionId)) totals.set(eq.optionId, 0);
    for (const session of sessionsOf(row.sessions)) {
      if (replaced.has(Number(row.resourceId))) stored.set(`${row.resourceId}|${session.date}|${session.start}|${session.end}`, countOf(session));
      else add(eq.optionId, countOf(session));
    }
  }
  for (const block of blocks) {
    const eq = block && replaced.has(Number(block.resourceId)) ? equipmentOptionOf(db, block.resourceId) : null;
    if (!eq) continue;
    const typed = block.equipment !== null && block.equipment !== '' && Number.isInteger(Number(block.equipment));
    add(eq.optionId, typed ? Math.max(0, Number(block.equipment)) : (stored.get(`${block.resourceId}|${block.date}|${block.start}|${block.end}`) || 0));
  }
  return totals;
}

function saleAtArrival(db, reservationId, totals) {
  return [...totals].map(([optionId, total]) => ({ optionId, units: Math.max(0, total - Math.max(0, storedTotal(db, reservationId, optionId) - sasSoldUnits(db, reservationId, optionId))) }))
    .filter((sale) => sale.units > 0);
}

module.exports = { sessionUnitsOf, totalsAfterPicker, saleAtArrival, arrivalFloorUnits, managedLines, managedByArticle, equipmentArticles, sasSoldUnits, storedTotal, countOf };
