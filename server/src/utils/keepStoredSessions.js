/**
 * specs/resources/resource-hourly-scheduling.md rule 7 — a session the stay already holds survives a re-pricing save until the operator removes it.
 *
 * The hourly contributor prices only the sessions today's resource settings accept (hours, grid, minimum) and writes only those on the line. A stored
 * session those settings no longer accept (the operator moved the opening hours) was therefore dropped by any save that re-priced the stay — ticked
 * « Démarrer » included, and its slot went back on sale. Money is unchanged (the sold hours stay by quantity); only the line keeps what was booked.
 *
 * `storedOf(resourceId)` → the stay's stored sessions of that resource. A posted session is kept when it matches a stored one (date, start, end); the
 * stored object is kept as it was booked, so its ticks are the database's, never the posted ones.
 */

const { sessionKey } = require('./resourceSessionConflicts');

const keyOf = (s) => sessionKey(String(s.date).slice(0, 10), s.start, s.end);

function keepStoredSessions(pricedLines, postedLines, storedOf) {
  const priced = pricedLines || [];
  const taken = new Set();
  const resourceIds = [...new Set(priced.map((line) => Number(line.resourceId)))];
  const storedBy = new Map(resourceIds.map((id) => [id, new Map((storedOf(id) || []).map((s) => [keyOf(s), s]))]));
  priced.forEach((line) => (line.sessions || []).forEach((s) => taken.add(`${Number(line.resourceId)}|${keyOf(s)}`)));
  return priced.map((line) => {
    const stored = storedBy.get(Number(line.resourceId));
    if (!stored || stored.size === 0) return line;
    const posted = (postedLines || []).filter((p) => Number(p.resourceId) === Number(line.resourceId)
      && (p.lineId == null || line.lineId == null || Number(p.lineId) === Number(line.lineId)));
    const kept = [];
    posted.forEach((p) => (p.sessions || []).forEach((s) => {
      const slot = `${Number(line.resourceId)}|${keyOf(s)}`;
      if (!stored.has(keyOf(s)) || taken.has(slot)) return;
      taken.add(slot);
      kept.push(stored.get(keyOf(s)));
    }));
    if (kept.length === 0) return line;
    const sessions = [...(line.sessions || []), ...kept].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    return { ...line, sessions };
  });
}

module.exports = { keepStoredSessions };
