/**
 * The equipment per person of a hosted stay's sessions (specs/resources/per-person-equipment.md rules 18-20). Each session of a resource that has an equipment article
 * carries a count (`equipment`, 0 when missing); the stay's equipment is ONE option line of the article, quantity = Σ of the counts, written by the server whenever the
 * fiche's lines are saved. The line then goes through every existing money route (totals, balance, arrival complement, end-of-stay complement, frozen at arrival) as
 * the option it is. The operator never edits that quantity by hand: a typed quantity is replaced by the sessions' total, and only a manual portion above the previous
 * total (an article bought apart) is kept.
 *
 *   managedLines(db, body, { reservationId })  → { error } | { changed }
 *       rewrites `body.options` in place from `body.resources[].sessions[].equipment`; leaves the body alone when it carries no resources.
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
    const previous = storedTotal(db, reservationId, optionId);
    const index = options.findIndex((o) => Number(o && o.optionId) === optionId);
    const typed = index >= 0 ? Number(options[index].quantity) || 0 : 0;
    const manual = Math.max(0, typed - previous);
    const quantity = total + manual;
    if (quantity === 0 && index < 0) continue;
    if (quantity === 0) options.splice(index, 1);
    else if (index >= 0) options[index] = { ...options[index], quantity };
    else options.push({ optionId, quantity });
    changed = true;
  }
  if (changed) body.options = options;
  return { changed };
}

module.exports = { managedLines, storedTotal, countOf };
