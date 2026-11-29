/**
 * The equipment per person of a hosted stay's sessions (specs/resources/per-person-equipment.md rules 18-20). Each session of a resource that has an equipment article
 * carries a count (`equipment`, 0 when missing); the stay's equipment is ONE option line of the article, quantity = Σ of the counts, written by the server whenever the
 * fiche's lines are saved. The line then goes through every existing money route (totals, balance, arrival complement, end-of-stay complement, frozen at arrival) as
 * the option it is. The operator never edits that quantity by hand: whatever is typed is replaced by exactly the sessions' total. A total already sold at arrival cannot go below
 * its arrival quantity (mid-stay rule 6): the save is refused with a sentence about the sessions' counts.
 *
 *   managedLines(db, body, { reservationId })  → { error } | { changed }
 *       rewrites `body.options` in place from `body.resources[].sessions[].equipment`; leaves the body alone when it carries no resources.
 *   needsSync(db, reservationId)               whether the stored option line differs from Σ of the stored sessions' counts (a writer of sessions that is not the fiche asks it)
 *   storedTotal(db, reservationId, optionId)   Σ of the counts the stay's stored sessions hold for the article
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
  const row = db.prepare('SELECT equipmentArticleRef, sessionMaxPeople FROM resources WHERE id = ?').get(Number(resourceId));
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

function managedLines(db, body, { reservationId = null } = {}) {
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
  if (totals.size === 0) return { changed: false };
  const options = Array.isArray(body.options) ? body.options.slice() : [];
  let changed = false;
  for (const [optionId, total] of totals) {
    const index = options.findIndex((o) => Number(o && o.optionId) === optionId);
    const floor = arrivalFloorUnits(db, reservationId, optionId);
    if (floor !== null && total < floor.units) {
      return { error: `Déjà vendu à l’arrivée : au moins ${floor.units} ${floor.label} sur les séances.` };
    }
    if (total === 0 && index < 0) continue;
    if (total === 0) options.splice(index, 1);
    else if (index >= 0) options[index] = { ...options[index], quantity: total };
    else options.push({ optionId, quantity: total });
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
  const line = db.prepare('SELECT quantity, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId LIMIT 1').get(Number(reservationId), optionId);
  const unit = line && Number(line.quantity) > 0 ? Number(line.totalPrice) / Number(line.quantity) : 0;
  if (!(unit > 0)) return null;
  const title = (db.prepare('SELECT title FROM options WHERE id = ?').get(optionId) || {}).title || 'équipement';
  return { units: Math.round(money / unit - 1e-9), label: String(title).toLowerCase() };
}

function needsSync(db, reservationId) {
  const rows = db.prepare('SELECT resourceId FROM reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL').all(Number(reservationId));
  const articles = new Set(rows.map((r) => equipmentOptionOf(db, r.resourceId)).filter(Boolean).map((e) => e.optionId));
  return [...articles].some((optionId) => {
    const held = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(Number(reservationId), optionId).n;
    return Number(held) !== storedTotal(db, reservationId, optionId);
  });
}

module.exports = { managedLines, storedTotal, countOf, needsSync };
